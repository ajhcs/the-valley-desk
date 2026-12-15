import datetime as dt
import json
import sqlite3
import unittest

import ai_citations as citations
import ai_referrals as referrals


DAY = dt.date(2026, 1, 3)
END = DAY + dt.timedelta(days=2)


def stub(query):
    def group(value):
        return [{"count": value, "avg": {"sampleInterval": 10}, "dimensions": {"date": str(DAY)}}] if value else []
    assert 'requestHost_in:["thevalleydesk.org", "www.thevalleydesk.org"]' in query
    assert 'refererHost}' not in query
    return {k: group(v) for k, v in {"loads": 11, "external": 4, "internal": 2, "identified": 6,
                                    "matched": 3, **{p: 0 for p in referrals.PROVIDERS},
                                    "chatgpt": 2, "claude": 1}.items()}


class Referrals(unittest.TestCase):
    def test_missing_days_are_not_measured_zeros(self):
        report = referrals.report(DAY, END, stub)
        self.assertEqual(report["days_with_data"], 1)
        self.assertEqual(report["days"][0]["mean_load_sample_interval"], 10)
        self.assertIsNone(report["days"][1]["mean_load_sample_interval"])
        self.assertEqual(report["totals_on_observed_days"]["matched"], 3)
        self.assertEqual(report["days"][0]["perplexity"], 0)
        self.assertIsNone(report["days"][1]["perplexity"])
        none = referrals.report(DAY, END, lambda q: {k: [] for k in stub(q)})
        self.assertIsNone(none["totals_on_observed_days"]["matched"])

    def test_reject_missing_group_overlap_and_mismatched_totals(self):
        for bad in [None, [], [{"count": 2, "dimensions": {"date": str(DAY)}}] * 2]:
            with self.assertRaises(ValueError):
                referrals.report(DAY, END, lambda q: {**stub(q), "chatgpt": bad})
        with self.assertRaises(ValueError):
            referrals.report(DAY, DAY, stub)

    def test_counter_readback(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript((referrals.ROOT / "migrations/0060_ai_landings.sql").read_text())
        for source in referrals.PROVIDERS:
            db.execute("INSERT INTO ai_landings VALUES (?,?,'referrer','home','reported',1)", (str(DAY), source))
        for kind, source in [("tag", "chatgpt"), ("both", "claude"), ("conflict", "other"), ("referrer", "other")]:
            db.execute("INSERT INTO ai_landings VALUES (?,?,?,'commons','reported',2)", (str(DAY), source, kind))
        data = referrals.landings(DAY, END, lambda sql: [dict(row) for row in db.execute(sql)])
        self.assertEqual(data["days"][0]["totals"]["reported"], {"ai_referrer": len(referrals.PROVIDERS) + 2,
                                                   "tag_only": 2, "conflict": 2, "other_referrer": 2})
        self.assertIsNone(data["days"][1]["totals"])


def answer(*urls, ident="resp_sample"):
    refs = [{"type": "url_citation", "url": url, "start_index": 0, "end_index": 7} for url in urls]
    return json.dumps({
        "id": ident, "object": "response", "status": "completed", "created_at": 1700000000,
        "output": [{"type": "web_search_call", "action": {"sources": [{"url": "https://thevalleydesk.org/"}]}},
                   {"type": "message", "role": "assistant", "status": "completed", "content": [
                       {"type": "output_text", "text": "Private answer https://thevalleydesk.org/", "annotations": refs}]}]
    }).encode()


class Citations(unittest.TestCase):
    def test_answers_links_and_candidates_have_separate_denominators(self):
        positive = answer("https://www.thevalleydesk.org/discover/data?x=private",
                          "https://thevalleydesk.org/discover/data/#abc",
                          "https://thevalleydesk.org/discover/works")
        negative = answer("https://thevalleydesk.org.fake.example/discover/data",
                          "https://thevalleydesk.org@other.example/", ident="resp_neg")
        result = citations.responses(b"\n".join([positive, negative, positive]), "controlled")
        self.assertEqual((result["answers_checked"], result["answers_citing_site"], result["answer_path_pairs"]), (2, 1, 2))
        self.assertEqual(result["duplicate_records_ignored"], 1)
        self.assertEqual(result["sample"], "controlled")
        self.assertEqual(result["evidence"][0]["annotations"], 3)
        self.assertNotIn("private", json.dumps(result).lower())
        self.assertNotIn("resp_sample", json.dumps(result))

    def test_unrecognized_site_path_keeps_the_citation_without_disclosing_the_path(self):
        result = citations.responses(answer("https://thevalleydesk.org/archive/private?key=secret",
                                            "https://www.thevalleydesk.org/archive/private/#footer"), "observed")
        self.assertEqual(result["answers_citing_site"], 1)
        self.assertEqual(result["answer_path_pairs"], 1)
        self.assertTrue(result["evidence"][0]["page_paths"][0].startswith("other-sha256-"))
        self.assertNotIn("private", json.dumps(result))
        self.assertNotIn("secret", json.dumps(result))

    def test_no_implicit_zeros_or_ambiguous_spans(self):
        positive = answer("https://thevalleydesk.org/")
        for data in [b"", positive + b"\n" + answer(), positive.replace(b"completed", b"incomplete"),
                     positive.replace(b'"end_index": 7', b'"end_index": 900'),
                     answer("https://thevalleydesk.org:123/discover"), answer("https://user@thevalleydesk.org/")]:
            with self.assertRaises(ValueError):
                citations.responses(data, "observed")

    def test_manual_review_binds_each_link_to_the_captured_answer(self):
        url = "https://thevalleydesk.org/discover/publication/abc?ref=private"
        text = "Evidence from [the paper](" + url + ")"
        obj = dict(provider="perplexity", reviewed=True, answer_id="my-private-example",
                   observed_utc_day="2025-12-01", answer_markdown=text, cited_links=[url],
                   markdown_sha256=citations.digest(text.encode()))
        def capture(**diff):
            return citations.responses(json.dumps({**obj, **diff}).encode(), "observed", reviewed=True)
        result = capture()
        self.assertEqual(result["answers_citing_site"], 1)
        self.assertNotIn("private", json.dumps(result))
        for bad in [dict(reviewed=False), dict(answer_markdown=text + "!"),
                    dict(cited_links=[url + "different"])]:
            with self.assertRaises(ValueError):
                capture(**bad)

    def test_bing_pages_not_answers(self):
        raw = b"URL,Citations\nhttps://thevalleydesk.org/discover/data?a=1,5\nhttps://thevalleydesk.org/discover/data?a=2,3\n"
        result = citations.bing(raw, DAY, END)
        self.assertEqual(result["reported_page_citations"], {"/discover/data": 8})
        self.assertNotIn("answers_checked", result)
        for bad in [raw + raw.splitlines()[1], raw.replace(b",3", b",-1"), raw.replace(b".org/", b".org.example/")]:
            with self.assertRaises(ValueError):
                citations.bing(bad, DAY, END)
