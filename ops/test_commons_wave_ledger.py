import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import commons_wave_run as run
import source_ledger
import verified_inputs as inputs


class LedgerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = Path(tmp.name).resolve()
        self.today = '2026-12-17'

    def test_no_work_no_remote_access(self):
        db = Mock()
        (self.state / 'ingest').mkdir()
        with patch.object(inputs, 'price_proof') as lookup:
            self.assertEqual(inputs.cleanup(self.state, self.today, db), {})
            lookup.assert_not_called()
        db.rows.assert_not_called()

    def test_ledger_replaces_snapshot_and_preserves_failures(self):
        out = self.state / 'run/waves'
        (out.parent / 'commons').mkdir(parents=True)
        (out.parent / 'commons/commons-receipt.json').write_text('{"a":{"status":"current"}}')
        check = run.check
        def local(*args, **options):
            return check(*args, **options, fetch=Mock(side_effect=ValueError('HTTP failure')))
        with patch.object(run, 'check', local):
            for _ in range(2):
                receipt = {}
                run.nightly(self.state, out, self.today, {'waves_enabled': True}, receipt, None)
                self.assertLessEqual(receipt['regional_commons_waves']['probe_count'], 24)
        path = self.state / 'source-ledger.json'
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        ledger = json.loads(path.read_text())
        self.assertEqual(ledger['datasets']['a']['check_days'], 1)
        pending = ledger['sources'][receipt['regional_commons_waves']['backoff'][0]]
        self.assertIsNone(pending['checked_on'])
        self.assertEqual(pending['failure']['reason'], 'HTTP failure')
        self.assertEqual(pending['next_due'], '2026-12-18')
        opais = next(row for row in ledger['files'] if row['group'] == '340B')
        self.assertIn('hrsa-340b-outside-hospitals', opais['sources'])
        self.assertIn('340b-contract-pharmacy', opais['covers'])

    def test_get_requires_expected_publisher_and_stable_body(self):
        for url, marker in [('https://ctsedwweb.ee.doe.gov/ctsdataanalysis/DataDownload', b'FEMP EISA 432'),
                            ('https://www.eia.gov/electricity/data/eia923/', b'EIA-923')]:
            read = Mock(side_effect=[marker, marker + b'<input name="__RequestVerificationToken" value="123">',
                                     b'access denied'])
            self.assertEqual(run.probe_source(url, {url}, read), run.probe_source(url, {url}, read))
            self.assertTrue(read.call_args.kwargs['metadata'])
            with self.assertRaises(ValueError):
                run.probe_source(url, {url}, read)

    def test_hash_mismatch_and_symlinks_preserved(self):
        raw = self.state / 'a.raw'
        raw.write_bytes(b'local')
        link = self.state / 'b.raw'
        link.symlink_to(raw)
        sha = hashlib.sha256(b'local').hexdigest()
        for path, digest in [(raw, 'a' * 64), (link, sha)]:
            with self.assertRaises(ValueError):
                inputs.retire(self.state, path, digest, {}, self.today)
            self.assertTrue(path.exists())
        with self.assertRaises(ValueError):
            source_ledger.retire_staging(self.state, [link], {})
        inputs.retire(self.state, raw, sha, {'revision': 'good'}, self.today)
        self.assertFalse(raw.exists())
        self.assertEqual(json.loads((self.state / 'a.raw.ingested.json').read_text())['sha256'], sha)

    def test_price_readback_and_native_archive(self):
        sha, key = 'f' * 64, 'a' * 16
        body = {'file': dict(id=key, full_price_status='indexed', sha256=sha),
                'summary': dict(sha256=sha, row_count=1), 'rows': [{}]}
        fetch = Mock(return_value=json.dumps(body).encode())
        with self.assertRaises(ValueError):
            inputs.price_proof(key, sha, 2, fetch)
        proof = inputs.price_proof(key, sha, 1, fetch)
        root = self.state / 'ingest'
        folder = root / 'private/hospital-prices/v1/files' / sha
        (folder / 'rows').mkdir(parents=True)
        receipt = root / 'private/receipts' / (sha + '.json')
        receipt.parent.mkdir()
        meta = dict(sha256=sha, rows_sha256='a'*64, row_count=1, shard_count=1, index_buckets=[], code_page_count=0)
        receipt.write_text(json.dumps({'summary': meta}))
        (folder / 'meta.json.gz').write_bytes(gzip.compress(json.dumps(meta).encode()))
        (folder / 'uncoded.json.gz').write_bytes(b'uncoded')
        with self.assertRaises(ValueError):
            inputs.retire_native(root, folder, sha, proof, self.today)
        self.assertTrue((folder / 'uncoded.json.gz').exists())
        (folder / 'rows/000000.json.gz').write_bytes(b'rows')
        inputs.retire_native(root, folder, sha, proof, self.today)
        self.assertFalse(folder.exists())
        self.assertTrue(receipt.exists())
        self.assertEqual(len(json.loads(receipt.with_suffix('.ingested.json').read_text())['sha256']), 3)

    def test_opais_requires_every_live_group(self):
        db = Mock()
        folder = inputs.data.WAVES / 'drug-pricing-340b'
        sources = inputs.data.source_catalog(folder)
        groups = inputs.data.wave_records(folder, sources)
        db.rows.return_value = [dict(source_id=k, revision=inputs.data.revision(sources[k], sorted(v, key=lambda r:r['id'])),
                                     row_count=len(v), actual=len(v)) for k, v in groups.items()]
        self.assertEqual(set(inputs.opais_proof(folder, db)), set(sources))
        db.rows.return_value[-1]['actual'] -= 1
        with self.assertRaises(ValueError):
            inputs.opais_proof(folder, db)
