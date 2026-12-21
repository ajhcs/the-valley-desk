import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import code_price_links as loader


class CodePriceLinkGenerations(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.connection = sqlite3.connect(':memory:')
        self.addCleanup(self.connection.close)
        self.connection.row_factory = sqlite3.Row
        self.connection.execute('PRAGMA foreign_keys=ON')
        self.connection.executescript((loader.ROOT / 'migrations-data/0015_code_price_links.sql').read_text())
        self.connection.executescript((loader.ROOT / 'migrations-data/0016_seal_code_price_links.sql').read_text())
        self.file = {'id':'a'*16, 'sha256':'b'*64, 'source_id':'source', 'record_id':'record'}

    def apply(self, sql):
        try:
            self.connection.executescript('BEGIN;\n' + sql + '\nCOMMIT;')
        except sqlite3.Error:
            self.connection.rollback()
            raise

    def active(self):
        return [row['generation'] for row in self.connection.execute('SELECT generation FROM code_price_link_release')]

    def build(self, generation, expected):
        postings = [{'key':'CPT:99213', 'postings':[[self.file['id'],'99213']]}]
        output = self.directory / str(generation)
        with patch.object(loader, 'inputs', return_value=(postings,[self.file],1)):
            return output, loader.stage(self.directory,output,generation,expected,'2026-12-21')

    def read(self, load, name):
        query = (load / 'readback' / f'{name}.sql').read_text()
        return [dict(row) for row in self.connection.execute(query)]

    def load(self, plan):
        self.apply((plan / 'prepare.sql').read_text())
        for sql in sorted((plan / 'staging').glob('*.sql')):
            self.assertLess(sql.stat().st_size,90_000)
            self.apply(sql.read_text())
        self.apply((plan / 'seal.sql').read_text())
        loader.verify(plan,lambda name:self.read(plan,name),local=True)

    def test_missing_batches_and_tampered_readback_cannot_publish(self):
        plan, _ = self.build(1,0)
        self.apply((plan / 'prepare.sql').read_text())
        with self.assertRaises(sqlite3.IntegrityError):
            self.apply((plan / 'seal.sql').read_text())
        self.assertEqual(self.active(),[])
        self.load(plan)
        with self.assertRaises(sqlite3.IntegrityError):
            self.connection.execute("UPDATE code_price_postings SET postings='[]' WHERE generation=1")

        def changed(name):
            results = self.read(plan,name)
            if name.startswith('code_price_postings'):
                results[0]['postings'] = '[]'
            return results

        with self.assertRaises(ValueError):
            loader.verify(plan,changed)
        self.assertFalse((plan / 'activate.sql').exists())
        self.assertEqual(self.active(),[])

    def test_future_generation_leaves_previous_release_rollbackable(self):
        first, _ = self.build(1,0)
        self.load(first)
        self.apply((first / 'activate.local.sql').read_text())
        self.assertEqual(self.active(),[1])
        stale, _ = self.build(2,0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.apply((stale / 'prepare.sql').read_text())
        second, _ = self.build(3,1)
        self.load(second)
        self.assertEqual(self.active(),[1])
        self.apply((second / 'activate.local.sql').read_text())
        self.assertEqual(self.active(),[3])
        self.apply((second / 'rollback.sql').read_text())
        self.assertEqual(self.active(),[1])
        self.assertEqual(self.connection.execute('SELECT count(*) FROM code_price_postings').fetchone()[0],2)

    def test_d1_response_reads_exactly_one_successful_result(self):
        path = self.directory / 'read.json'
        row = {'key':'CPT:99213','postings':'[]'}
        path.write_text('read complete\n' + json.dumps([{'success':True,'results':[row]}]))
        self.assertEqual(loader.response_rows(path),[row])
        path.write_text(json.dumps([{'success':False,'results':[row]}]))
        with self.assertRaises(ValueError):
            loader.response_rows(path)


if __name__ == '__main__':
    unittest.main()
