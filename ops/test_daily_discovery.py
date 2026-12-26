from datetime import date, timedelta
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

import daily_discovery as discovery
import supplemental

DAY = date(2026, 11, 24)


def observation(provider, identifier, *keys, kind="citation", version=0):
    return {"provider": provider, "source_id": identifier, "identifiers": list(keys),
            "institutions": ["wistar"], "affiliations": ["The Wistar Institute, Philadelphia, PA"],
            "kind": kind, "version": version}


def feed_response(status=200, payload=None, *, retry_after=None):
    response = BytesIO(json.dumps(payload).encode())
    response.code = status
    response.headers = {"Retry-After": retry_after} if retry_after else {}
    return response


def preprint_page(provider, first, last, offset, total, *, repeated=None):
    rows = [{"doi": f"10.1101/{provider}-{index if repeated is None else repeated}", "date": last,
             "version": "1", "server": provider, "title": "A study",
             "author_corresponding_institution": "The Wistar Institute"}
            for index in range(offset, min(offset + 30, total))]
    return {"messages": [{"status": "ok", "interval": f"{first}:{last}", "cursor": offset,
                          "count": len(rows), "total": total}], "collection": rows}


def empty_relations(first, last):
    return {"messages": [{"status": f"No articles found for {first} {last}"}], "collection": []}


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

    def test_same_relation_retains_date_variants_and_rejects_other_conflicts(self):
        row = {"preprint_doi": "10.1101/paper", "published_doi": "10.1234/journal",
               "preprint_platform": "medrxiv", "preprint_date": "2026-08-28",
               "published_date": str(DAY), "preprint_title": "A study"}
        def read(*rows):
            page = {"messages": [{"status": "ok", "interval": f"{DAY}:{DAY}", "cursor": 0,
                                  "count": len(rows), "total": len(rows)}], "collection": rows}
            return list(supplemental.collect_published_preprints(lambda *_: page, "medrxiv", DAY, DAY))
        other = {**row, "preprint_date": "2026-08-26"}
        relation, = read(row, other, row)
        self.assertEqual(relation["reported_preprint_dates"], ["2026-08-26", "2026-08-28"])
        self.assertEqual(relation["journal_publication_day"], str(DAY))
        self.assertEqual(read(other, row), [relation])
        for diff in ({"preprint_title": "Conflicting"}, {"preprint_date": "2026-08-32"},
                     {"preprint_date": None}, {"preprint_author_corresponding_institution": "Different"}):
            with self.assertRaises(supplemental.CoverageError):
                read(row, {**other, **diff})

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

    def test_preprint_pagination_and_versions_require_exact_integers(self):
        def read(page):
            return list(supplemental.collect_preprints(lambda *_: page, "medrxiv", DAY, DAY))

        for field, number in (("cursor", 0), ("total", 1), ("count", 1), ("version", 1)):
            page = preprint_page("medrxiv", str(DAY), str(DAY), 0, 1)
            container = page["collection" if field == "version" else "messages"][0]
            for value in (number, str(number)):
                container[field] = value
                self.assertEqual(len(read(page)), 1)
            for value in (bool(number), float(number), number + 0.5, -1, f" {number}", f"+{number}",
                          "０" if number == 0 else "１", None):
                container[field] = value
                with self.subTest(field=field, value=value), self.assertRaises(supplemental.CoverageError):
                    read(page)

    def test_preprint_adjacent_duplicate_requires_matching_shifted_page(self):
        rows = [row for offset in (0, 30, 60)
                for row in preprint_page("biorxiv", str(DAY), str(DAY), offset, 61)["collection"]]
        rows[30], rows[32] = dict(rows[29]), dict(rows[31])
        calls = []
        def get(_, path, params):
            offset = int(path.split("/")[-2])
            calls.append(offset)
            page = preprint_page("biorxiv", str(DAY), str(DAY), offset, len(rows))
            page["collection"] = rows[offset:offset + 30]
            if offset == 15:
                modify(page)
            return page
        def read():
            return list(supplemental.collect_preprints(get, "biorxiv", DAY, DAY))
        modify = lambda page: None
        records = read()
        self.assertEqual(calls, [0, 30, 15, 60])
        self.assertEqual([r["source_id"] for r in records], list(dict.fromkeys(r["doi"] for r in rows)))
        for modify in (lambda page: page["collection"].reverse(),
                       lambda page: page["collection"].pop(),
                       lambda page: page["messages"][0].update(total=62),
                       lambda page: page["messages"][0].update(cursor=30),
                       lambda page: page["messages"][0].update(count=29),
                       lambda page: page["messages"][0].update(cursor=15.5),
                       lambda page: page["messages"][0].update(count=30.5),
                       lambda page: page["messages"][0].update(total=61.5)):
            with self.assertRaises(supplemental.CoverageError):
                read()
        modify = lambda page: None
        rows[30]["date"] = "2026-11-23"
        with self.assertRaises(supplemental.CoverageError):
            read()
        rows[30] = dict(rows[29])
        rows[40] = dict(rows[0])
        with self.assertRaises(supplemental.CoverageError):
            read()
        rows[30:60] = rows[:30]
        with self.assertRaises(supplemental.CoverageError):
            read()

    def test_invalid_shifted_page_keeps_previous_checkpoint_until_consistent_retry(self):
        rows = preprint_page("medrxiv", str(DAY), str(DAY), 0, 60)["collection"]
        rows += preprint_page("medrxiv", str(DAY), str(DAY), 30, 60)["collection"]
        rows[30] = dict(rows[29])
        rows[20]["version"] = 1

        def request(req, **_):
            route, provider, start, end, offset, *_ = urlsplit(req.full_url).path.strip("/").split("/")
            if route == "pubs":
                return feed_response(payload=empty_relations(start, end))
            offset = int(offset)
            page = preprint_page(provider, start, end, offset, len(rows))
            page["collection"] = [dict(row) for row in rows[offset:offset + 30]]
            if offset == 15:
                if invalid == "version":
                    page["collection"][5]["version"] = True
                elif invalid:
                    page["messages"][0][invalid] += 0.5
                else:
                    page["messages"][0].update(cursor="15", total="60", count="30")
            return feed_response(payload=page)

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            checkpoint = state / "discovery-checkpoints/medrxiv.json"
            checkpoint.parent.mkdir()
            previous = json.dumps({"through": str(DAY - timedelta(days=1))})
            checkpoint.write_text(previous)
            with patch.object(discovery, "MechanicalProjector"), patch.object(discovery, "affiliations", return_value=[]), \
                    patch("receipts.build_opener", return_value=Mock(open=request)), patch.object(supplemental, "sleep"):
                for invalid in ("cursor", "count", "total", "version", None):
                    result = discovery.stage(state, state / str(invalid), DAY, DAY, [], set(), ["medrxiv"], checkpoints=True)
                    source = result["sources"]["medrxiv"]
                    if invalid:
                        self.assertEqual(source["status"], "failed")
                        self.assertEqual(source["error"], "CoverageError")
                        self.assertEqual(checkpoint.read_text(), previous)
                    else:
                        self.assertEqual(source["seen"], 59)
                        self.assertEqual(json.loads(checkpoint.read_text())["through"], str(DAY))

    def test_preprint_publication_overlap_still_fails(self):
        rows = [{"preprint_doi": f"10.1101/{i}", "published_doi": f"10.1234/{i}"} for i in range(100)]
        def get(_, path, params):
            self.assertIn("/pubs/", path)
            offset = int(path.split("/")[-1])
            return {"messages": [{"status": "ok", "interval": f"{DAY}:{DAY}", "cursor": offset,
                                   "count": 100, "total": 200}],
                    "collection": rows if not offset else rows[::-1]}
        with self.assertRaises(supplemental.CoverageError):
            list(supplemental.preprint_feed(get, "biorxiv", DAY, DAY, published=True))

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

    def test_nightly_retries_503_and_reuses_preprint_pages_until_relations_finish(self):
        calls = []
        recovering = False

        def request(req, **_):
            route, provider, start, end, offset, *_ = urlsplit(req.full_url).path.strip("/").split("/")
            calls.append((route, provider, start, end, int(offset)))
            if len(calls) == 1:
                return feed_response(503, retry_after="7")
            if route == "pubs":
                if provider == "medrxiv" and not recovering:
                    return feed_response(503)
                return feed_response(payload=empty_relations(start, end))
            return feed_response(payload=preprint_page(provider, start, end, int(offset), 31))

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "hold-ids.txt").touch()
            (state / "discovery-sources.json").write_text(json.dumps({
                "start": str(DAY), "review_sources": ["biorxiv", "medrxiv"]}))
            checkpoints = state / "discovery-checkpoints"
            with patch.object(discovery, "MechanicalProjector"), \
                    patch.object(discovery, "affiliations", return_value=["wistar"]), \
                    patch("receipts.build_opener", return_value=Mock(open=request)), \
                    patch.object(supplemental, "sleep") as pause:
                first = discovery.run_scheduled(state, state, DAY, {}, set(), str(DAY))
                self.assertEqual(first["sources"]["biorxiv"]["seen"], 31)
                self.assertEqual(first["sources"]["medrxiv"]["http"], 503)
                self.assertEqual(first["works"], {"candidate": 31})
                self.assertEqual([c.args[0] for c in pause.call_args_list if c.args[0] >= 2], [7, 2, 5, 10])
                self.assertEqual(sum(route == "pubs" and provider == "medrxiv" for route, provider, *_ in calls), 4)
                self.assertFalse((checkpoints / "medrxiv.json").exists())
                self.assertEqual(json.loads((checkpoints / "biorxiv.json").read_text())["through"], str(DAY))
                pending = checkpoints / "medrxiv-pending.json"
                first_receipts = Path(json.loads(pending.read_text())["receipts"])

                previous_calls = len(calls)
                recovering = True
                tomorrow = DAY + timedelta(days=1)
                second = discovery.run_scheduled(state, state, tomorrow, {}, set(), str(tomorrow))
            medrxiv_requests = [c for c in calls[previous_calls:] if c[1] == "medrxiv"]
            self.assertEqual(medrxiv_requests, [("pubs", "medrxiv", str(DAY - timedelta(days=13)), str(DAY), 0)])
            self.assertEqual(second["sources"]["medrxiv"]["seen"], 31)
            cursor = json.loads((checkpoints / "medrxiv.json").read_text())
            self.assertEqual(cursor["through"], str(DAY))
            review = json.loads(Path(cursor["review"]).read_text())
            self.assertEqual(Path(review["sources"]["medrxiv"]["receipts"]), first_receipts)
            self.assertFalse(pending.exists())
            self.assertEqual(json.loads((checkpoints / "biorxiv.json").read_text())["through"], str(tomorrow))

    def test_inconsistent_retained_pages_restart_the_same_window_before_checkpointing(self):
        attempt = 1
        fetched_offsets = []

        def request(req, **_):
            route, provider, start, end, offset, *_ = urlsplit(req.full_url).path.strip("/").split("/")
            self.assertEqual((start, end), (str(DAY - timedelta(days=13)) if route == "pubs" else str(DAY), str(DAY)))
            if route == "pubs":
                return feed_response(payload=empty_relations(start, end))
            offset = int(offset)
            fetched_offsets.append(offset)
            if attempt == 1 and offset == 30:
                return feed_response(503)
            return feed_response(payload=preprint_page(provider, start, end, offset, 31,
                                                       repeated=29 if attempt == 2 else None))

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "hold-ids.txt").touch()
            (state / "discovery-sources.json").write_text(json.dumps({"start": str(DAY), "review_sources": ["biorxiv"]}))
            checkpoint = state / "discovery-checkpoints/biorxiv.json"
            with patch.object(discovery, "MechanicalProjector"), patch.object(discovery, "affiliations", return_value=[]), \
                    patch("receipts.build_opener", return_value=Mock(open=request)), patch.object(supplemental, "sleep"):
                failed = discovery.run_scheduled(state, state, DAY, {}, set(), str(DAY))
                self.assertEqual(failed["sources"]["biorxiv"]["http"], 503)
                original_receipts = Path(failed["sources"]["biorxiv"]["receipts"])
                self.assertFalse(checkpoint.exists())
                attempt = 2
                fetched_offsets.clear()
                changed = discovery.run_scheduled(state, state, DAY + timedelta(days=1), {}, set(), str(DAY))
                self.assertEqual(fetched_offsets, [30])
                self.assertIn("repeated records", changed["sources"]["biorxiv"]["detail"])
                self.assertFalse(checkpoint.exists())
                attempt = 3
                fetched_offsets.clear()
                recovered = discovery.run_scheduled(state, state, DAY + timedelta(days=2), {}, set(), str(DAY))
            self.assertEqual(fetched_offsets, [0, 30])
            self.assertEqual(recovered["sources"]["biorxiv"]["seen"], 31)
            self.assertTrue(original_receipts.is_dir())
            self.assertNotEqual(recovered["sources"]["biorxiv"]["receipts"], str(original_receipts))
            self.assertEqual(json.loads(checkpoint.read_text())["through"], str(DAY))

    def test_preprint_transport_leaves_other_errors_and_long_retry_after_to_the_next_run(self):
        for provider, status, wait in (("biorxiv", 429, "2"), ("medrxiv", 503, "120"), ("pubmed", 503, None)):
            with self.subTest(provider=provider, status=status):
                store = Mock()
                store.get.side_effect = discovery.MetadataError(provider, "receipt", status, wait)
                with self.assertRaises(discovery.MetadataError):
                    supplemental.paced_requests(store)(provider, "/test", {})
                store.get.assert_called_once()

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
