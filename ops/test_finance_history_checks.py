import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IRS = ROOT / 'scripts/regional-data/irs-990'
CREDIT = ROOT / 'scripts/regional-data/waves/hospital-credit-filings'


def run(script, *args):
    return subprocess.run([sys.executable, '-B', str(script), *args], capture_output=True, text=True, cwd=script.parent)


class GeneratedFilesAreCurrent(unittest.TestCase):
    def test_line_changes_up_to_date(self):
        result = run(IRS / 'line_changes.py', '--check')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_filer_scope_tags_up_to_date(self):
        result = run(IRS / 'mark_filer_scope.py', '--check')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_issuer_names_up_to_date_and_one_name_each(self):
        result = run(CREDIT / 'issuer_names.py', '--check')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        names = set()
        for name in ('records.jsonl', 'records-irs-hospital-tax-exempt-bonds-parent-filers.jsonl'):
            for line in (CREDIT / name).read_text(encoding='utf-8').splitlines():
                fields = json.loads(line)['fields']
                names.add(fields['issuer_name'])
        table = json.loads((CREDIT / 'issuer-names.json').read_text(encoding='utf-8'))
        self.assertEqual(names, {row['issuer_name'] for row in table})
        self.assertEqual(len(names), 22)

    def test_every_filer_line_change_has_a_reason(self):
        data = json.loads((IRS / 'line-changes.json').read_text(encoding='utf-8'))
        for row in data['restated_opening'] + data['jumps']:
            self.assertTrue(row['explanation'])


if __name__ == '__main__':
    unittest.main()
