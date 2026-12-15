import tempfile
import unittest
from pathlib import Path

import pack_release
import verify_mirror


class MirrorTests(unittest.TestCase):
    def test_only_verified_packs_are_listed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            catalog = root / pack_release.PREFIX / 'catalog.json'
            catalog.parent.mkdir(parents=True)
            catalog.write_bytes(b'{"projection":"hospital-price-fields-v1","files":[]}')
            packed = root / 'packed'
            pin, receipt = pack_release.build(root, packed)
            digest = pack_release.sha(catalog.read_bytes())
            result = verify_mirror.verify(packed, pin, digest)
            self.assertEqual(result['objects'], 1)
            self.assertEqual({row['name'] for row in result['assets']}, set(receipt['assets']))
            with self.assertRaisesRegex(ValueError, 'catalog'):
                verify_mirror.verify(packed, pin, 'f' * 64)
            pack = next(packed.glob('*.pack'))
            original = pack.read_bytes()
            for invalid in [original + b'extra', original[:-1], bytes(len(original))]:
                pack.write_bytes(invalid)
                with self.assertRaises(ValueError):
                    verify_mirror.verify(packed, pin, digest)
            pack.write_bytes(original)
            next(packed.glob('*.bin')).write_bytes(b'bad')
            with self.assertRaisesRegex(ValueError, 'Index'):
                verify_mirror.verify(packed, pin, digest)
