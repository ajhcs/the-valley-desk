"""Poll first-party institutional sources and prepare metadata for research review."""

import argparse
from collections import Counter, deque
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import Request, build_opener
from urllib.robotparser import RobotFileParser
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

from daily_d1 import quote, save
from regional_data_freshness import NoRedirect

SOURCES = Path(__file__).with_name("institutional-research-sources.json")
USER_AGENT = "ValleyDesk-Research/1.0"
MAX_BYTES = 2_000_000
DOI_PATH = r"10[.][0-9]{4,9}/[A-Za-z0-9._~/:;()+-]+"
ARTICLE_PATHS = {
    "www.thelancet.com": r"/journals/[a-z0-9]+/article/PIIS[0-9X()-]+/(?:fulltext|abstract)",
    "jamanetwork.com": r"/journals/[a-z0-9]+/(?:fullarticle|article-abstract)/[0-9]+",
    "pubmed.ncbi.nlm.nih.gov": r"/[0-9]+",
    "pmc.ncbi.nlm.nih.gov": r"/articles/PMC[0-9]+",
    "www.ncbi.nlm.nih.gov": r"/books/NBK[0-9]+",
    "www.sciencedirect.com": r"/science/article/(?:abs/)?pii/[A-Z0-9]+",
    "link.springer.com": rf"/(?:article|book)/{DOI_PATH}",
    "journals.lww.com": r"/[a-z0-9]+/(?:fulltext|abstract)/[0-9]{4}/[0-9]+/[^/]+[.]aspx",
    "www.cell.com": r"/[a-z0-9-]+/(?:fulltext|abstract)/S[0-9X()-]+",
    "www.mdpi.com": r"/[0-9]{4}-[0-9X]{4}/[0-9]+/[0-9]+/[0-9]+",
    "ijspt.scholasticahq.com": r"/article/[0-9]+-[a-z0-9-]+",
    "journalofethics.ama-assn.org": r"/article/[a-z0-9-]+/[0-9]{4}-[0-9]{2}",
    "psycnet.apa.org": r"/record/[0-9]{4}-[0-9]+-[0-9]+",
    "science.sciencemag.org": r"/content/early/[0-9]{4}/[0-9]{2}/[0-9]{2}/science[.][a-z0-9]+",
    "www.annfammed.org": r"/content/[0-9]+/[0-9]+/[0-9]+",
    "www.jacr.org": r"/article/S[0-9X()-]+/(?:fulltext|abstract)",
}
DOI_PUBLISHERS = {
    "catalyst.nejm.org", "onlinelibrary.wiley.com", "www.auajournals.org",
    "www.jospt.org", "www.liebertpub.com", "www.nejm.org", "www.science.org", "www.tandfonline.com",
}
RECENT = """
SELECT url, source_id, source_url, publisher, kind, title, source_date, date_evidence, first_seen
FROM institutional_research_candidates
WHERE first_seen BETWEEN {start} AND {end}
ORDER BY first_seen DESC, source_id, url
"""
RECENT_LINKS = """
SELECT article_url, url, kind, first_seen
FROM institutional_research_links
WHERE first_seen BETWEEN {start} AND {end}
ORDER BY first_seen DESC, article_url, url
"""


class BlockedSource(ValueError):
    pass


class Page(HTMLParser):
    def __init__(self, dated_card_class=None):
        super().__init__()
        self.links = []
        self.content_links = []
        self.content_depth = 0
        self.archive_dates = {}
        self.dated_card_class = dated_card_class
        self.card_depth = 0
        self.card_date = None
        self.card_links = []
        self.meta = {}
        self.canonical = None
        self.heading = []
        self.document_title = []
        self.heading_seen = False
        self.in_heading = False
        self.in_head = False
        self.in_document_title = False
        self.article_date = []
        self.date_tag = None

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "head":
            self.in_head = True
        if tag == "title" and self.in_head:
            self.in_document_title = True
        if tag in {"main", "article"}:
            self.content_depth += 1
        classes = (attrs.get("class") or "").split()
        if tag == "div" and (self.card_depth or self.dated_card_class in classes):
            self.card_depth += 1
        if self.card_depth and tag == "time" and "datetime" in classes:
            self.card_date = attrs.get("datetime")
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
            if self.content_depth:
                self.content_links.append(attrs["href"])
            if self.card_depth:
                self.card_links.append(attrs["href"])
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonical = attrs.get("href")
        if tag == "meta" and (key := attrs.get("property") or attrs.get("name")) and attrs.get("content"):
            self.meta[key] = attrs["content"]
        if tag == "time" and attrs.get("itemprop") == "datePublished":
            self.meta["datePublished"] = attrs.get("datetime")
        if tag == "h1" and not self.heading_seen:
            self.heading_seen = self.in_heading = True
        if "c-article__date" in classes or attrs.get("slot") == "publication-date":
            self.date_tag = tag

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        if tag == "title":
            self.in_document_title = False
        if tag in {"main", "article"} and self.content_depth:
            self.content_depth -= 1
        if tag == "div" and self.card_depth:
            self.card_depth -= 1
            if self.card_depth == 0:
                if self.card_date:
                    for link in self.card_links:
                        self.archive_dates[link] = self.card_date
                self.card_date, self.card_links = None, []
        if tag == "h1":
            self.in_heading = False
        if tag == self.date_tag:
            self.date_tag = None

    def handle_data(self, data):
        if self.in_heading:
            self.heading.append(data)
        if self.in_document_title:
            self.document_title.append(data)
        if self.date_tag:
            self.article_date.append(data)


def parse_page(body, dated_card_class=None):
    page = Page(dated_card_class)
    page.feed(body)
    page.close()
    return page


def candidate_url(value, source):
    try:
        parts = urlsplit(urljoin(source["url"], value))
    except ValueError:
        return None
    host = urlsplit(source["url"]).netloc
    # Jefferson's archive emits same-host HTTP links. Request their HTTPS equivalents.
    if parts.scheme not in {"https", "http"} or parts.netloc != host:
        return None
    if not re.fullmatch(source["path"], parts.path):
        return None
    return urlunsplit(("https", host, parts.path, "", ""))


def archive_page_url(value, source):
    parameter = source.get("page_query")
    if not parameter:
        return None
    archive = urlsplit(source["url"])
    try:
        parts = urlsplit(urljoin(source["url"], value))
    except ValueError:
        return None
    if (parts.scheme, parts.netloc, parts.path) != (archive.scheme, archive.netloc, archive.path):
        return None
    if not re.fullmatch(re.escape(parameter) + r"=[1-9][0-9]*", parts.query):
        return None
    if parts.query == f"{parameter}=1":
        return source["url"]
    return urlunsplit((archive.scheme, archive.netloc, archive.path, parts.query, ""))


class PublisherReader:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.robots = {}
        self.next_request = {}

    def read(self, url, types, *, allowed=lambda url: True):
        if not allowed(url):
            raise BlockedSource("robots.txt disallows this path")
        request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": ", ".join(types)})
        with self.opener.open(request, timeout=10) as response:
            if response.headers.get_content_type() not in types:
                raise ValueError("Unexpected content type")
            body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise ValueError("Response exceeds byte limit")
            return body.decode(response.headers.get_content_charset() or "utf-8", errors="replace")

    def __call__(self, url, kind):
        host = urlsplit(url).netloc
        if host not in self.robots:
            parser = RobotFileParser()
            try:
                body = self.read(f"https://{host}/robots.txt", ("text/plain",))
                parser.parse(body.splitlines())
            except HTTPError as error:
                if error.code not in {404, 410}:
                    raise
                parser.allow_all = True
            self.robots[host] = parser
        types = ("text/html", "application/xhtml+xml") if kind == "html" else (
            "application/rss+xml", "application/xml", "text/xml")
        wait = self.next_request.get(host, 0) - monotonic()
        if wait > 0:
            sleep(wait)
        self.next_request[host] = monotonic() + max(0.25, self.robots[host].crawl_delay(USER_AGENT) or 0)
        return self.read(url, types, allowed=lambda target: self.robots[host].can_fetch(USER_AGENT, target))


def normalized_date(value, pattern, day):
    try:
        parsed = datetime.strptime(value, pattern).date()
    except (TypeError, ValueError):
        return None
    return parsed.isoformat() if parsed <= day else None


def record(source, url, title, source_date, evidence):
    title = " ".join(title.split())
    if not title or re.search(r"[\x00-\x1f\x7f]", title):
        raise ValueError("Missing or invalid publisher heading")
    return dict(url=url, source_id=source["id"], source_url=source["url"], publisher=source["publisher"],
                kind=source["kind"], title=title, source_date=source_date, date_evidence=evidence if source_date else None)


def publication_url(host, path, query):
    if host == "www.ncbi.nlm.nih.gov":
        if pmcid := re.fullmatch(r"/pmc/articles/(PMC[0-9]+)", path):
            return f"https://pmc.ncbi.nlm.nih.gov/articles/{pmcid[1]}"
        if pmid := re.fullmatch(r"/pubmed/([0-9]+)", path):
            return f"https://pubmed.ncbi.nlm.nih.gov/{pmid[1]}"
    if host == "journals.plos.org" and re.fullmatch(r"/plos[a-z]+/article", path):
        ids = parse_qs(query).get("id", [])
        if len(ids) == 1 and re.fullmatch(DOI_PATH, ids[0]):
            return urlunsplit(("https", host, path, urlencode({"id": ids[0]}), ""))
    article_path = ARTICLE_PATHS.get(host)
    if ((article_path and re.fullmatch(article_path, path, re.IGNORECASE))
            or (host in DOI_PUBLISHERS and re.fullmatch(rf"/doi/(?:(?:full|abs|pdf)/)?{DOI_PATH}", path))
            or (host.endswith(".biomedcentral.com") and re.fullmatch(rf"/articles/{DOI_PATH}", path))
            or (host == "iopscience.iop.org" and re.fullmatch(rf"/article/{DOI_PATH}", path))):
        return urlunsplit(("https", host, path, "", ""))
    return None


def resource_links(links, article, software_sites=()):
    """Retain explicit link evidence from article content and publisher feed descriptions."""
    resources = {}
    for link in links:
        try:
            parts = urlsplit(urljoin(article, link))
        except ValueError:
            continue
        path = parts.path.rstrip("/")
        if parts.scheme != "https" or parts.hostname != parts.netloc:
            continue
        url = urlunsplit(("https", parts.netloc, path, "", ""))
        if url in software_sites:
            resources[url] = "software-site"
            continue
        if (not path
                or not re.fullmatch(r"/[A-Za-z0-9._~/:;()+-]+", path)
                or {".", ".."} & set(path.split("/"))):
            continue
        host = parts.hostname
        kind = None
        if host == "github.com" and (repo := re.match(
                r"^/([A-Za-z0-9-]{1,39})/([A-Za-z0-9_.-]{1,100})(?:/|$)", path)):
            if repo[1].lower() not in {"apps", "collections", "features", "marketplace", "orgs", "topics", "users"}:
                kind, path = "repository", repo[0].rstrip("/").removesuffix(".git").lower()
        elif host == "clinicaltrials.gov" and re.fullmatch(r"/(?:study|ct2/show)/NCT[0-9]{8}", path, re.I):
            kind, path = "trial", "/study/" + path.rsplit("/", 1)[1].upper()
        elif ((host in {"zenodo.org", "www.zenodo.org"} and re.fullmatch(r"/records?/[0-9]+", path))
                or (host in {"datadryad.org", "www.datadryad.org"} and re.match(r"^/dataset/doi:", path))
                or (host == "figshare.com" and re.match(r"^/articles/dataset/", path))):
            kind = "dataset"
        elif host in {"doi.org", "dx.doi.org", "doi-org.proxy1.library.jhu.edu"} and re.fullmatch(rf"/{DOI_PATH}", path):
            kind, host, path = "doi", "doi.org", path.lower()
        elif publication := publication_url(host, path, parts.query):
            resources[publication] = "publication"
        if kind:
            url = urlunsplit(("https", host, path, "", ""))
            resources[url] = kind
    return [{"url": url, "kind": kind} for url, kind in sorted(resources.items())]


def detail(source, url, page, day, archive_date=None):
    canonical = page.canonical or page.meta.get("og:url")
    if not canonical or candidate_url(canonical, source) != url:
        raise ValueError("Publisher did not confirm the article URL")
    title = (" ".join(page.heading).strip() or (page.meta.get("og:title") or "").strip()
             or " ".join(page.document_title))
    official_date = page.meta.get("datePublished") or page.meta.get("article:published_time")
    visible_date = " ".join(" ".join(page.article_date).split()).split("|", 1)[0].strip()
    evidence = None
    source_date = None
    if official_date:
        source_date = normalized_date(official_date[:10], "%Y-%m-%d", day)
        evidence = "article publication metadata"
    elif visible_date:
        source_date = (normalized_date(visible_date, "%m/%d/%y", day)
                       or normalized_date(visible_date, "%B %d, %Y", day))
        evidence = "article publication label"
    if not source_date and archive_date:
        source_date = normalized_date(archive_date[:10], "%Y-%m-%d", day)
        evidence = "publisher archive card"
    links = resource_links(page.content_links, url, source.get("software_sites", ()))
    return {**record(source, url, title, source_date, evidence), "links": links}


def feed_items(source, xml, day):
    if re.search(r"<!\s*(DOCTYPE|ENTITY)\b", xml, re.I):
        raise ValueError("Unsupported RSS declaration")
    root = ElementTree.fromstring(xml)
    channel = root.find("channel")
    if root.tag != "rss" or channel is None:
        raise ValueError("Expected an RSS channel")
    items = {}
    for item in channel.findall("item"):
        url = candidate_url(item.findtext("link") or "", source)
        if not url:
            raise ValueError("RSS item outside the reviewed collection")
        try:
            published = parsedate_to_datetime(item.findtext("pubDate")).date()
        except (AttributeError, TypeError, ValueError):
            published = None
        source_date = published.isoformat() if published and published <= day else None
        links = parse_page(item.findtext("description") or "").links
        items[url] = {**record(source, url, item.findtext("title") or "", source_date, "RSS pubDate"),
                      "links": resource_links(links, url)}
    return items


def archive_articles(source, fetch, report):
    pending = deque([source["url"]])
    scheduled = {source["url"]}
    articles = {}
    pages = {}
    errors = {}
    while pending:
        page_url = pending.popleft()
        try:
            archive = parse_page(fetch(page_url, "html"), source.get("dated_card_class"))
            page_articles = {}
            for link in archive.links:
                if url := candidate_url(link, source):
                    page_articles[url] = archive.archive_dates.get(link) or page_articles.get(url)
                if (next_page := archive_page_url(link, source)) and next_page not in scheduled:
                    scheduled.add(next_page)
                    pending.append(next_page)
            if not page_articles:
                raise ValueError("No links matched the reviewed article pattern")
            pages[page_url] = len(page_articles)
            for url, published in page_articles.items():
                articles[url] = published or articles.get(url)
        except (OSError, ValueError, LookupError) as error:
            errors[page_url] = outcome(error)
            if page_url == source["url"]:
                raise
            if getattr(error, "code", None) == 429:
                break
    if source.get("page_query"):
        report.update(archive_pages=pages, archive_failures=errors, archive_unchecked=list(pending))
    return articles, errors


def collect(sources, fetch, day):
    records, coverage = {}, {}
    for source in sources:
        items = {}
        errors = {}
        coverage[source["id"]] = report = {"source": source["url"], "kind": source["kind"]}
        try:
            if source["format"] == "rss":
                items = feed_items(source, fetch(source["url"], "rss"), day)
                found = len(items)
            else:
                urls, archive_errors = archive_articles(source, fetch, report)
                found = len(urls)
                if any(item["http"] == 429 for item in archive_errors.values()):
                    report.update(status="partial", matched=found, collected=0, failed={})
                    continue
                for url, published in urls.items():
                    try:
                        items[url] = detail(source, url, parse_page(fetch(url, "html")), day, published)
                    except (OSError, ValueError, LookupError) as error:
                        errors[url] = outcome(error)
                        if getattr(error, "code", None) == 429:
                            break
            report.update(status="partial" if report.get("archive_failures") or errors or found > len(items) else "checked",
                          matched=found, collected=len(items), failed=errors)
        except (OSError, ValueError, LookupError, ElementTree.ParseError) as error:
            report.update(outcome(error), collected=0)
        records.update(items)
    return records, coverage


def outcome(error):
    code = getattr(error, "code", None)
    status = "blocked" if isinstance(error, BlockedSource) or code in {401, 403, 429} else "failed"
    return {"status": status, "error": type(error).__name__, "http": code}


def load_sql(records, day):
    statements = []
    columns = ("url", "source_id", "source_url", "publisher", "kind", "title", "source_date", "date_evidence")
    for row in records.values():
        values = [row[column] for column in columns] + [day, day]
        fields = ", ".join("NULL" if value is None else quote(value) for value in values)
        statements.append(f"""
INSERT INTO institutional_research_candidates ({", ".join(columns)}, first_seen, last_seen)
VALUES ({fields})
ON CONFLICT(url) DO UPDATE SET
  title=excluded.title,
  source_date=COALESCE(excluded.source_date, institutional_research_candidates.source_date),
  date_evidence=COALESCE(excluded.date_evidence, institutional_research_candidates.date_evidence),
  last_seen=excluded.last_seen
WHERE excluded.last_seen >= institutional_research_candidates.last_seen;
""")
        for resource in row["links"]:
            fields = ", ".join(quote(value) for value in (row["url"], resource["url"], resource["kind"], day, day))
            statements.append(f"""
INSERT INTO institutional_research_links (article_url, url, kind, first_seen, last_seen)
VALUES ({fields})
ON CONFLICT(article_url, url) DO UPDATE SET last_seen=MAX(last_seen, excluded.last_seen);
""")
    return "".join(statements)


def run(output, day, *, d1=None, fetch=None, sources=None):
    if sources is None:
        sources = json.loads(SOURCES.read_text())
    items, coverage = collect(sources, fetch or PublisherReader(), day)
    sql = output / "institutional-research-load.sql"
    sql.write_text(load_sql(items, day.isoformat()), encoding="utf-8")
    first = day - timedelta(days=6)
    range_args = {"start": quote(first.isoformat()), "end": quote(day.isoformat())}
    expected_links = {(url, link["url"]) for url, row in items.items() for link in row["links"]}
    readback = None
    if d1 is not None:
        if items:
            d1.execute("--file", sql, "institutional research intake")
        seen = d1.rows("SELECT url FROM institutional_research_candidates WHERE last_seen=" + range_args["end"],
                       "institutional research article readback")
        seen_links = d1.rows("SELECT article_url, url FROM institutional_research_links WHERE last_seen=" + range_args["end"],
                             "institutional research link readback")
        if not items.keys() <= {row["url"] for row in seen} or not expected_links <= {
            (row["article_url"], row["url"]) for row in seen_links
        }:
            raise RuntimeError("Institutional research database readback is incomplete")
        readback = {"items": len(items), "links": len(expected_links)}
        recent = d1.rows(RECENT.format(**range_args), "institutional research analysis")
        links = d1.rows(RECENT_LINKS.format(**range_args), "institutional research link analysis")
    else:
        recent = list(items.values())
        links = [{"article_url": url, **link} for url, row in items.items() for link in row["links"]]
    counts = dict(Counter(row["kind"] for row in recent))
    link_counts = dict(Counter(row["kind"] for row in links))
    status = "checked" if all(item["status"] == "checked" for item in coverage.values()) else "partial"
    report = {"status": status, "sources": coverage, "counts_by_kind": counts, "candidates": recent,
              "link_counts_by_kind": link_counts, "links": links, "database_readback": readback}
    report["window"] = {"first_seen_from": first.isoformat(), "first_seen_through": day.isoformat()} if d1 else None
    save(output / "institutional-research-review.json", report)
    return {"status": status, "sources": {key: row["status"] for key, row in coverage.items()},
            "counts_by_kind": counts, "link_counts_by_kind": link_counts, "database_readback": readback}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    configured_sources = json.loads(SOURCES.read_text())
    parser.add_argument("--source", choices=[source["id"] for source in configured_sources])
    args = parser.parse_args()
    args.output.mkdir(mode=0o700)
    selected = [source for source in configured_sources if not args.source or source["id"] == args.source]
    print(json.dumps(run(args.output, datetime.now(ZoneInfo("America/New_York")).date(), sources=selected)))
