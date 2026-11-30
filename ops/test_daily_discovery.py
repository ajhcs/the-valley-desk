from datetime import date
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import daily_discovery as discovery
import supplemental

DAY = date(2026, 11, 24)


def observation(provider, identifier, *keys, kind="citation", version=0):
    return {"provider": provider, "source_id": identifier, "identifiers": list(keys),
            "institutions": ["wistar"], "affiliations": ["The Wistar Institute, Philadelphia, PA"],
            "kind": kind, "version": version}


class SupplementalDiscoveryTests(unittest.TestCase):
    def test_pubmed_binds_every_requested_id_and_separates_index_and_published_dates(self):
        xml = supplemental.parse_xml(b"""
            <PubmedArticleSet><PubmedArticle>
              <MedlineCitation><PMID>123</PMID><Article>
                <ArticleTitle>A <i>study</i></ArticleTitle>
                <Journal><JournalIssue><PubDate><Year>2027</Year><Month>Feb</Month></PubDate></JournalIssue></Journal>
                <AuthorList><Author><AffiliationInfo><Affiliation>The Wistar Institute, Philadelphia, PA</Affiliation></AffiliationInfo></Author></AuthorList>
                <ArticleDate DateType="Electronic"><Year>2026</Year><Month>11</Month><Day>2</Day></ArticleDate>
              </Article></MedlineCitation><PubmedData>
                <History><PubMedPubDate PubStatus="entrez"><Year>2026</Year><Month>11</Month><Day>24</Day></PubMedPubDate></History>
                <ArticleIdList><ArticleId IdType="doi">10.1234/Example</ArticleId></ArticleIdList>
              </PubmedData></PubmedArticle></PubmedArticleSet>
        """)
        row = supplemental.pubmed_records(xml, ["123"])["123"]
        self.assertEqual(row["identifiers"], ["doi:10.1234/example", "pmid:123"])
        self.assertEqual((row["published_online"], row["created_in_pubmed"], row["issue_date"]),
                         ("2026-11-02", "2026-11-24", "2027-02"))
        self.assertEqual(row["title"], "A study")
        with self.assertRaisesRegex(supplemental.CoverageError, "not return all"):
            supplemental.pubmed_records(xml, ["123", "124"])

    def test_pubmed_refuses_truncated_search(self):
        get = Mock(return_value={"esearchresult": {"count": "2", "retstart": "0", "idlist": ["123"]}})
        with self.assertRaisesRegex(supplemental.CoverageError, "every unique result"):
            list(supplemental.collect_pubmed(get, [{"name": "Wistar Institute", "aliases": []}], DAY, DAY))
        self.assertIn("[crdt]", get.call_args.args[2]["term"])

    def test_preprint_feed_binds_repository_versions_and_refuses_partial_results(self):
        row = {"doi": "10.1101/preprint", "date": str(DAY), "version": "3", "server": "bioRxiv",
               "published": "10.1234/journal", "title": "A study", "abstract": "Code is available at https://github.com/owner/repo.",
               "author_corresponding_institution": "The Wistar Institute"}
        def get(*_):
            return {"messages": [{"status": "ok", "interval": f"{DAY}:{DAY}", "cursor": 0, "total": "1",
                                  "count": 1}], "collection": [row]}
        version, = supplemental.collect_preprints(get, "biorxiv", DAY, DAY)
        self.assertEqual((version["version"], version["first_posted"], version["version_posted"]), (3, None, str(DAY)))
        self.assertEqual(version["published_as_doi"], "10.1234/journal")
        self.assertEqual(version["code_links"], ["https://github.com/owner/repo"])

        partial = get()
        partial["messages"][0]["total"] = "2"
        with self.assertRaisesRegex(supplemental.CoverageError, "did not cover"):
            list(supplemental.collect_preprints(lambda *_: partial, "biorxiv", DAY, DAY))
        replayed = get()
        replayed["messages"][0].update(total="2", count=2)
        replayed["collection"] = [row, dict(row)]
        self.assertEqual(len(list(supplemental.collect_preprints(lambda *_: replayed, "biorxiv", DAY, DAY))), 1)
        replayed["collection"][1]["title"] = "A contradictory title"
        with self.assertRaisesRegex(supplemental.CoverageError, "Conflicting observations"):
            list(supplemental.collect_preprints(lambda *_: replayed, "biorxiv", DAY, DAY))

    def test_exact_aliases_merge_observations_without_merging_the_journal_version(self):
        preprint = observation("biorxiv", "10.1101/a", "doi:10.1101/a", kind="preprint", version=1)
        revision = {**preprint, "version": 2, "published_as_doi": "10.1234/journal"}
        article = observation("pubmed", "123", "pmid:123", "doi:10.1234/journal", "pmcid:PMC777")
        baseline = [{"id": "doi:10.1234/journal", "doi": "10.1234/journal", "pmid": "123", "type": "article"}]
        groups = list(supplemental.reconcile([preprint, article, revision], baseline, set()))
        self.assertEqual(len(groups), 2)
        by_status = {row["status"]: row for row in groups}
        self.assertEqual(len(by_status["candidate"]["observations"]), 2)
        self.assertEqual(by_status["candidate"]["published_as_dois"], ["10.1234/journal"])
        self.assertEqual(by_status["existing"]["catalog_ids"], ["doi:10.1234/journal"])
        dispute = {**article, "identifiers": ["pmid:123", "doi:10.1234/wrong"]}
        self.assertEqual(next(supplemental.reconcile([dispute], baseline, set()))["status"], "identity_conflict")
        self.assertEqual(next(supplemental.reconcile([article], baseline, {"doi:10.1234/journal"}))["status"], "held")

    def test_github_code_link_requires_exact_paper_and_code_statement(self):
        xml = supplemental.parse_xml(b"""
          <article xmlns:xlink="http://www.w3.org/1999/xlink">
            <front><article-meta><article-id pub-id-type="pmcid">PMC777</article-id></article-meta></front>
            <body>
              <p>We used https://github.com/third-party/tools and its examples.</p>
              <sec><title>Code availability</title>
                <p><ext-link xlink:href="https://github.com/TheLab/Repo/tree/main">code</ext-link></p>
              </sec>
            </body>
            <back>
              <fn-group><fn><p>Code availability</p>
              <p>Available at github.com/AnotherLab/Repo.</p>
              </fn></fn-group>
            </back>
          </article>
        """)
        self.assertEqual(supplemental.jats_repositories(xml, "PMC777"),
                         ["https://github.com/anotherlab/repo", "https://github.com/thelab/repo"])
        with self.assertRaisesRegex(supplemental.CoverageError, "requested PMCID"):
            supplemental.jats_repositories(xml, "PMC888")

    def test_source_failure_does_not_advance_its_checkpoint_or_emit_partial_rows(self):
        def partial(*args):
            yield observation("medrxiv", "bad", "doi:10.1000/partial", kind="preprint")
            raise supplemental.CoverageError("missing page")

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            output = state / "private-review"
            with patch.object(discovery, "MechanicalProjector"), patch.object(discovery, "affiliations", return_value=["wistar"]), \
                    patch.object(discovery, "collect_pubmed", return_value=[observation("pubmed", "123", "pmid:123")]), \
                    patch.object(discovery, "collect_preprints", side_effect=partial):
                summary = discovery.stage(state, output, DAY, DAY, [], set(), ["pubmed", "medrxiv"], checkpoints=True)
            self.assertEqual(summary["sources"]["medrxiv"]["status"], "failed")
            self.assertEqual(summary["works"], {"candidate": 1})
            self.assertTrue((state / "discovery-checkpoints/pubmed.json").is_file())
            self.assertFalse((state / "discovery-checkpoints/medrxiv.json").exists())
            review = json.loads((output / "review.json").read_text())
            self.assertEqual(review["works"][0]["identifiers"], ["pmid:123"])

    def test_first_failed_window_is_replayed_when_the_publication_cursor_moves(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "hold-ids.txt").touch()
            (state / "discovery-sources.json").write_text(json.dumps({"start": str(DAY), "review_sources": ["pubmed"]}))
            with patch.object(discovery, "MechanicalProjector"), \
                    patch.object(discovery, "collect_pubmed", side_effect=[supplemental.CoverageError("error"), []]) as fetch:
                discovery.run_scheduled(state, state, DAY, {}, set(), str(DAY))
                self.assertFalse((state / "discovery-checkpoints/pubmed.json").exists())
                discovery.run_scheduled(state, state, date(2026, 11, 25), {}, set(), "2026-11-26")
            self.assertEqual(fetch.call_args.args[-2:], (DAY, date(2026, 11, 25)))
            cursor = json.loads((state / "discovery-checkpoints/pubmed.json").read_text())
            self.assertEqual(cursor["through"], "2026-11-25")
            self.assertTrue(Path(cursor["review"]).is_file())

    def test_pmc_retries_failed_and_deferred_papers_without_rechecking_finished_ones(self):
        def paper(number, day):
            return {"id": f"pmid:{number}", "pmid": str(number), "pmcid": f"PMC{number}", "added": day}

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "hold-ids.txt").touch()
            (state / "discovery-sources.json").write_text(json.dumps({"start": str(DAY), "review_sources": ["pubmed"]}))
            catalog = {row["id"]: row for row in (paper(1, str(DAY)), paper(2, str(DAY)),
                                                 paper(3, str(DAY)), paper(4, str(DAY)))}
            get = Mock(side_effect=[object(), discovery.MetadataError("europepmc", "receipt", 500)])
            with patch.object(discovery, "MechanicalProjector"), patch.object(discovery, "collect_pubmed", return_value=[]), \
                    patch.object(discovery, "paced_requests", return_value=get), \
                    patch.object(discovery, "jats_repositories", return_value=["https://github.com/example/repo"]):
                result = discovery.run_scheduled(state, state, DAY, catalog, set(), "2026-11-25")
                self.assertEqual(result["sources"]["pmc_code"],
                                 {"checked": 1, "failed": 1, "unavailable": 0, "deferred": 2, "eligible": 4})
                progress = state / discovery.PMC_PROGRESS
                self.assertEqual(json.loads(progress.read_text())["pending"], ["pmid:3", "pmid:4", "pmid:2"])
                catalog["pmid:5"] = paper(5, "2026-11-26")
                get.reset_mock()
                get.side_effect = [object(), object(), object()]
                result = discovery.run_scheduled(state, state, date(2026, 11, 25), catalog, {"pmid:4"}, "2026-11-26")
                self.assertEqual([call.args[1] for call in get.call_args_list],
                                 ["/PMC3/fullTextXML", "/PMC2/fullTextXML", "/PMC5/fullTextXML"])
                self.assertEqual(result["sources"]["pmc_code"]["checked"], 3)
                self.assertEqual(json.loads(progress.read_text()), {"through": "2026-11-26", "pending": []})

    def test_pmc_defers_papers_past_the_request_limit(self):
        rows = [{"id": f"pmid:{i}", "pmcid": f"PMC{i}"} for i in range(1, 64)]
        with patch.object(discovery, "jats_repositories", return_value=[]):
            summary, pending = discovery.scan_papers(Mock(), rows, set(), [])
        self.assertEqual(summary["checked"], 60)
        self.assertEqual(summary["deferred"], 3)
        self.assertEqual(pending, ["pmid:61", "pmid:62", "pmid:63"])

    def test_account_pass_distinguishes_pmc_metadata_from_full_text(self):
        front = """
            <front><article-meta><article-id pub-id-type="pmc">17</article-id></article-meta></front>
        """
        targets = [{"id": "pmid:99", "pmcid": "PMC17"}]
        metadata = Mock(return_value=supplemental.parse_xml(f"<article>{front}</article>".encode()))
        summary, retry = discovery.scan_papers(metadata, targets, set(), [], {})
        self.assertEqual((summary["checked"], summary["unavailable"], retry), (0, 1, []))
        self.assertEqual(metadata.call_args.args[2]["db"], "pmc")
        text = supplemental.parse_xml(f"""<article>{front}
          <body><p>Code is available at https://github.com/example/analysis.</p></body>
          </article>""".encode())
        links = []
        summary, retry = discovery.scan_papers(Mock(return_value=text), targets, set(), links, {})
        self.assertEqual((summary["checked"], summary["unavailable"], retry), (1, 0, []))
        self.assertEqual(links[0]["repo"], "https://github.com/example/analysis")

    def test_github_push_queue_deduplicates_and_drops_published_or_removed_repositories(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "discovery-sources.json").write_text(json.dumps({"start": str(DAY), "review_github_pushes": True}))
            queue = state / "github-push-candidates.json"
            queue.write_text(json.dumps({"1": {"id": "1"}, "2": {"id": "2"}, "3": {"id": "3"}}))
            with patch.object(discovery, "discover_projects", return_value=({"3": {"id": "3"}, "4": {"id": "4"}}, 1)) as scan:
                summary = discovery.run_github_review(state, state, DAY, {"1": {}}, {"2"}, "2026-11-25")
            self.assertEqual(scan.call_args.kwargs, {"sort": "pushed"})
            self.assertEqual(summary, {"status": "complete", "candidates": 2, "queued": 2, "skipped": 1})
            self.assertEqual(set(json.loads(queue.read_text())), {"3", "4"})
            cursor = json.loads((state / "discovery-checkpoints/github-pushes.json").read_text())
            self.assertEqual(cursor["through"], str(DAY))
