"""Form 2567 survey projection and public edition checks."""
from collections import Counter
import json
import importlib.util
import tempfile
import unittest
from pathlib import Path

WAVE = Path(__file__).resolve().parents[1] / "scripts/regional-data/waves/hospital-oversight"
spec = importlib.util.spec_from_file_location("project_outcomes", WAVE / "project_outcomes.py")
outcomes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(outcomes)
classify, tag_fields = outcomes.classify, outcomes.tag_fields


def tag(code, kind, text='', desc=''):
    return {'tag': code, 'tagtype': kind, 'text': text, 'desc': desc}


class SurveyOutcomes(unittest.TestCase):
    def test_public_source_rows_and_distinct_rules_by_visit(self):
        def key(record):
            fields = record["fields"]
            return fields["survey_event_id"], "facility:" + fields["ccn"], record["period_start"]

        def records(filename, source):
            data = [r for r in map(json.loads, (WAVE / filename).read_text().splitlines())
                    if r["source_id"] == source]
            self.assertEqual(len(data), 735)
            indexed = {key(r): r["fields"] for r in data}
            self.assertEqual(len(indexed), len(data))
            return indexed

        surveys = records("records.jsonl", "cms-hospital-2567-surveys")
        results = records("records-cms-hospital-2567-outcomes.jsonl", "cms-hospital-2567-outcomes")
        path = WAVE.parents[3] / "graphics/hospital-inspections/edition.json"
        visits = json.loads(path.read_text())["tables"]["visits"]
        self.assertEqual(visits["columns"][:3], ["id", "h", "d"])
        self.assertEqual(len(visits["rows"]), len(surveys))
        self.assertEqual({tuple(v[:3]) for v in visits["rows"]}, set(surveys))
        repeated = []
        original_differences = []
        for row in visits["rows"]:
            k = tuple(row[:3])
            shown = dict(zip(visits["columns"], row))
            levels, counts = set(), Counter()
            for tag in surveys[k]["published_tags"]:
                if tag["code"].endswith("0000") or tag["type"] not in ("Standard", "Condition", "Element"):
                    continue
                levels.add(tag["code"] + "|" + tag["type"][0])
                counts[tag["type"]] += tag["source_rows"]
            self.assertEqual(set(filter(None, (shown["c"] or "").split(";"))), levels, k)
            for level in ("Standard", "Condition", "Element"):
                self.assertEqual(results[k][level.lower() + "_tags_cited"], counts[level], k)
            if sum(counts.values()) > len(levels):
                repeated.append(sum(counts.values()) - len(levels))
            if shown["o"] != results[k]["outcome"]:
                self.assertFalse(levels)
                original_differences.append((shown["o"], results[k]["outcome"]))
        self.assertEqual((len(repeated), sum(repeated)), (6, 44))
        self.assertEqual(original_differences, [("deficiencies cited", "not stated")] * 6)

    def test_changed_input_fails_before_projection(self):
        with tempfile.TemporaryDirectory() as td:
            for name in ("pos.csv", "qcor.xlsx"):
                path = Path(td) / name
                path.write_bytes(b"replacement")
                with self.assertRaisesRegex(ValueError, "reviewed release"):
                    outcomes.check_input(path)

    def test_opening_only(self):
        k = tag('K0000', 'Standard', 'No deficiencies.')
        for tags in ([k], [k, tag('E0000', 'Memo', 'A finding.')], [tag('X0000', 'Memo', 'Comment.')]):
            result, basis = classify(tags)
            self.assertEqual(result, 'not stated')
            self.assertIn('A0000', basis)
            self.assertEqual(tag_fields(tags), {
                'standard_tags_cited': 0, 'condition_tags_cited': 0, 'element_tags_cited': 0,
                'opening_comment_posted': True, 'findings_text_published_by_cms': False,
            })

    def test_mixed_visit_and_repeated_source_rows(self):
        k = tag('K0000', 'Standard', 'Comment.')
        s = tag('K0345', 'Standard', '  ')
        tags = [k, k, s, s, tag('X0089', 'N/A', 'Other text.')]
        self.assertEqual(classify(tags)[0], 'deficiencies cited')
        self.assertEqual(tag_fields(tags)['standard_tags_cited'], 2)
        self.assertFalse(tag_fields(tags)['findings_text_published_by_cms'])
        tags.extend([tag('A0115', 'Condition', 'Finding.'), tag('X0089', 'Element')])
        self.assertEqual(tag_fields(tags), {
            'standard_tags_cited': 2, 'condition_tags_cited': 1, 'element_tags_cited': 1,
            'opening_comment_posted': True, 'findings_text_published_by_cms': True,
        })

    def test_description_also_excludes_disclaimed_citations(self):
        tags = [tag('K9999', 'Standard', 'Comment.', 'Initial Comments - Not A Deficiency Citation')]
        self.assertEqual(classify(tags)[0], 'not stated')
        self.assertEqual(tag_fields(tags)['standard_tags_cited'], 0)
        self.assertTrue(tag_fields(tags)['opening_comment_posted'])

    def test_preserve_a0000_fallback_and_citation_precedence(self):
        negative = tag('A0000', 'Memo', 'No deficiencies were cited.')
        positive = tag('A0000', 'Memo', 'Deficiencies were cited.')
        self.assertEqual(classify([negative])[0], 'no deficiencies')
        self.assertEqual(classify([positive])[0], 'deficiencies cited')
        self.assertEqual(classify([negative, tag('K0345', 'Standard')])[0], 'deficiencies cited')
        self.assertFalse(tag_fields([tag('A0000', 'Memo', ' ')])['opening_comment_posted'])
        self.assertFalse(tag_fields([positive])['findings_text_published_by_cms'])


if __name__ == '__main__':
    unittest.main()
