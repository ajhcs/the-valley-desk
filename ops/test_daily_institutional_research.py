from datetime import date
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from urllib.error import HTTPError

import daily_institutional_research as institutional

ROOT = Path(__file__).resolve().parents[1]
SOURCES = json.loads(institutional.SOURCES.read_text())
HOSPITAL = SOURCES[4]
JOURNAL = SOURCES[5]
JEFFERSON = SOURCES[3]
DAY = date(2026, 12, 1)
NEWS = "https://www.chop.edu/news/local-research"
JOURNAL_ITEM = "https://jdc.jefferson.edu/tmf/vol27/iss1/19"


class LocalD1:
    def __init__(self, db):
        self.db = db

    def execute(self, flag, path, label):
        self.db.executescript(path.read_text())

    def rows(self, sql, label):
        return [dict(row) for row in self.db.execute(sql)]


def fetch(url, kind):
    pages = {
        HOSPITAL["url"]: '<a href="/news/local-research?utm_source=rss">First</a>'
                         '<a href="/news/local-research#summary">Duplicate</a>'
                         '<a href="https://other.test/news/local-research">Off-site</a>'
                         '<a href="/news/blocked">Blocked</a>',
        NEWS: f'<link rel="canonical" href="{NEWS}"><h1>A children’s research award</h1>'
              '<main><div slot="publication-date"><div>November 18, 2026</div></div>'
              '<a href="https://github.com/Lab/Analysis/tree/main?source=test">Code</a>'
              '<a href="https://clinicaltrials.gov/ct2/show/NCT12345678">Registry record</a></main>'
              '<footer><a href="https://github.com/Site/Template">Site code</a></footer>',
        JOURNAL["url"]: '<rss version="2.0"><channel><item><title>A clinical case report</title>'
                        f'<link>{JOURNAL_ITEM}</link><pubDate>Wed, 01 Jul 2026 06:23:12 PDT</pubDate>'
                        '<description><![CDATA[Abstract to omit '
                        '<a href="https://zenodo.org/records/1234">Data</a>]]></description></item></channel></rss>',
    }
    if url.endswith("/blocked"):
        raise HTTPError(url, 403, "Forbidden", None, None)
    return pages[url]


class InstitutionalResearchTests(unittest.TestCase):
    def test_verified_source_items_and_failures_are_typed(self):
        rows, coverage = institutional.collect([HOSPITAL, JOURNAL], fetch, DAY)
        self.assertEqual(set(rows), {NEWS, JOURNAL_ITEM})
        self.assertEqual(rows[NEWS]["source_date"], "2026-11-18")
        self.assertEqual(rows[JOURNAL_ITEM]["source_date"], "2026-07-01")
        self.assertEqual(rows[JOURNAL_ITEM]["kind"], "journal-item")
        self.assertEqual(rows[NEWS]["links"], [
            {"url": "https://clinicaltrials.gov/study/NCT12345678", "kind": "trial"},
            {"url": "https://github.com/lab/analysis", "kind": "repository"},
        ])
        self.assertEqual(rows[JOURNAL_ITEM]["links"], [{"url": "https://zenodo.org/records/1234", "kind": "dataset"}])
        self.assertNotIn("Abstract to omit", json.dumps(rows))
        self.assertEqual(coverage[HOSPITAL["id"]]["status"], "partial")
        self.assertEqual(coverage[HOSPITAL["id"]]["failed"]["https://www.chop.edu/news/blocked"]["status"], "blocked")
        self.assertEqual(coverage[JOURNAL["id"]]["status"], "checked")

    def test_archive_upgrade_and_off_site_canonical(self):
        source = JEFFERSON
        path = "/news/2026/11/research.html"
        url = institutional.candidate_url(f"http://www.jefferson.edu{path}", source)
        self.assertEqual(url, f"https://www.jefferson.edu{path}")
        page = institutional.parse_page(f'<link rel="canonical" href="https://other.test{path}"><h1>Title</h1>')
        with self.assertRaises(ValueError):
            institutional.detail(source, url, page, DAY)

    def test_jefferson_follows_archive_pages_and_reads_all_articles_and_repositories(self):
        archive = JEFFERSON["url"]
        articles = [f"/news/2026/11/story-{index}.html" for index in range(30)]
        first_page = "".join(f'<a href="{article}">Story</a>' for article in articles[:15])
        second_page = "".join(f'<a href="{article}">Story</a>' for article in articles[14:29])
        pages = {
            archive: first_page + '<a href="?p=2#next">2</a>'
                     '<a href="https://offsite.test/news/health.html?p=3">Offsite</a>'
                     '<a href="/news/other.html?p=4">Wrong archive</a>'
                     '<a href="?p=50&extra=x">Wrong query</a>',
            archive + "?p=2": second_page + '<a href="?p=1#prev">First</a><a href="?p=3">3</a>',
            archive + "?p=3": f'<a href="{articles[-1]}">Last story</a><a href="?p=2">Previous</a>',
        }
        for article in articles:
            url = institutional.candidate_url(article, JEFFERSON)
            pages[url] = f'<head><link rel="canonical" href="{url}"><title>Publisher title</title></head>'
        final_url = institutional.candidate_url(articles[-1], JEFFERSON)
        pages[final_url] += "<main>" + "".join(
            f'<a href="https://github.com/lab/repository-{index}/tree/main">Code</a>'
            for index in range(100)
        ) + "</main>"
        requests = []

        def read(url, kind):
            requests.append(url)
            return pages[url]

        rows, coverage = institutional.collect([JEFFERSON], read, DAY)
        summary = coverage[JEFFERSON["id"]]
        self.assertEqual(summary["status"], "checked")
        self.assertEqual(list(summary["archive_pages"].values()), [15, 15, 1])
        self.assertEqual(summary["collected"], 30)
        self.assertCountEqual(requests, pages.keys())
        self.assertEqual(rows[final_url]["title"], "Publisher title")
        self.assertEqual(len(rows[final_url]["links"]), 100)

    def test_archive_page_failure_keeps_the_run_partial_and_respects_rate_limit(self):
        archive = JEFFERSON["url"]
        article = "/news/2026/11/first.html"
        calls = []

        def read(url, kind):
            calls.append(url)
            if url == archive:
                return f'<a href="{article}">News</a><a href="?p=2">2</a><a href="?p=3">3</a>'
            raise HTTPError(url, 429, "Too Many Requests", None, None)

        rows, coverage = institutional.collect([JEFFERSON], read, DAY)
        self.assertEqual(rows, {})
        self.assertEqual(calls, [archive, archive + "?p=2"])
        summary = coverage[JEFFERSON["id"]]
        self.assertEqual(summary["status"], "partial")
        self.assertEqual(summary["archive_failures"][archive + "?p=2"]["http"], 429)
        self.assertEqual(summary["archive_unchecked"], [archive + "?p=3"])

    def test_reads_every_rss_item(self):
        entries = "".join(f"<item><title>Study {index}</title>"
                          f"<link>https://jdc.jefferson.edu/tmf/vol27/iss1/{index}</link></item>"
                          for index in range(1, 81))
        rows, coverage = institutional.collect([JOURNAL], lambda *_: f"<rss><channel>{entries}</channel></rss>", DAY)
        self.assertEqual(len(rows), 80)
        self.assertEqual(coverage[JOURNAL["id"]]["status"], "checked")

    def test_link_types_distinguish_product_sites_and_articles_from_code(self):
        approved = "https://meetreed.ai"
        paper = "https://www.thelancet.com/journals/langlo/article/PIIS2214-109X(26)00174-9/fulltext"
        found = institutional.resource_links([approved + "/?utm_campaign=test", paper, "https://elsewhere.org"], NEWS,
                                             software_sites={approved})
        self.assertEqual(found, [{"url": approved, "kind": "software-site"}, {"url": paper, "kind": "publication"}])

    def test_retains_first_party_links_to_additional_publication_hosts(self):
        publication_urls = [
            "https://link.springer.com/article/10.1007/s40615-026-03112-1",
            "https://pmc.ncbi.nlm.nih.gov/articles/PMC1234567",
            "https://www.sciencedirect.com/science/article/abs/pii/S019566631400110X",
        ]
        found = institutional.resource_links(publication_urls + ["https://link.springer.com/journal/12345"], NEWS)
        self.assertEqual(found, [{"url": url, "kind": "publication"} for url in publication_urls])

    def test_legacy_resource_links_preserve_article_identity(self):
        links = [
            "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12598405/",
            "https://pmc.ncbi.nlm.nih.gov/articles/PMC12598405/",
            "https://www.ncbi.nlm.nih.gov/pubmed/39665585?ref=archive",
            "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0123456&utm_source=archive",
            "https://journals.plos.org/plosone/article?ref=archive",
            "https://www.nejm.org/doi/full/10.1056/NEJMc2004973",
            "https://www.nejm.org/journal/nejm",
            "https://doi-org.proxy1.library.jhu.edu/10.1016/S0140-6736(22)01214-4",
        ]
        found = {item["url"]: item["kind"] for item in institutional.resource_links(links, NEWS)}
        self.assertEqual(found, {
            "https://pmc.ncbi.nlm.nih.gov/articles/PMC12598405": "publication",
            "https://pubmed.ncbi.nlm.nih.gov/39665585": "publication",
            "https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0123456": "publication",
            "https://www.nejm.org/doi/full/10.1056/NEJMc2004973": "publication",
            "https://doi.org/10.1016/s0140-6736(22)01214-4": "doi",
        })

    def test_pennovation_date_stays_with_its_archive_card(self):
        source = SOURCES[2]
        archive = """<div class="views-row"><div><time class="datetime" datetime="2026-11-11T08:00:00-05:00">
            November 11, 2026</time></div><a href="/news/cohort">Read more</a></div>
            <div class="views-row"><a href="/news/second-story">Read more</a></div>"""

        def read(url, kind):
            if url == source["url"]:
                return archive
            return f'<link rel="canonical" href="{url}"><h1>Publisher headline</h1>'

        rows, _ = institutional.collect([source], read, DAY)
        self.assertEqual(rows[source["url"] + "/cohort"]["date_evidence"], "publisher archive card")
        self.assertEqual(rows[source["url"] + "/cohort"]["source_date"], "2026-11-11")
        self.assertIsNone(rows[source["url"] + "/second-story"]["source_date"])

    def test_replays_preserve_first_observation_and_analysis_window(self):
        with sqlite3.connect(":memory:") as db, TemporaryDirectory() as tmp:
            db.row_factory = sqlite3.Row
            migration = ROOT / "migrations/0057_institutional_research.sql"
            db.executescript(migration.read_text())
            d1 = LocalD1(db)
            output = Path(tmp)
            for day in (DAY, DAY, date(2026, 12, 2)):
                institutional.run(output, day, d1=d1, fetch=fetch, sources=[HOSPITAL, JOURNAL])
            items = d1.rows(
                "SELECT url, first_seen, last_seen FROM institutional_research_candidates ORDER BY url", "")
            self.assertEqual({row["url"] for row in items}, {NEWS, JOURNAL_ITEM})
            self.assertEqual({row["first_seen"] for row in items}, {"2026-12-01"})
            self.assertEqual({row["last_seen"] for row in items}, {"2026-12-02"})
            report = json.loads((output / "institutional-research-review.json").read_text())
            self.assertEqual(report["counts_by_kind"], {"journal-item": 1, "hospital-update": 1})
            self.assertEqual(report["link_counts_by_kind"], {"repository": 1, "trial": 1, "dataset": 1})
            self.assertEqual(report["database_readback"], {"items": 2, "links": 3})
            self.assertEqual(report["window"]["first_seen_through"], "2026-12-02")
            self.assertEqual(report["window"]["first_seen_from"], "2026-11-26")
            institutional.run(output, date(2026, 12, 8), d1=d1, fetch=fetch, sources=[HOSPITAL, JOURNAL])
            report = json.loads((output / "institutional-research-review.json").read_text())
            self.assertEqual(report["candidates"], [])
