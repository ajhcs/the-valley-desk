"""Tests for validate.py: one valid synthetic unit, then one mutation per check.
Run: python3 -I -m unittest test_validate  (from this folder)"""
import copy, gzip, hashlib, json, os, shutil, tempfile, unittest
import validate as V

HTML = (b'<html><head><style>.x{}</style></head><body><h1>Keystone HMO Proactive</h1>'
        b'<p>Participating hospitals as of January 1, 2026:</p><ul><li>Jefferson Lansdale Hospital</li></ul>'
        b'<p>Kennedy University Hospital &amp; EIN 22-1773439</p></body></html>')
RATE = {'reporting_entity_name': 'Example Issuer', 'last_updated_on': '2026-10-31', 'provider_references': [
    {'provider_group_id': 7, 'network_name': ['Example PPO'],
     'provider_groups': [{'npi': [1386746592], 'tin': {'type': 'ein', 'value': '22-1773439'}}]}],
    'in_network': [{'negotiated_rates': [{'negotiated_prices': [{'negotiated_rate': 12345.67}]}]}]}
CSV = b'PLAN_NAME,SPONS_DFE_EIN,PLAN_NUM,PLAN_YEAR_BEGIN,FUNDING\nEXAMPLE HEALTH PLAN,221773439,501,2024-01-01,Insurance\n'


def sha(b): return hashlib.sha256(b).hexdigest()


class UnitBuilder:
    def __init__(self):
        self.dir = tempfile.mkdtemp(dir=os.environ.get('TMPDIR'))
        os.makedirs(os.path.join(self.dir, 'private'), mode=0o700); os.chmod(os.path.join(self.dir, 'private'), 0o700)
        open(os.path.join(self.dir, 'PROTOCOL.md'), 'w').write('# Protocol\n')
        self.arts, self.obs, self.searches, self.res = [], [], [], []
        self.searches.append({'schema': 'collect/1', 'id': 's-1', 'source_kind': 'S5', 'query': 'insurer network page',
                              'universe': 'one page', 'run_at': '2026-12-11T00:00:00Z', 'outcome': 'found',
                              'results_seen': 1, 'artifacts': [], 'complete': False})

    def art(self, b, ct, via='s-1', **kw):
        h = sha(b); p = f'private/{h[:8]}'
        open(os.path.join(self.dir, p), 'wb').write(b)
        self.arts.append({'schema': 'collect/1', 'artifact': h, 'url': f'https://example.org/{h[:6]}', 'final_url': None,
                          'retrieved_at': '2026-12-11T00:00:00Z', 'http_status': 200, 'content_type': ct,
                          'bytes': len(b), 'path': p, 'via': via, **kw})
        if via == 's-1': self.searches[0]['artifacts'].append(h)
        return h

    def ob(self, art, loc, ex, pred, args, sk, **kw):
        o = {'schema': 'collect/1', 'artifact': art, 'locator': loc, 'excerpt': ex, 'predicate': pred, 'args': args,
             'period': None, 'source_kind': sk, 'agent': 'a1', 'method': 'manual', **kw}
        o['id'] = V.obs_id(o); self.obs.append(o); return o

    def write(self):
        for name, rows in (('artifacts', self.arts), ('observations', self.obs), ('searches', self.searches),
                           ('resolutions', self.res)):
            with open(os.path.join(self.dir, f'{name}.jsonl'), 'w') as f:
                for r in rows: f.write(json.dumps(r) + '\n')
        return self.dir


def good():
    u = UnitBuilder()
    h = u.art(HTML, 'text/html')
    o1 = u.ob(h, {'kind': 'text', 'occurrence': 1},
              'Keystone HMO Proactive Participating hospitals as of January 1, 2026: Jefferson Lansdale Hospital',
              'network_includes_facility',
              {'insurer': 'Keystone', 'network': 'Keystone HMO Proactive', 'facility': 'Jefferson Lansdale Hospital'},
              'S5', normalized={'period.as_of': '2026-01-01'})
    o1['period'] = {'as_of': 'January 1, 2026'}; o1['id'] = V.obs_id(o1)
    o2 = u.ob(h, {'kind': 'text'}, 'Kennedy University Hospital & EIN 22-1773439', 'identifier',
              {'entity_text': 'Kennedy University Hospital', 'id_type': 'EIN', 'id_value': '22-1773439'}, 'S9',
              )
    g = u.art(gzip.compress(json.dumps(RATE).encode()), 'application/gzip')
    grp = RATE['provider_references'][0]
    u.ob(g, {'kind': 'json_pointer', 'pointer': '/provider_references/0'}, V.canon(grp), 'group_lists_pair',
         {'file': None, 'group_id': '7', 'ein': '22-1773439', 'npi': '1386746592'} | {'file': '7'}, 'S4',
         normalized={'args.ein': '221773439', 'args.npi': '1386746592'})
    c = u.art(CSV, 'text/csv')
    import csv as _c, io as _i
    row = next(_c.DictReader(_i.StringIO(CSV.decode())))
    u.ob(c, {'kind': 'csv_row', 'row': 1}, V.canon(row), 'plan_funding',
         {'sponsor': '221773439', 'plan_number': '501', 'year': '2024-01-01', 'funding_text': 'Insurance'}, 'S8',
         normalized={'args.year': '2024-01-01'})
    u.ob(c, {'kind': 'csv_cell', 'row': 1, 'column': 'PLAN_NAME'}, 'EXAMPLE HEALTH PLAN', 'identifier',
         {'entity_text': 'EXAMPLE HEALTH PLAN', 'id_type': 'PLAN', 'id_value': 'PLAN'}, 'S8')
    u.res.append({'schema': 'collect/1', 'id': 'r-1', 'literal': {'type': 'organization', 'value': 'Kennedy University Hospital'},
                  'entity': 'ein:221773439', 'rule': 'key_in_excerpt', 'evidence': [o2['id']], 'coder': 'a1'})
    u.res.append({'schema': 'collect/1', 'id': 'r-2', 'literal': {'type': 'organization', 'value': 'Kennedy University Hospital'},
                  'entity': 'ein:221773439', 'rule': 'key_via_registry', 'evidence': [o2['id']], 'coder': 'a1'})
    d = u.art(b'Local Value hospitals: Cherry Hill Stratford', 'text/plain', via=None, derived_from=h, tool='pdftotext 24.02')
    return u


class T(unittest.TestCase):
    def run_unit(self, u):
        d = u.write()
        try: return V.validate(d)
        finally: shutil.rmtree(d)

    def assertErr(self, u, needle):
        E, W, _ = self.run_unit(u)
        self.assertTrue(any(needle in e for e in E), f'expected {needle!r} in {E}')

    def test_good_unit_passes(self):
        E, W, counts = self.run_unit(good())
        self.assertEqual(E, [], E)

    def test_v2_tampered_bytes(self):
        u = good(); d = u.write()
        try:
            open(os.path.join(d, u.arts[0]['path']), 'ab').write(b' ')
            E, _, _ = V.validate(d)
            self.assertTrue(any('do not hash' in e for e in E))
        finally: shutil.rmtree(d)

    def test_v3_text_not_found(self):
        u = good(); o = u.obs[0]; o['excerpt'] = 'Keystone HMO Proactive includes Jefferson Abington Hospital'
        o['args']['facility'] = 'Jefferson Abington Hospital'; o['id'] = V.obs_id(o)
        self.assertErr(u, 'not found in artifact text')

    def test_v3_pointer_mismatch(self):
        u = good(); o = u.obs[2]; o['locator'] = {'kind': 'json_pointer', 'pointer': '/provider_references/0/network_name'}
        o['id'] = V.obs_id(o); self.assertErr(u, 'differs from the JSON value')

    def test_v4_interpreted_argument(self):
        u = good(); o = u.obs[0]; o['args']['network'] = 'Keystone Health Plan East HMO'; o['id'] = V.obs_id(o)
        self.assertErr(u, 'not literally in the excerpt')

    def test_v5_bad_normalization(self):
        u = good(); o = u.obs[0]; o['normalized'] = {'period.as_of': '2026-02-01'}
        self.assertErr(u, 'does not recompute')

    def test_v5_npi_luhn(self):
        self.assertTrue(V.npi_ok('1386746592'))
        self.assertFalse(V.npi_ok('1386746593'))

    def test_v6_id_recompute(self):
        u = good(); u.obs[1]['id'] = '0' * 20; self.assertErr(u, 'id does not recompute')

    def test_v6_unreached_artifact(self):
        u = good(); u.arts[0]['via'] = 'nowhere'; self.assertErr(u, 'not reached')

    def test_v7_complete_without_witness(self):
        u = good(); u.searches[0]['complete'] = True; self.assertErr(u, 'needs a witness')

    def test_v8_amount_in_excerpt(self):
        u = good(); g = u.obs[2]['artifact']
        u.ob(g, {'kind': 'json_pointer', 'pointer': '/in_network/0'}, V.canon(RATE['in_network'][0]), 'file_header',
             {'file': 'negotiated_rate', 'reporting_entity': 'negotiated_rate'}, 'S4')
        self.assertErr(u, 'negotiated amount')

    def test_v9_key_not_in_excerpt(self):
        u = good(); u.res[0]['entity'] = 'ein:231352152'; self.assertErr(u, 'holds both the literal and the key')

    def test_v9_bad_entity(self):
        u = good(); u.res[0]['entity'] = 'npi:1386746593'; self.assertErr(u, 'malformed entity')

    def test_key_redaction(self):
        u = good(); u.arts[0]['url'] = 'https://example.org/toc/1?key=abc'; self.assertErr(u, 'unredacted key')

    def test_private_permissions(self):
        u = good(); d = u.write()
        try:
            os.chmod(os.path.join(d, 'private'), 0o755)
            E, _, _ = V.validate(d); self.assertTrue(any('chmod 700' in e for e in E))
        finally: shutil.rmtree(d)

    def test_double_coding_required(self):
        u = good(); o2 = u.obs[1]['id']
        u.res.append({'schema': 'collect/1', 'id': 'r-3', 'literal': {'type': 'network', 'value': 'Keystone HMO Proactive'},
                      'entity': 'network:keystone:Keystone HMO Proactive', 'rule': 'judgment', 'evidence': [o2], 'coder': 'a1'})
        E, W, _ = self.run_unit(u)
        self.assertEqual(E, []); self.assertTrue(any('double-coded' in w for w in W))

    def test_dates(self):
        self.assertEqual(V.norm_date('January 1, 2026'), '2026-01-01')
        self.assertEqual(V.norm_date('10/31/2026'), '2026-10-31')
        self.assertEqual(V.norm_date('2026'), '2026')
        with self.assertRaises(ValueError): V.norm_date('soon')


if __name__ == '__main__':
    unittest.main()
