"""Tests for validate.py (collect/2). One valid synthetic unit, then one test per check and one per
reviewer probe (P1-P13 in REVIEW.md). Run from this folder:
  TMPDIR=<scratch> python3 -B -m unittest test_validate
"""
import gzip, hashlib, io, json, os, shutil, tempfile, unittest, zipfile
import validate as V

HTML = ('<html><body><h1>Keystone HMO Proactive</h1><p>Participating hospitals as of January 1, 2026:</p>'
        '<ul><li><b>J</b>efferson Lansdale Hospital</li></ul>'
        '<p>Kennedy University Hospital, EIN 22-1773439, phone 856-221-7734</p>'
        '<p>This is a complete list of participating hospitals.</p>'
        '<p><a href="https://example.org/toc/1?key=abc123">Transparency in coverage</a></p></body></html>').encode()
RATE = {'reporting_entity_name': 'Example Issuer', 'last_updated_on': '2026-10-31', 'provider_references': [
    {'provider_group_id': 7, 'network_name': ['Example "Plus" PPO'],
     'provider_groups': [{'npi': [1386746592], 'tin': {'type': 'ein', 'value': '22-1773439'}}]}],
    'in_network': [{'billing_code': '470', 'negotiated_rates': [{'negotiated_prices': [{'negotiated_rate': 12345.6}]}]}]}
HOSP_CSV = ('description,code|1,payer_name,plan_name,standard_charge|negotiated_dollar\n'
            'Hip,470,Example Insurer,Example PPO,30000\n').encode()
F5500 = 'SPONS_DFE_EIN,PLAN_NUM,PLAN_YEAR_BEGIN,FUNDING,SPONSOR_NAME\n221773439,501,2024-01-01,4,Café Corp\n'


def sha(b): return hashlib.sha256(b).hexdigest()


class U:
    def __init__(self):
        self.dir = tempfile.mkdtemp(dir=os.environ.get('TMPDIR'))
        os.makedirs(os.path.join(self.dir, 'private')); os.chmod(os.path.join(self.dir, 'private'), 0o700)
        open(os.path.join(self.dir, 'PROTOCOL.md'), 'w').write('# Protocol\n')
        self.arts, self.obs, self.res = [], [], []
        self.searches = [{'schema': 'collect/2', 'id': 's-1', 'source_kind': 'S5', 'query': 'network list Keystone HMO Proactive',
                          'universe': 'one page', 'run_at': '2026-12-11T00:00:00Z', 'outcome': 'found',
                          'results_seen': 1, 'artifacts': [], 'complete': False}]

    def art(self, b, ct, url, via='s-1', **kw):
        h = sha(b); p = f'private/{h[:10]}'
        fp = os.path.join(self.dir, p); open(fp, 'wb').write(b); os.chmod(fp, 0o600)
        self.arts.append({'schema': 'collect/2', 'artifact': h, 'url': url, 'final_url': url,
                          'retrieved_at': '2026-12-11T00:00:00Z', 'http_status': 200, 'content_type': ct,
                          'bytes': len(b), 'path': p, 'via': via, **kw})
        if via == 's-1': self.searches[0]['artifacts'].append(h)
        return h

    def ob(self, art, loc, ex, pred, args, sk, polarity='affirms', **kw):
        o = {'schema': 'collect/2', 'artifact': art, 'locator': loc, 'excerpt': ex, 'predicate': pred,
             'polarity': polarity, 'args': args, 'typed': {}, 'qualifiers': [], 'period': None, 'context': [],
             'source_kind': sk, 'agent': 'a1', 'method': 'manual'}
        o.update(kw); self.fix(o); self.obs.append(o); return o

    @staticmethod
    def fix(o):
        o['id'], o['claim'] = V.obs_ids(o)

    def write(self):
        for name, rows in (('artifacts', self.arts), ('observations', self.obs), ('searches', self.searches),
                           ('resolutions', self.res)):
            with open(os.path.join(self.dir, f'{name}.jsonl'), 'w') as f:
                for r in rows: f.write(json.dumps(r) + '\n')
        return self.dir


def text_obs(u, h, ex, pred, args, **kw):
    t = V.Store(u.dir, {a['artifact']: a for a in u.arts}).text(h)
    return u.ob(h, {'kind': 'text', 'start': t.index(ex)}, ex, pred, args, 'S5', **kw)


def good():
    u = U()
    h = u.art(HTML, 'text/html', 'https://insurer.example/networks')
    text_obs(u, h, 'Keystone HMO Proactive Participating hospitals as of January 1, 2026: Jefferson Lansdale Hospital',
             'network_includes_facility',
             {'insurer': '@publisher', 'network': 'Keystone HMO Proactive', 'facility': 'Jefferson Lansdale Hospital'},
             period={'as_of': 'January 1, 2026'}, normalized={'period': {'as_of': '2026-01-01'}})
    o2 = text_obs(u, h, 'Kennedy University Hospital, EIN 22-1773439, phone 856-221-7734', 'identifier',
                  {'entity_text': 'Kennedy University Hospital', 'id_type': 'EIN', 'id_value': '22-1773439'},
                  typed={'id_kind': 'ein'})
    g = u.art(gzip.compress(json.dumps(RATE).encode()), 'application/gzip', 'https://issuer.example/rates.json.gz')
    grp = RATE['provider_references'][0]
    u.ob(g, {'kind': 'json_pointer', 'pointer': '/provider_references/0'}, V.canon(grp), 'group_lists_pair',
         {'file': '@artifact', 'group_id': '7', 'ein': '22-1773439', 'npi': '1386746592'}, 'S4',
         normalized={'args.ein': '221773439', 'args.npi': '1386746592'})
    u.ob(g, {'kind': 'json_pointer', 'pointer': '/provider_references/0/network_name/0'}, 'Example "Plus" PPO',
         'group_network', {'file': '@artifact', 'group_id': '7', 'network': 'Example "Plus" PPO'}, 'S4',
         context=[{'locator': {'kind': 'json_pointer', 'pointer': '/provider_references/0/provider_group_id'}, 'excerpt': '7'}])
    u.searches.append({'schema': 'collect/2', 'id': 's-2', 'source_kind': 'S4', 'query': 'parse rates', 'universe': 'one file',
                       'run_at': '2026-12-11T00:00:00Z', 'outcome': 'found', 'results_seen': 1, 'artifacts': [g],
                       'complete': True, 'witness': {'kind': 'full_parse', 'artifact': g, 'pointer': '/provider_references',
                                                    'count': 1, 'covers': {'predicate': 'group_lists_pair', 'key': 'ein'}}})
    c = u.art(HOSP_CSV, 'text/csv', 'https://hospital.example/prices.csv')
    u.ob(c, {'kind': 'csv_row', 'row': 1, 'columns': ['payer_name', 'plan_name']},
         V.canon({'payer_name': 'Example Insurer', 'plan_name': 'Example PPO'}), 'posts_rate_label',
         {'hospital_file': '@artifact', 'payer_text': 'Example Insurer', 'plan_text': 'Example PPO'}, 'S1')
    zb = io.BytesIO()
    with zipfile.ZipFile(zb, 'w') as z: z.writestr('f_5500_2024.csv', F5500.encode('cp1252'))
    zsha = u.art(zb.getvalue(), 'application/zip', 'https://dol.example/f_5500_2024.zip', encoding='cp1252')
    row = {'SPONS_DFE_EIN': '221773439', 'PLAN_NUM': '501', 'PLAN_YEAR_BEGIN': '2024-01-01', 'FUNDING': '4', 'SPONSOR_NAME': 'Café Corp'}
    u.ob(zsha, {'kind': 'csv_row', 'row': 1, 'member': 'f_5500_2024.csv'}, V.canon(row), 'plan_funding',
         {'sponsor_ein': '221773439', 'plan_number': '501', 'plan_year_begin': '2024-01-01', 'funding_code': '4'}, 'S8',
         typed={'funding': 'self_funded'}, normalized={'args.sponsor_ein': '221773439', 'args.plan_year_begin': '2024-01-01'})
    for rid, rule in (('r-1', 'key_in_excerpt'), ('r-2', 'key_via_registry')):
        r = {'schema': 'collect/2', 'id': rid, 'literal': {'type': 'organization', 'value': 'Kennedy University Hospital'},
             'entity': 'ein:221773439', 'rule': rule, 'evidence': [o2['id']], 'coder': 'a1'}
        r['claim'] = V.res_claim(r); u.res.append(r)
    u.art(b'Local Value hospitals: Cherry Hill Stratford', 'text/plain', 'derived', via=None, derived_from=h, tool='pdftotext 24.02')
    return u


class T(unittest.TestCase):
    def run_unit(self, u, corpus=None):
        d = u.write()
        try: return V.validate(d, corpus)
        finally: shutil.rmtree(d)

    def errs(self, u): return self.run_unit(u)[0]

    def assertErr(self, u, needle):
        E = self.errs(u); self.assertTrue(any(needle in e for e in E), f'expected {needle!r} in {E}')

    def test_good_unit_passes(self):
        E, W, _ = self.run_unit(good())
        self.assertEqual(E, [], E)
        self.assertTrue(any('second agent' in w for w in W))

    # --- core checks
    def test_tampered_bytes(self):
        u = good(); d = u.write()
        try:
            p = os.path.join(d, u.arts[0]['path']); open(p, 'ab').write(b' ')
            self.assertTrue(any('do not hash' in e for e in V.validate(d)[0]))
        finally: shutil.rmtree(d)

    def test_text_offset_must_match(self):
        u = good(); o = u.obs[0]; o['locator']['start'] += 1; U.fix(o); self.assertErr(u, 'start offset')

    def test_pointer_mismatch(self):
        u = good(); o = u.obs[2]; o['locator']['pointer'] = '/provider_references/0/network_name'; U.fix(o)
        self.assertErr(u, 'differs from the JSON value')

    def test_strict_pointer(self):
        u = good(); o = u.obs[2]; o['locator']['pointer'] = '/provider_references/00'; U.fix(o)
        self.assertErr(u, 'does not resolve')

    def test_ids_recompute(self):
        u = good(); u.obs[1]['claim'] = '0' * 20; self.assertErr(u, 'claim does not recompute')

    def test_claim_ignores_locator(self):
        a = good().obs[0]; b = dict(a, locator={'kind': 'text', 'start': 99}, excerpt='x')
        self.assertEqual(V.obs_ids(a)[1], V.obs_ids(b)[1]); self.assertNotEqual(V.obs_ids(a)[0], V.obs_ids(b)[0])

    def test_typed_enum(self):
        u = good(); o = u.obs[5]; o['typed'] = {'funding': 'probably_self_funded'}; U.fix(o); self.assertErr(u, 'must be one of')

    def test_typed_required(self):
        u = good(); o = u.obs[5]; o['typed'] = {}; U.fix(o); self.assertErr(u, 'typed field funding required')

    def test_artifact_role_misuse(self):
        u = good(); o = u.obs[0]; o['args']['network'] = '@publisher'; U.fix(o); self.assertErr(u, 'cannot be filled')

    def test_witness_recount(self):
        u = good(); u.searches[1]['witness']['count'] = 2; self.assertErr(u, 'does not recount')

    def test_witness_must_cover_negative_predicate(self):
        u = good(); u.searches[1]['witness']['covers'] = {'predicate': 'file_header'}; self.assertErr(u, 'negative rule')

    def test_private_permissions(self):
        u = good(); d = u.write()
        try:
            os.chmod(os.path.join(d, 'private'), 0o755); self.assertTrue(any('chmod 700' in e for e in V.validate(d)[0]))
        finally: shutil.rmtree(d)

    def test_dates(self):
        for s, want in (('January 1, 2026', '2026-01-01'), ('Jan. 1, 2026', '2026-01-01'), ('1 January 2026', '2026-01-01'),
                        ('1/1/26', '2026-01-01'), ('2026-01', '2026-01'), ('Sept. 30, 2026', '2026-09-30')):
            self.assertEqual(V.norm_date(s), want)
        with self.assertRaises(ValueError): V.norm_date('soon')

    def test_npi(self):
        self.assertTrue(V.npi_ok('1386746592')); self.assertFalse(V.npi_ok('1386746593'))

    def test_entity_segments(self):
        self.assertTrue(V.entity_ok('network:keystone:Keystone HMO Proactive'))
        self.assertFalse(V.entity_ok('network:keystone:Keystone: HMO'))
        self.assertTrue(V.entity_ok('network:keystone:Keystone%3A HMO'))

    # --- reviewer probes
    def test_P1_arguments_match_whole_words(self):
        u = good(); o = u.obs[0]; o['args']['network'] = 'Keystone HM'; U.fix(o)
        self.assertErr(u, 'argument network')

    def test_P2_inline_tags_do_not_split_words(self):
        self.assertIn('Jefferson Lansdale', V.norm(V.html_text(HTML.decode())))

    def test_P3_link_targets_are_kept(self):
        self.assertIn('Transparency in coverage <https://example.org/toc/1?key=REDACTED>', V.norm(V.html_text(HTML.decode())))

    def test_P4_provenance_cycles(self):
        u = good(); a = u.arts[-1]; a['derived_from'] = None; a['via'] = a['artifact']
        self.assertErr(u, 'provenance')

    def test_P5_key_in_excerpt_needs_one_key(self):
        u = good(); o = text_obs(u, u.arts[0]['artifact'], 'phone 856-221-7734', 'identifier',
                                 {'entity_text': 'phone', 'id_type': 'phone', 'id_value': '856-221-7734'}, typed={'id_kind': 'other'})
        r = {'schema': 'collect/2', 'id': 'r-9', 'literal': {'type': 'organization', 'value': 'phone'},
             'entity': 'ein:221773439', 'rule': 'key_in_excerpt', 'evidence': [o['id']], 'coder': 'a1'}
        r['claim'] = V.res_claim(r); u.res.append(r)
        self.assertErr(u, 'exactly one key')

    def test_P5_registry_needs_exact_name(self):
        u = good(); r = u.res[1]; r['literal']['value'] = 'Hospital'; r['claim'] = V.res_claim(r)
        self.assertErr(u, 'exactly this name')

    def test_P5_empty_literal(self):
        u = good(); r = u.res[0]; r['literal']['value'] = ''; r['claim'] = V.res_claim(r); self.assertErr(u, 'empty')

    def test_P5_type_mismatch(self):
        u = good(); r = u.res[0]; r['literal']['type'] = 'network'; r['claim'] = V.res_claim(r); self.assertErr(u, 'literal type')

    def test_P6_amount_check_is_by_content(self):
        u = good(); g = u.obs[2]['artifact']
        u.ob(g, {'kind': 'json_pointer', 'pointer': '/in_network/0'}, V.canon(RATE['in_network'][0]), 'identifier',
             {'entity_text': '470', 'id_type': '470', 'id_value': '470'}, 'S9', typed={'id_kind': 'other'})
        self.assertErr(u, 'negotiated amount')

    def test_P7_hospital_csv_label_without_amounts(self):
        self.assertEqual(self.errs(good()), [])

    def test_P7_hospital_csv_amount_column_rejected(self):
        u = good(); o = u.obs[4]; o['locator']['columns'].append('standard_charge|negotiated_dollar')
        o['excerpt'] = V.canon({'payer_name': 'Example Insurer', 'plan_name': 'Example PPO', 'standard_charge|negotiated_dollar': '30000'})
        U.fix(o); self.assertErr(u, 'negotiated amount')

    def test_P8_secrets_anywhere(self):
        for q in ('?access_token=abc', '?X-Amz-Signature=abc', '&X-Amz-Credential=abc', '?sig=abc'):
            u = good(); u.searches[0]['query'] = 'https://x.example/f' + q; self.assertErr(u, 'unredacted')

    def test_P9_text_locator_on_csv(self):
        u = good(); c = u.obs[4]['artifact']
        u.ob(c, {'kind': 'text', 'start': 0}, 'description', 'accepts_insurance',
             {'hospital': '@publisher', 'insurance_text': 'description'}, 'S1')
        self.assertErr(u, 'use csv_cell or csv_row')

    def test_P10_same_args_different_locations_differ(self):
        a = good().obs[0]; b = dict(a, locator={'kind': 'text', 'start': 5})
        self.assertNotEqual(V.obs_ids(a)[0], V.obs_ids(b)[0])

    def test_P12_blocked_cannot_be_complete(self):
        u = good(); s = u.searches[0]; s.update(outcome='blocked', complete=True, witness={'kind': 'listing', 'detail': 'trust me'})
        self.assertErr(u, 'cannot be complete')

    def test_amount_float_and_amount_key(self):
        self.assertTrue(V.amount_violation({'negotiated_rate': 12345}))
        self.assertTrue(V.amount_violation({'x': 12345.6}))
        self.assertFalse(V.amount_violation({'npi': [1386746592], 'provider_group_id': 7}))

    def test_resolution_evidence_must_exist(self):
        u = good(); ev = u.res[0]['evidence']; u.obs = [o for o in u.obs if o['id'] not in ev]
        self.assertErr(u, 'evidence must list known observations')

    # P11 (quotes in JSON values) and P13 (cp1252 CSV inside a zip) are part of good().


if __name__ == '__main__':
    unittest.main()
