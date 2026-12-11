"""Tests for validate.py (collect/3): a valid reader unit, then one test per check, including every probe
from both reviews that still applies (REVIEW.md). Run from this folder:
  TMPDIR=<scratch> python3 -B -m unittest test_validate
"""
import gzip, hashlib, json, os, shutil, sys, tempfile, unittest
import validate as V

HTML = ('<html><body><h1>Keystone HMO Proactive</h1><p>Participating hospitals as of January 1st, 2026:</p>'
        '<ul><li><b>J</b>efferson Lansdale Hospital</li></ul>'
        '<p style="display: none">Local Value</p><noscript>Enable scripts</noscript>'
        '<p>Search results: showing 1-20 of 245</p>'
        '<p>Our <a href="https://example.org/toc/1?api_key=abc123">Jefferson</a> Lansdale partnership.</p>'
        '<p>Effective for Medicare Advantage members only: Jefferson Health is out of network as of 1-Jan-2027.</p>'
        '</body></html>').encode()
PDF = b'%PDF-1.7 fake pdf bytes'
PDF_TEXT = b'AmeriHealth Local Value hospital list. Cherry Hill, Stratford, Washington Township. Updated May 2020.'
RATE = gzip.compress(json.dumps({'in_network': [{'negotiated_rates': [{'negotiated_prices': [{'negotiated_rate': 30000}]}]}]}).encode())
CSV = b'payer_name,plan_name,standard_charge|negotiated_dollar\nExample Insurer,Example PPO,30000\n'


def sha(b): return hashlib.sha256(b).hexdigest()


ROOTS = []


class U:
    def __init__(self, role='first_reader', coder='coder-a', unit='u-1'):
        self.root = tempfile.mkdtemp(dir=os.environ.get('TMPDIR')); ROOTS.append(self.root)
        self.dir = os.path.join(self.root, 'collect', 'S5', unit); os.makedirs(os.path.join(self.dir, 'private'))
        os.chmod(os.path.join(self.dir, 'private'), 0o700)
        open(os.path.join(self.dir, 'PROTOCOL.md'), 'w').write('# Protocol\n')
        self.asg = {'unit': unit, 'coder': coder, 'role': role, 'blind': True}
        self.arts, self.obs, self.res = [], [], []
        self.searches = [{'schema': 'collect/3', 'id': 's-1', 'source_kind': 'S5', 'query': 'Keystone network hospital list',
                          'universe': 'insurer site', 'run_at': '2026-12-11T00:00:00Z', 'outcome': 'found',
                          'results_seen': 2, 'artifacts': [], 'complete': False}]
        # a registry extractor run elsewhere in the corpus (an IRS file: a complete universe)
        self.reg = self.registry_run([('Example Health System', '231352651')], complete=True)

    def registry_run(self, pairs, complete=True, code=None, kind='ein', states=None, name_kind='legal', state='PA', receipt=True):
        sys.path.insert(0, os.path.join(os.path.dirname(V.__file__), 'extractors'))
        import common
        sys.path.pop(0)
        run_id = V.h20({'pairs': pairs, 'complete': complete, 'code': code, 'states': states, 'nk': name_kind, 'st': state})
        d = os.path.join(self.root, 'extract', 'registry', run_id); os.makedirs(d)
        art = V.h20(pairs) * 3 + 'abcd'
        recs = []
        for name, key in pairs:
            o = {'schema': 'collect/3', 'predicate': 'registry_identifier', 'artifact': art, 'locator': {'kind': 'csv_row', 'row': 1},
                 'agent': 'extractor:registry@x', 'args': {'entity_text': name, 'id_value': key},
                 'typed': {'id_kind': kind, 'name_kind': name_kind, 'state': state}}
            o['id'], o['claim'] = V.obs_ids(o, art); recs.append(o)
        with open(os.path.join(d, 'observations.jsonl'), 'w') as f:
            for o in recs: f.write(json.dumps(o) + '\n')
        code = code or common.code_sha(os.path.join(os.path.dirname(V.__file__), 'extractors', 'registry.py'))
        json.dump({'extractor': 'registry', 'run_id': run_id, 'code_sha256': code,
                   'coverage': [{'artifact': art, 'complete': complete, 'format': 'irs_eo_bmf',
                                 'states': sorted(V.US) if states is None else states}]}, open(os.path.join(d, 'RUN.json'), 'w'))
        if receipt:
            common.write_receipt(d)
        return recs[0]

    def point(self, rec, name):
        r = self.res[0]; r['literal']['value'] = name; r['evidence'] = [rec['id']]; r['claim'] = V.res_claim(r)

    def art(self, b, ct, url, via='s-1', **kw):
        h = sha(b); p = f'private/{h[:10]}'
        fp = os.path.join(self.dir, p); open(fp, 'wb').write(b); os.chmod(fp, 0o600)
        self.arts.append({'schema': 'collect/3', 'artifact': h, 'url': url, 'final_url': url, 'retrieved_at': '2026-12-11T00:00:00Z',
                          'http_status': 200, 'content_type': ct, 'bytes': len(b), 'path': p, 'via': via, **kw})
        if via == 's-1': self.searches[0]['artifacts'].append(h)
        return h

    def root_of(self, h):
        a = next(x for x in self.arts if x['artifact'] == h)
        return self.root_of(a['derived_from']) if a.get('derived_from') else h

    def ob(self, art, loc, ex, pred, args, **kw):
        o = {'schema': 'collect/3', 'unit': self.asg['unit'], 'artifact': art, 'locator': loc, 'excerpt': ex, 'predicate': pred,
             'polarity': 'affirms', 'args': args, 'typed': {}, 'qualifiers': [], 'period': None, 'context': [],
             'source_kind': 'S5', 'agent': self.asg['coder'], 'method': 'manual'}
        o.update(kw); self.fix(o); self.obs.append(o); return o

    def fix(self, o):
        o['id'], o['claim'] = V.obs_ids(o, self.root_of(o['artifact']))

    def text_loc(self, h, ex):
        a = next(x for x in self.arts if x['artifact'] == h)
        s = open(os.path.join(self.dir, a['path']), 'rb').read().decode(a.get('encoding') or 'utf-8')
        t = V.parse_html(s)[0] if s.lstrip().startswith('<') else V.norm(s)
        return {'kind': 'text', 'start': t.index(ex)}

    def write(self):
        json.dump(self.asg, open(os.path.join(self.dir, 'ASSIGNMENT.json'), 'w'))
        for name, rows in (('artifacts', self.arts), ('observations', self.obs), ('searches', self.searches),
                           ('resolutions', self.res)):
            with open(os.path.join(self.dir, f'{name}.jsonl'), 'w') as f:
                for r in rows: f.write(json.dumps(r) + '\n')
        return self.dir


def good():
    u = U()
    h = u.art(HTML, 'text/html', 'https://insurer.example/networks')
    ex = 'Keystone HMO Proactive Participating hospitals as of January 1st, 2026: Jefferson Lansdale Hospital'
    u.ob(h, u.text_loc(h, ex), ex, 'network_includes_facility',
         {'insurer': '@publisher', 'network': 'Keystone HMO Proactive', 'facility': 'Jefferson Lansdale Hospital'},
         period={'as_of': 'January 1st, 2026'}, normalized={'period': {'as_of': '2026-01-01'}})
    ex2 = 'Effective for Medicare Advantage members only: Jefferson Health is out of network as of 1-Jan-2027.'
    u.ob(h, u.text_loc(h, ex2), ex2, 'contract_status', {'system': 'Jefferson Health', 'insurer': '@publisher'},
         typed={'status': 'terminating_notice', 'line_of_business': 'medicare_advantage'},
         qualifiers=[{'dimension': 'line_of_business', 'value': 'medicare_advantage', 'text': 'Medicare Advantage members only'}],
         period={'as_of': '1-Jan-2027'}, normalized={'period': {'as_of': '2027-01-01'}})
    links = V.parse_html(HTML.decode())[1]
    u.ob(h, {'kind': 'html_link', 'n': 0}, V.canon({'href': V.redact(links[0]['href']), 'text': links[0]['text']}),
         'sponsor_posts_index', {'sponsor': '@publisher', 'index_url': 'https://example.org/toc/1?api_key=REDACTED'})
    p = u.art(PDF, 'application/pdf', 'https://insurer.example/local-value.pdf')
    d = u.art(PDF_TEXT, 'text/plain', 'derived', via=None, derived_from=p, tool='pdftotext 24.02')
    ex3 = 'AmeriHealth Local Value hospital list. Cherry Hill, Stratford, Washington Township. Updated May 2020.'
    u.ob(d, u.text_loc(d, ex3), ex3, 'network_includes_facility',
         {'insurer': '@publisher', 'network': 'AmeriHealth Local Value', 'facility': 'Cherry Hill'},
         period={'as_of': 'May 2020'}, normalized={'period': {'as_of': '2020-05'}})
    tot = 'Search results: showing 1-20 of 245'
    u.searches.append({'schema': 'collect/3', 'id': 's-2', 'source_kind': 'S5', 'query': 'directory', 'universe': 'directory',
                       'run_at': '2026-12-11T00:00:00Z', 'outcome': 'found', 'results_seen': 245, 'artifacts': [h],
                       'complete': True, 'witness': {'kind': 'all_pages', 'pages': [h] * 13, 'page_size': 20,
                                                     'total': {'artifact': h, 'locator': u.text_loc(h, tot), 'excerpt': tot, 'value': '245'}}})
    for rid, rule, ev in (('r-1', 'key_via_registry', u.reg['id']), ('r-2', 'judgment', u.obs[0]['id'])):
        r = {'schema': 'collect/3', 'id': rid, 'literal': {'type': 'organization', 'value': 'Example Health System'},
             'scope': {'party': 'insurer.example', 'state': 'PA'}, 'entity': 'ein:231352651', 'rule': rule, 'evidence': [ev], 'coder': 'coder-a'}
        r['claim'] = V.res_claim(r); u.res.append(r)
    return u


class T(unittest.TestCase):
    def tearDown(self):
        while ROOTS: shutil.rmtree(ROOTS.pop(), ignore_errors=True)

    def run_unit(self, u):
        d = u.write()
        try: return V.validate(d, u.root)
        finally: shutil.rmtree(u.root)

    def errs(self, u): return self.run_unit(u)[0]

    def assertErr(self, u, needle):
        E = self.errs(u); self.assertTrue(any(needle in e for e in E), f'expected {needle!r} in {E}')

    def test_good_unit_passes(self):
        u = good()
        pages = [u.art(f'<html><p>page {i}</p></html>'.encode(), 'text/html', f'https://insurer.example/p{i}') for i in range(13)]
        u.searches[1]['witness']['pages'] = pages
        E, W, _ = self.run_unit(u)
        self.assertEqual(E, [], E)
        self.assertTrue(any('second reader' in w for w in W))

    # --- structure
    def test_assignment_required(self):
        u = good(); d = u.write()
        try:
            os.remove(os.path.join(d, 'ASSIGNMENT.json')); E = V.validate(d)[0]
            self.assertTrue(any('ASSIGNMENT.json: missing' in e for e in E))
        finally: shutil.rmtree(u.root)

    def test_acquire_unit_records_no_observations(self):
        u = good(); u.asg['role'] = 'acquire'; self.assertErr(u, 'acquire unit records no observations')

    def test_tampered_bytes(self):
        u = good(); d = u.write()
        try:
            open(os.path.join(d, u.arts[0]['path']), 'ab').write(b' ')
            self.assertTrue(any('do not hash' in e for e in V.validate(d)[0]))
        finally: shutil.rmtree(u.root)

    def test_private_permissions(self):
        u = good(); d = u.write()
        try:
            os.chmod(os.path.join(d, 'private'), 0o755); self.assertTrue(any('chmod 700' in e for e in V.validate(d)[0]))
        finally: shutil.rmtree(u.root)

    def test_provenance_cycle(self):
        u = good(); a = u.arts[-1]; a['derived_from'] = a['artifact']; self.assertErr(u, 'without cycles')

    # --- review 1 probes that still apply
    def test_text_offset_exact(self):
        u = good(); o = u.obs[0]; o['locator']['start'] += 1; u.fix(o); self.assertErr(u, 'start offset')

    def test_whole_words_only(self):
        u = good(); o = u.obs[0]; o['args']['network'] = 'Keystone HM'; u.fix(o); self.assertErr(u, 'argument network')

    def test_inline_tags_do_not_split(self):
        self.assertIn('Jefferson Lansdale Hospital', V.parse_html(HTML.decode())[0])

    def test_ids_recompute(self):
        u = good(); u.obs[1]['claim'] = '0' * 20; self.assertErr(u, 'claim does not recompute')

    # --- review 2: unsound
    def test_U1_agents_cannot_read_structured_files(self):
        for b, ct in ((RATE, 'application/gzip'), (CSV, 'application/octet-stream'), (b'{"a": 1}', 'application/json')):
            u = good(); h = u.art(b, ct, 'https://issuer.example/file')
            u.ob(h, {'kind': 'text', 'start': 0}, 'x', 'network_includes_facility', {'insurer': '@publisher', 'network': 'x', 'facility': 'x'})
            self.assertErr(u, 'agents may only read HTML or PDF')

    def test_U1_no_search_query_context(self):
        u = good(); o = u.obs[0]; o['context'] = [{'search': 's-1', 'excerpt': 'Keystone'}]; u.fix(o)
        self.assertErr(u, 'unknown locator kind')

    def test_U2_extractor_predicates_rejected(self):
        u = good(); h = u.arts[0]['artifact']
        u.ob(h, {'kind': 'text', 'start': 0}, 'x', 'group_lists_pair', {'file': '@artifact', 'group_id': '1', 'ein': '1', 'npi': '1'})
        self.assertErr(u, 'produced by an extractor')

    def test_U2_typed_enum_and_required(self):
        u = good(); o = u.obs[1]; o['typed'] = {'status': 'gone'}; u.fix(o); self.assertErr(u, 'typed status must be one of')

    def test_U6_coder_must_match_assignment(self):
        u = good(); o = u.obs[0]; o['agent'] = 'coder-b'; u.fix(o); self.assertErr(u, 'assigned coder')

    def test_U6_unit_in_id(self):
        a = good().obs[0]; b = dict(a, unit='u-2')
        root = a['artifact']
        self.assertNotEqual(V.obs_ids(a, root)[0], V.obs_ids(b, root)[0]); self.assertEqual(V.obs_ids(a, root)[1], V.obs_ids(b, root)[1])

    def test_U7_registry_resolution_needs_extractor_record(self):
        u = good(); h = u.arts[0]['artifact']; ex = 'Jefferson Lansdale Hospital'
        o = u.ob(h, u.text_loc(h, ex), ex, 'document_identifier', {'entity_text': ex, 'id_value': ex}, typed={'id_kind': 'npi'})
        r = u.res[0]; r['evidence'] = [o['id']]; r['claim'] = V.res_claim(r)
        self.assertErr(u, 'verified, current registry runs')

    def test_registry_name_must_map_to_one_key(self):
        u = good(); u.registry_run([('Example Health System', '991234567')], complete=True)
        self.assertErr(u, 'name maps to 2 keys')

    def test_registry_incomplete_universe(self):
        u = good(); u.point(u.registry_run([('Other Health System', '231352651')], complete=False), 'Other Health System')
        self.assertErr(u, 'not a complete universe')

    def test_registry_stale_run(self):
        u = good(); u.point(u.registry_run([('Stale Health System', '231352651')], code='0' * 64), 'Stale Health System')
        self.assertErr(u, 'verified, current registry runs')

    def test_registry_needs_receipt(self):
        u = good(); u.point(u.registry_run([('Unverified System', '231352651')], receipt=False), 'Unverified System')
        self.assertErr(u, 'verified, current registry runs')

    def test_registry_receipt_bound_to_bytes(self):
        u = good(); rec = u.registry_run([('Edited System', '231352651')]); u.point(rec, 'Edited System')
        d = os.path.join(u.root, 'extract', 'registry')
        run = next(x for x in os.listdir(d) if os.path.exists(os.path.join(d, x, 'observations.jsonl')) and 'Edited' in open(os.path.join(d, x, 'observations.jsonl')).read())
        with open(os.path.join(d, run, 'observations.jsonl'), 'a') as f: f.write('\n')
        self.assertErr(u, 'verified, current registry runs')

    def test_registry_needs_national_universe(self):
        u = good(); u.point(u.registry_run([('Regional System', '231352651')], states=['PA', 'NJ', 'DE']), 'Regional System')
        d = os.path.join(u.root, 'extract', 'registry')
        for x in os.listdir(d):  # leave only the regional run
            if 'Regional' not in open(os.path.join(d, x, 'observations.jsonl')).read(): shutil.rmtree(os.path.join(d, x))
        self.assertErr(u, 'uniqueness needs the national files')

    def test_registry_group_or_sort_names_never_resolve(self):
        u = good(); u.point(u.registry_run([('Parent Name Listing', '231352651')], name_kind='group_listing'), 'Parent Name Listing')
        self.assertErr(u, 'legal-name record')

    def test_registry_state_must_match(self):
        u = good(); u.point(u.registry_run([('Ohio Health System', '231352651')], state='OH'), 'Ohio Health System')
        self.assertErr(u, 'legal-name record')

    def test_registry_scope_state_required(self):
        u = good(); r = u.res[0]; r['scope'] = {'party': 'insurer.example'}; r['claim'] = V.res_claim(r)
        self.assertErr(u, 'scope.state')

    def test_registry_broken_folder_reported_not_crash(self):
        u = good(); os.makedirs(os.path.join(u.root, 'extract', 'registry', 'junk'))
        open(os.path.join(u.root, 'extract', 'registry', 'junk', 'RUN.json'), 'w').write('{')
        E, W, _ = self.run_unit(u)
        self.assertEqual(E, [x for x in E if 'distinct pages' in x]); self.assertTrue(any('junk' in w for w in W))

    def test_U7_resolution_scope_required(self):
        u = good(); r = u.res[1]; r['scope'] = {}; r['claim'] = V.res_claim(r); self.assertErr(u, 'scope must name')

    def test_U7_claim_uses_root_artifact(self):
        u = good(); o = u.obs[3]; root = u.root_of(o['artifact'])
        other = dict(o, artifact='f' * 64)  # same claim read through another derivation of the same root
        self.assertEqual(V.obs_ids(o, root)[1], V.obs_ids(other, root)[1])

    def test_privacy_secret_variants(self):
        for q in ('?api_key=abc', '?apikey=abc', '?subscription-key=abc', '?X-Amz-Signature=abc', '&amp;sig=abc',
                  '%3Fsig%3Dabc', '%253Fsig%253Dabc', '?access_token=abc'):
            u = good(); u.searches[0]['query'] = 'https://x.example/f' + q; self.assertErr(u, 'unredacted')

    def test_privacy_no_false_alarm_on_author(self):
        self.assertFalse(V.has_secret('https://x.example/post?author=jane&page=2'))

    # --- review 2: blocking and weaknesses
    def test_B5_all_pages_deduplicated_and_total_whole_number(self):
        u = good(); self.assertErr(u, 'distinct pages do not cover')

    def test_B5_partial_cannot_be_complete(self):
        u = good(); u.searches[1]['outcome'] = 'partial'; self.assertErr(u, 'only a found or none search')

    def test_hidden_text_dropped_and_links_not_inline(self):
        t, links = V.parse_html(HTML.decode())
        self.assertNotIn('Local Value', t); self.assertNotIn('Enable scripts', t)
        self.assertIn('Our Jefferson Lansdale partnership', t)
        self.assertEqual(links[0]['text'], 'Jefferson')

    def test_encoding_strict(self):
        u = good(); h = u.art('<html><p>Café Clinic</p></html>'.encode('cp1252'), 'text/html', 'https://x.example/c')
        u.ob(h, {'kind': 'text', 'start': 0}, 'Café Clinic', 'affiliation', {'child': 'Café Clinic', 'parent': '@publisher'}, typed={'relation': 'other'})
        self.assertErr(u, 'declare its encoding')

    def test_encoding_declared(self):
        u = good(); h = u.art('<html><p>Café Clinic</p></html>'.encode('cp1252'), 'text/html', 'https://x.example/c', encoding='cp1252')
        u.ob(h, u.text_loc(h, 'Café Clinic'), 'Café Clinic', 'affiliation', {'child': 'Café Clinic', 'parent': '@publisher'}, typed={'relation': 'other'})
        E = self.errs(u); self.assertFalse(any('observations:5' in e for e in E), E)

    def test_dollar_amount_warns(self):
        u = good(); h = u.art(b'<html><p>Cesarean delivery costs $31,250.00 at Example Hospital.</p></html>', 'text/html', 'https://news.example/a')
        ex = 'Cesarean delivery costs $31,250.00 at Example Hospital.'
        u.ob(h, u.text_loc(h, ex), ex, 'affiliation', {'child': 'Example Hospital', 'parent': '@publisher'}, typed={'relation': 'other'})
        d = u.write()
        try: self.assertTrue(any('dollar amount' in x for x in V.validate(d)[1]))
        finally: shutil.rmtree(u.root)

    def test_publisher_only_where_allowed(self):
        u = good(); o = u.obs[0]; o['args']['facility'] = '@publisher'; u.fix(o); self.assertErr(u, 'cannot be @publisher')

    # --- draft 3.2 additions: document dates, label administration, publisher prefixes
    def new_errs(self, u):  # the base fixture's 13-page search witness is built only in test_good_unit_passes
        return [e for e in self.errs(u) if 'distinct pages do not cover' not in e]

    def test_document_date_validates_and_needs_the_printed_date(self):
        u = good(); d = u.obs[3]['artifact']; ex = 'Updated May 2020.'
        u.ob(d, u.text_loc(d, ex), ex, 'document_date', {'document': '@artifact', 'cue': 'Updated'}, typed={'kind': 'updated'},
             period={'as_of': 'May 2020'}, normalized={'period': {'as_of': '2020-05'}})
        self.assertEqual(self.new_errs(u), [])
        u = good(); d = u.obs[3]['artifact']
        u.ob(d, u.text_loc(d, ex), ex, 'document_date', {'document': '@artifact', 'cue': 'Updated'}, typed={'kind': 'updated'},
             period={'as_of': 'June 2020'}, normalized={'period': {'as_of': '2020-06'}})
        self.assertErr(u, 'period.as_of is not in the excerpt')
        u = good(); d = u.obs[3]['artifact']
        u.ob(d, u.text_loc(d, ex), ex, 'document_date', {'document': 'AmeriHealth', 'cue': 'Updated'}, typed={'kind': 'updated'},
             period={'as_of': 'May 2020'}, normalized={'period': {'as_of': '2020-05'}})
        self.assertErr(u, 'argument document')
        u = good(); d = u.obs[3]['artifact']
        u.ob(d, u.text_loc(d, ex), ex, 'document_date', {'document': '@artifact'}, typed={'kind': 'updated'},
             period={'as_of': 'May 2020'}, normalized={'period': {'as_of': '2020-05'}})
        self.assertErr(u, 'required role cue missing')

    def test_label_administration_typed_and_optional_administrator(self):
        u = good(); h = u.obs[0]['artifact']; ex = 'Keystone HMO Proactive'
        args = {'party': '@publisher', 'payer_text': 'Keystone', 'label_text': 'HMO Proactive'}
        u.ob(h, u.text_loc(h, ex), ex, 'label_administration', dict(args), typed={'administration': 'insured_only'})
        self.assertEqual(self.new_errs(u), [])
        u = good(); h = u.obs[0]['artifact']
        u.ob(h, u.text_loc(h, ex), ex, 'label_administration', dict(args))
        self.assertErr(u, 'typed administration must be one of')
        u = good(); h = u.obs[0]['artifact']
        u.ob(h, u.text_loc(h, ex), ex, 'label_administration', {'party': '@publisher', 'label_text': 'HMO Proactive'},
             typed={'administration': 'insured_only'})
        self.assertErr(u, 'required role payer_text missing')

    def test_publisher_prefix_resolution(self):
        u = good(); r = dict(u.res[1], id='r-3', literal={'type': 'publisher_prefix', 'value': 'https://insurer.example/'},
                             scope={'artifact': u.obs[0]['artifact']}, entity='insurer-family:independence')
        r['claim'] = V.res_claim(r); u.res.append(r)
        self.assertEqual(self.new_errs(u), [])
        u = good(); r = dict(u.res[1], id='r-3', literal={'type': 'publisher_prefix', 'value': 'https://insurer.example/'},
                             scope={'artifact': u.obs[0]['artifact']}, entity='network:ibx:hmo')
        r['claim'] = V.res_claim(r); u.res.append(r)
        self.assertErr(u, 'literal type does not fit')

    def test_period_normalization_required(self):
        u = good(); o = u.obs[0]; o['normalized'] = {}; u.fix(o); self.assertErr(u, 'normalized.period')

    def test_qualifier_dimension(self):
        u = good(); o = u.obs[1]; o['qualifiers'][0]['value'] = 'seniors'; u.fix(o); self.assertErr(u, 'qualifier line_of_business')

    def test_claim_changes_with_qualifier_value(self):
        u = good()
        observation = u.obs[1]
        original_claim = observation['claim']
        observation['qualifiers'][0]['value'] = 'commercial'
        observation['id'], amended_claim = V.obs_ids(observation, u.root_of(observation['artifact']))
        self.assertNotEqual(original_claim, amended_claim)
        self.assertErr(u, 'claim does not recompute')

    def test_qualifier_order_and_quoted_text_normalize(self):
        qualifiers = [
            {'dimension': 'geography', 'value': None, 'text': 'New Jersey'},
            {'dimension': 'geography', 'value': 'PA', 'text': 'Pennsylvania'},
        ]
        reordered = [
            dict(qualifiers[1], text='  PENNSYLVANIA  '),
            dict(qualifiers[0], text='New  Jersey'),
        ]
        root = 'a' * 64
        self.assertEqual(V.obs_ids({'qualifiers': qualifiers}, root)[1],
                         V.obs_ids({'qualifiers': reordered}, root)[1])

    def test_dates(self):
        for s, want in (('January 1st, 2026', '2026-01-01'), ('1-Jan-2026', '2026-01-01'), ('Jan. 1, 2026', '2026-01-01'),
                        ('1/1/26', '2026-01-01'), ('May 2020', '2020-05'), ('Sept. 30, 2026', '2026-09-30')):
            self.assertEqual(V.norm_date(s), want)
        with self.assertRaises(ValueError): V.norm_date('soon')

    def test_npi_and_entities(self):
        self.assertTrue(V.npi_ok('1386746592')); self.assertFalse(V.npi_ok('1386746593'))
        self.assertTrue(V.entity_ok('network:keystone:Keystone HMO Proactive'))
        self.assertFalse(V.entity_ok('network:keystone:Keystone: HMO'))


if __name__ == '__main__':
    unittest.main()
