"""The small lookups that pages import must match the reviewed records they are built from."""
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'scripts/regional-data'
BUILDERS = (
    'code-meanings/display_names.py',
    'institution-identity/build_state_list_numbers.py',
    'waves/hospital-quality-reference/page_words.py',
)


class PageLookups(unittest.TestCase):
    def test_each_lookup_is_current(self):
        for builder in BUILDERS:
            with self.subTest(builder):
                done = subprocess.run([sys.executable, '-B', str(ROOT / builder), '--check'], capture_output=True, text=True)
                self.assertEqual(done.returncode, 0, done.stderr)


if __name__ == '__main__':
    unittest.main()
