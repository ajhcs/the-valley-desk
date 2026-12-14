"""Validate reviewed-events.jsonl against event.schema.json and the review rules.

Plain unittest and the standard library only. Run with:
    python3 -B -m unittest discover -s scripts/regional-data/history
"""

import calendar
import datetime
import json
import os
import re
import runpy
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
INPUT = os.environ.get("TVD_HISTORY_INPUT")
FIXTURE = HERE.parents[2] / "test/fixtures/history/cutoffs.py"
SCHEMA = HERE / "event.schema.json"
ROSTER = HERE.parent / "hospital-coverage" / "roster" / "sites.jsonl"

# Private register identifiers ("history-ed-event:...") and wording about the private review never reach public text.
REGISTER_ID = re.compile(r"\b[a-z]+(?:-[a-z]+)*-event:[a-z0-9][a-z0-9-]*")
PRIVATE_WORDING = re.compile(r"\b[Tt]he register\b|\b[Rr]egister(?:'s)? (?:date|flag|lists|files|shows|adds|cites)\b"
                             r"|\b[a-z_]+\.py\b|\bI (?:read|could|found|checked|fetched|did|have|was)\b"
                             r"|\b[Ss]ources? read\b|\bread visually\b|\breview tool\b|\b[Rr]eviewer\b"
                             r"|\b[Tt]he review (?:is|was)\b|\breturns (?:HTTP )?40[34]\b")
# The staging input excludes private notes.
PRIVATE_KEYS = {"register_event_id", "decision_reason"}
# Private decisions are checked against a separate review file. CI exercises fictional holds.
HELD = {f"closure:withheld-{i}" for i in range(3)}

REGION = {"42017", "42029", "42045", "42091", "42101", "34005", "34007", "34015", "34021"}
CATEGORY_PREFIX = {
    "closure", "emergency", "maternity", "inpatient", "ownership", "network",
    "capacity", "name", "finance-components", "other",
}


def check(value, schema, path="$"):
    """Validate the JSON Schema subset used by event.schema.json; return error strings."""
    errors = []
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{path}: {value!r} not in {schema['enum']}")
    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        kinds = {
            "string": lambda v: isinstance(v, str),
            "null": lambda v: v is None,
            "array": lambda v: isinstance(v, list),
            "object": lambda v: isinstance(v, dict),
            "boolean": lambda v: isinstance(v, bool),
        }
        if not any(kinds[t](value) for t in types):
            return errors + [f"{path}: expected {types}, got {type(value).__name__}"]
    if isinstance(value, str):
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"{path}: {value!r} does not match {schema['pattern']}")
        if len(value) < schema.get("minLength", 0):
            errors.append(f"{path}: shorter than {schema['minLength']}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            errors.append(f"{path}: fewer than {schema['minItems']} items")
        for i, item in enumerate(value):
            errors += check(item, schema.get("items", {}), f"{path}[{i}]")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                errors.append(f"{path}: missing {key}")
        if schema.get("additionalProperties") is False:
            for key in value:
                if key not in props:
                    errors.append(f"{path}: unexpected key {key}")
        for key, sub in props.items():
            if key in value:
                errors += check(value[key], sub, f"{path}.{key}")
    return errors


def parse_date(text):
    return datetime.date.fromisoformat(text)


def precision_errors(stage):
    start, end, precision = stage["date_start"], stage["date_end"] or stage["date_start"], stage["precision"]
    try:
        a, b = parse_date(start), parse_date(end)
    except ValueError as exc:
        return [f"invalid date: {exc}"]
    errors = []
    if a > b:
        errors.append(f"date_start {start} after date_end {end}")
    if precision == "month":
        if a.day != 1:
            errors.append(f"month precision must start on day 1, got {start}")
        if b.day != calendar.monthrange(b.year, b.month)[1]:
            errors.append(f"month precision must end on a month's last day, got {end}")
    if precision == "year":
        if (a.month, a.day) != (1, 1) or (b.month, b.day) != (12, 31):
            errors.append(f"year precision must span Jan 1 to Dec 31, got {start}..{end}")
    return errors


def bounds(stage):
    """First and last possible day of a stage's (or plan's) dates; month and year precision already span their period."""
    return parse_date(stage["date_start"]), parse_date(stage["date_end"] or stage["date_start"])


def occurrence_problems(events):
    problems = []
    for n, event in events:
        for i, stage in enumerate(event["stages"]):
            _, high = bounds(stage)
            known = stage["knowable_from"]
            mid = stage["date_kind"] == "point" and known is not None and parse_date(known) < high
            stated = stage["evidence_reports_occurrence"]
            if mid and not (stated and stated.strip()):
                problems.append(f"line {n} stage {i}: evidence public {known}, before {high}, without evidence_reports_occurrence")
            if not mid and stated is not None:
                problems.append(f"line {n} stage {i}: evidence_reports_occurrence where it is not needed")
    return problems


def load_events():
    if not INPUT:
        return list(enumerate(runpy.run_path(str(FIXTURE))["examples"](), 1))
    lines = Path(INPUT).read_text(encoding="utf-8").splitlines()
    return [(n, json.loads(line)) for n, line in enumerate(lines, 1) if line.strip()]


class ReviewedEventsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
        cls.events = load_events()
        cls.roster = {
            json.loads(line)["site_id"]
            for line in ROSTER.read_text(encoding="utf-8").splitlines()
            if line.strip()
        }

    def test_file_is_not_empty(self):
        self.assertGreater(len(self.events), 0)

    def test_every_line_matches_schema(self):
        problems = []
        for n, event in self.events:
            problems += [f"line {n}: {e}" for e in check(event, self.schema)]
        self.assertEqual(problems, [])

    def test_event_ids_are_unique_and_prefixed_by_category(self):
        seen, problems = set(), []
        for n, event in self.events:
            eid = event["event_id"]
            if eid in seen:
                problems.append(f"line {n}: duplicate {eid}")
            seen.add(eid)
            if eid.split(":", 1)[0] != event["category"]:
                problems.append(f"line {n}: {eid} prefix differs from category {event['category']}")
        self.assertEqual(problems, [])

    def test_history_inputs_stay_outside_the_repository(self):
        self.assertFalse((HERE / "reviewed-events.jsonl").exists())
        self.assertFalse((HERE / "review-notes.jsonl").exists())

    def test_private_review_fields_are_not_in_the_input(self):
        problems = [f"line {n}: {sorted(PRIVATE_KEYS & set(e))}" for n, e in self.events if PRIVATE_KEYS & set(e)]
        problems += [f"line {n}: reviewed carries {sorted(e['reviewed'])}" for n, e in self.events if set(e["reviewed"]) != {"date"}]
        self.assertEqual(problems, [])

    def test_sources_are_unique_and_every_citation_resolves(self):
        problems = []
        for n, event in self.events:
            listed = [s["source_id"] for s in event["sources"]]
            if len(listed) != len(set(listed)):
                problems.append(f"line {n}: duplicate source_id")
            urls = [s["url"] for s in event["sources"]]
            if len(urls) != len(set(urls)):
                problems.append(f"line {n}: the same URL is listed twice")
            cited = set()
            for i, stage in enumerate(event["stages"]):
                for sid in stage["source_ids"] + (stage["planned"]["source_ids"] if stage["planned"] else []):
                    cited.add(sid)
                    if sid not in listed:
                        problems.append(f"line {n} stage {i}: cites unlisted {sid}")
            for i, item in enumerate(event["competing_evidence"]):
                for sid in item["source_ids"]:
                    cited.add(sid)
                    if sid not in listed:
                        problems.append(f"line {n} competing {i}: cites unlisted {sid}")
            for sid in sorted(set(listed) - cited):
                problems.append(f"line {n}: {sid} is listed but never cited")
        self.assertEqual(problems, [])

    def test_roster_matches_exist(self):
        problems = []
        for n, event in self.events:
            for site in event["sites"]:
                if site["roster_match"] and site["site_id"] not in self.roster:
                    problems.append(f"line {n}: {site['site_id']} marked roster_match but absent from roster")
                if not site["roster_match"] and site["site_id"] in self.roster:
                    problems.append(f"line {n}: {site['site_id']} is in the roster but roster_match is false")
                if site["roster_match"] and site["site_id"] is None:
                    problems.append(f"line {n}: roster_match without site_id")
        self.assertEqual(problems, [])

    def test_stage_sites_belong_to_the_event(self):
        problems = []
        for n, event in self.events:
            ids = {s["site_id"] for s in event["sites"] if s["site_id"]}
            for i, stage in enumerate(event["stages"]):
                if stage["site_id"] is not None and stage["site_id"] not in ids:
                    problems.append(f"line {n} stage {i}: site {stage['site_id']} not in sites")
        self.assertEqual(problems, [])

    def test_dates_are_iso_with_consistent_precision(self):
        problems = []
        for n, event in self.events:
            for i, stage in enumerate(event["stages"]):
                problems += [f"line {n} stage {i}: {e}" for e in precision_errors(stage)]
                if stage["planned"]:
                    problems += [f"line {n} stage {i} planned: {e}" for e in precision_errors(stage["planned"])]
            for s in event["sources"]:
                for key in ("published", "retrieved"):
                    if s[key] is not None:
                        try:
                            parse_date(s[key])
                        except ValueError:
                            problems.append(f"line {n} {s['source_id']}: bad {key} {s[key]}")
            try:
                parse_date(event["reviewed"]["date"])
            except ValueError:
                problems.append(f"line {n}: bad reviewed.date")
        self.assertEqual(problems, [])

    def test_knowable_from_is_earliest_cited_publication(self):
        problems = []
        for n, event in self.events:
            published = {s["source_id"]: s["published"] for s in event["sources"]}
            for i, stage in enumerate(event["stages"]):
                for at, item in (("", stage), (" planned", stage["planned"])):
                    if not item:
                        continue
                    dates = sorted(published[s] for s in item["source_ids"] if published.get(s))
                    expected = dates[0] if dates else None
                    if item["knowable_from"] != expected:
                        problems.append(
                            f"line {n} stage {i}{at}: knowable_from {item['knowable_from']} != earliest cited publication {expected}"
                        )
        self.assertEqual(problems, [])

    def test_a_source_that_predates_a_stage_only_supports_its_plan(self):
        """Evidence that a stage happened cannot be published before its first possible day; a plan cannot postdate its last."""
        problems = []
        for n, event in self.events:
            published = {s["source_id"]: s["published"] for s in event["sources"]}
            for i, stage in enumerate(event["stages"]):
                low, high = bounds(stage)
                for sid in stage["source_ids"]:
                    if published[sid] and parse_date(published[sid]) < low:
                        problems.append(f"line {n} stage {i}: {sid} ({published[sid]}) predates the stage ({low}); cite it under planned")
                for sid in stage["planned"]["source_ids"] if stage["planned"] else []:
                    if published[sid] and parse_date(published[sid]) > high:
                        problems.append(f"line {n} stage {i}: planned {sid} ({published[sid]}) was published after the stage ({high})")
        self.assertEqual(problems, [])

    def test_an_interval_has_exact_first_and_last_days(self):
        problems = [
            f"line {n} stage {i}: interval needs day precision and a later date_end"
            for n, event in self.events for i, stage in enumerate(event["stages"])
            if stage["date_kind"] == "interval" and (stage["precision"] != "day" or stage["date_end"] <= stage["date_start"])
        ]
        self.assertEqual(problems, [])

    def test_public_text_keeps_private_review_details_out(self):
        """Validate every line, including records on hold."""
        problems = []
        for n, event in self.events:
            public = json.dumps(event, ensure_ascii=False)
            if REGISTER_ID.search(public):
                problems.append(f"line {n}: public text names a private register identifier")
            if PRIVATE_WORDING.search(public):
                problems.append(f"line {n}: public text describes the private review: {PRIVATE_WORDING.search(public).group(0)!r}")
        self.assertEqual(problems, [])

    def test_mid_window_evidence_carries_a_stated_occurrence(self):
        """Evidence published before a point stage's last possible day may describe a plan; it counts only when
        evidence_reports_occurrence states what it reports as already done. The statement is allowed nowhere else."""
        self.assertEqual(occurrence_problems(self.events), [])

    def test_a_mid_window_plan_without_a_stated_occurrence_fails(self):
        """Negative control: a month-dated stage whose only source is a mid-month plan, with no assertion."""
        import copy
        event = copy.deepcopy(next(e for _, e in self.events if e["event_id"] == ("closure:jennersville-2021" if INPUT else "closure:example-change")))
        stage = event["stages"][6]
        stage["source_ids"], stage["knowable_from"], stage["evidence_reports_occurrence"] = ["src-12"], "2025-07-28", None
        stage["date_start"] = "2025-07-01"  # the plan of July 28 now sits inside a July-August window
        self.assertEqual(len(occurrence_problems([(0, event)])), 1)
        stage["evidence_reports_occurrence"] = "   "
        self.assertEqual(len(occurrence_problems([(0, event)])), 1)
        stage["evidence_reports_occurrence"] = "The July 28 release reports the opening as done."
        self.assertEqual(occurrence_problems([(0, event)]), [])
        stage["knowable_from"] = "2025-08-31"
        self.assertEqual(len(occurrence_problems([(0, event)])), 1, "a statement where none is needed also fails")

    def test_editorial_holds_stay_held(self):
        decisions = {e["event_id"]: e["decision"] for _, e in self.events}
        if INPUT:
            notes = Path(os.environ["HISTORY_REVIEW_NOTES"]).read_text(encoding="utf-8")
            rows = [json.loads(line) for line in notes.splitlines() if line.strip()]
            expected = {r["event_id"]: r["decision"] for r in rows}
            self.assertEqual(len(expected), len(rows))
            self.assertEqual(decisions, expected)
        else:
            self.assertEqual({eid for eid, d in decisions.items() if d == "hold"}, HELD)

    def test_published_events_meet_the_bar(self):
        problems = []
        for n, event in self.events:
            if event["decision"] != "publish":
                continue
            if not event["county_fips"] or not set(event["county_fips"]) <= REGION:
                problems.append(f"line {n}: published event outside the nine counties")
            if not any(s["status"] == "confirmed" for s in event["stages"]):
                problems.append(f"line {n}: published event has no confirmed stage")
            if not any(s["role"] == "affected" for s in event["sites"]):
                problems.append(f"line {n}: published event has no affected site")
        self.assertEqual(problems, [])

    def test_reviewed_date_is_not_in_the_future(self):
        problems = [
            f"line {n}: reviewed date in the future"
            for n, e in self.events
            if parse_date(e["reviewed"]["date"]) > datetime.date.today()
        ]
        self.assertEqual(problems, [])


if __name__ == "__main__":
    unittest.main()
