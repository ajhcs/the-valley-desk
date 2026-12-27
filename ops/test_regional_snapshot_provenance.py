"""Check the releases and locators against the files that contributed CMS records."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import commons_provenance as provenance
import commons_wave_data as waves
import regional_commons as commons


class HospitalProvenance(unittest.TestCase):
    def test_each_release_lists_its_actual_files_and_measure_locators(self):
        mappings = commons.mappings()
        for slug, track, names in [
            ('overall-stars', 'hospital-quality', ['records.jsonl']),
            ('patient-experience', 'hospital-quality', ['records.jsonl']),
            ('readmissions', 'hospital-quality', ['records-cms-hospital-readmissions-2026-11.jsonl']),
            ('hai', 'health-measures', ['records.jsonl', 'records-cms-hospital-hai-2026-11.jsonl']),
        ]:
            with self.subTest(slug=slug):
                identifier = f'regional:cms-hospital-{slug}-2026-11'
                mapping = mappings[identifier]
                folder = f'scripts/regional-data/waves/{track}/'
                paths = [folder + name for name in names]
                endpoint = paths[0] if len(paths) == 1 else folder
                values = commons.map_rows(identifier, mapping, {}, {}, self.fail)
                self.assertEqual(len(values[1]), mapping['expected_rows'])
                self.assertEqual({row['geo'][4] for row in values[1]}, set(mapping['expected_counties']))
                described = provenance.describe(identifier, mapping, {}, {'revision': 'test', 'source_url': 'https://data.cms.gov/'},
                                                *values, '2026-12-28')
                listed = described['release']['source_files']
                self.assertEqual((listed[0]['url'], listed[0]['platform']), (endpoint, 'snapshot'))
                pinned = [(item.get('path') or item['url'], item['sha256']) for item in listed if 'sha256' in item]
                self.assertEqual(pinned, [(p, hashlib.sha256((provenance.ROOT / p).read_bytes()).hexdigest()) for p in paths])
                self.assertEqual({m['locator']['source'] for m in described['measures']}, {endpoint})
                self.assertEqual(len(listed), len(names) + int(len(names) > 1))

    def test_file_names_alone_do_not_prove_membership(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / 'hospital-quality'
            folder.mkdir()
            main, extra = folder / 'records.jsonl', folder / 'records-second.jsonl'
            sources = [dict(source_id=s, publisher='CMS', title='Example', url='https://data.cms.gov/',
                            reuse_evidence_url='https://data.cms.gov/') for s in ('first', 'second')]
            (folder / 'sources.json').write_text(json.dumps(sources))
            main.write_text('{"source_id":"second"}' + '\n')
            extra.write_text('{"source_id":"first"}' + '\n' + '{"source_id":"second"}' + '\n')
            self.assertEqual(waves.snapshot_files(folder, 'first'), [extra])
            self.assertEqual(waves.snapshot_files(folder, 'second'), [main, extra])
            extra.write_text('{"source_id":"first"}' + '\n')
            self.assertEqual(waves.snapshot_files(folder, 'second'), [main])
            with self.assertRaisesRegex(ValueError, 'unapproved snapshot source'):
                waves.snapshot_files(folder, 'unknown')
            extra.write_text('')
            with self.assertRaisesRegex(ValueError, 'no records'):
                waves.snapshot_files(folder, 'first')
            extra.rename(folder / 'records-unapproved.jsonl')
            with self.assertRaisesRegex(ValueError, 'unapproved record partition'):
                waves.snapshot_files(folder, 'second')

    def test_missing_infection_partition_or_rows_stop_the_build_without_a_saved_baseline(self):
        identifier = 'regional:cms-hospital-hai-2026-11'
        mapping = commons.mappings()[identifier]
        # Six reports add 24 observations from Gloucester County. The shared
        # file is otherwise valid and loses less than 2% of the regional total.
        with patch.object(waves, 'wave_partitions', return_value=[]):
            with self.assertRaisesRegex(commons.CommonsError, 'expected counties are missing: 34015'):
                commons.build(identifier, mapping, {}, {}, {}, self.fail, '2026-12-28')
        measures, values, sites = commons.map_rows(identifier, mapping, {}, {}, self.fail)
        with patch.object(commons, 'map_rows', return_value=(measures, values[:-1], sites)):
            with self.assertRaisesRegex(commons.CommonsError, 'expected at least 1272 rows, mapped 1271'):
                commons.build(identifier, mapping, {}, {}, {}, self.fail, '2026-12-28')

    def test_count_notes_only_describe_the_reviewed_transition(self):
        register = provenance.releases_register()
        for name, prior, current in [('hai', 1248, 1272), ('overall-stars', 67, 69),
                                     ('patient-experience', 5564, 5671), ('readmissions', 312, 318)]:
            identifier = f'regional:cms-hospital-{name}-2026-11'
            self.assertIn('Mullica Hill', commons.row_change_note(identifier, prior, current, True, register))
            with self.assertRaises(commons.CommonsError):
                commons.row_change_note(identifier, current, current + 1, True, register)
