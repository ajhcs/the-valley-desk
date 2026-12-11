"""Tests for the membership extractor and its scanner (MEMBERSHIP.md).
Run from this folder:  TMPDIR=<scratch> python3 -B -m unittest test_membership

The differential test compares tic_scan.c with an independent pure-Python reference (json.loads and a walk of the
same paths) on randomly generated documents, including nasty but valid JSON.
"""
import gzip, hashlib, json, os, random, shutil, subprocess, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common, extract, membership  # noqa: E402

EIN, NPI, NPI2 = '231352152', '1811992084', '1215916002'     # NPIs pass the Luhn check
OTHER_EIN, OTHER_NPI = '111111111', '1999999999'
ROOTS = []


def scan(doc_bytes, eins=(EIN,), npis=(NPI, NPI2)):
    d = tempfile.mkdtemp(dir=os.environ.get('TMPDIR')); ROOTS.append(d)
    t = os.path.join(d, 't.txt')
    with open(t, 'w') as f:
        f.writelines([f'ein {e}\n' for e in eins] + [f'npi {n}\n' for n in npis])
    p = subprocess.run([membership.scanner_binary(), t], input=doc_bytes, capture_output=True)
    return p.returncode, [json.loads(x) for x in p.stdout.decode().split("\n") if x]


def summary(lines):
    return next(x for x in lines if x['k'] == 'summary')


def groups(lines):
    return [(x['ptr'], x['tin_type'], x['tin'], tuple(x['npis'])) for x in lines if x['k'] == 'group']


def doc(prs=(), items=(), **root):
    d = {'reporting_entity_name': 'Example Plan', 'reporting_entity_type': 'Health Insurance Issuer',
         'last_updated_on': '2026-10-31', 'version': '1.3.1'}
    d.update(root)
    if prs is not None:
        d['provider_references'] = list(prs)
    d['in_network'] = list(items)
    return json.dumps(d).encode()


def pr(gid, *grps, **kw):
    return {'provider_group_id': gid, 'network_name': kw.pop('nets', ['N']), 'provider_groups': list(grps), **kw}


def grp(npis, tin_value, tin_type='ein', name='X'):
    return {'npi': npis, 'tin': {'type': tin_type, 'value': tin_value, 'business_name': name}}


def item(*rates):
    return {'negotiation_arrangement': 'ffs', 'billing_code_type': 'CPT', 'billing_code': '99213',
            'negotiated_rates': list(rates)}


def rate(refs=None, grps=None):
    r = {'negotiated_prices': [{'negotiated_type': 'negotiated', 'negotiated_rate': 123.45, 'billing_class': 'institutional'}]}
    if refs is not None: r['provider_references'] = refs
    if grps is not None: r['provider_groups'] = grps
    return r


class Scanner(unittest.TestCase):
    def test_finds_target_ein_and_npi_groups_by_reference_and_inline(self):
        code, out = scan(doc([pr(1, grp([int(NPI), int(OTHER_NPI)], '23-1352152')), pr(2, grp([int(OTHER_NPI)], OTHER_EIN))],
                             [item(rate([1, 2]), rate(grps=[grp([NPI2], OTHER_EIN)]))]))
        self.assertEqual(code, 0)
        self.assertEqual(groups(out), [('/provider_references/0/provider_groups/0', 'ein', EIN, (NPI, OTHER_NPI)),
                                       ('/in_network/0/negotiated_rates/1/provider_groups/0', 'ein', OTHER_EIN, (NPI2,))])
        s = summary(out)
        self.assertEqual((s['groups_pr'], s['groups_inline'], s['refs_undefined'], s['defined_ids']), (2, 1, 0, 2))
        self.assertFalse(any(s['anomalies'].values()))

    def test_prices_never_appear_in_output(self):
        _, out = scan(doc([pr(1, grp([int(NPI)], EIN))], [item(rate([1]))]))
        self.assertNotIn('123.45', json.dumps(out))

    def test_references_may_come_after_in_network(self):
        d = json.dumps({'in_network': [item(rate([5]))], 'provider_references': [pr(5, grp([int(NPI)], OTHER_EIN))]}).encode()
        _, out = scan(d)
        self.assertEqual(summary(out)['refs_undefined'], 0)
        self.assertEqual(len(groups(out)), 1)

    def test_incompleteness_signals(self):
        cases = {
            'external_location': doc([{'provider_group_id': 1, 'location': 'https://x/y.json'}], [item(rate([1]))]),
            'unreadable_npi': doc([pr(1, grp([12345], OTHER_EIN))], [item(rate([1]))]),
            'unreadable_tin': doc([pr(1, grp([int(NPI)], '23-13521'))], [item(rate([1]))]),
            'group_missing_tin': doc([pr(1, {'npi': [int(NPI)]})], [item(rate([1]))]),
            'unreadable_ref_id': doc([pr('1', grp([int(NPI)], OTHER_EIN))], [item(rate([1]))]),
            'bad_type': doc([pr(1, grp(int(NPI), OTHER_EIN))], [item(rate([1]))]),
            'unexpected_provider_key': doc([pr(1, grp([int(OTHER_NPI)], OTHER_EIN))], [dict(item(rate([1])), npi=[int(NPI)])]),
        }
        for name, d in cases.items():
            _, out = scan(d)
            self.assertGreater(summary(out)['anomalies'][name], 0, name)
        _, out = scan(doc([pr(1, grp([int(NPI)], OTHER_EIN))], [item(rate([1, 9]))]))
        self.assertEqual(summary(out)['refs_undefined'], 1)
        _, out = scan(doc(None, []).replace(b'"in_network"', b'"other"'))
        self.assertFalse(summary(out)['in_network_present'])

    def test_escaped_and_duplicate_keys_cannot_hide_groups(self):
        d = b'{"in_network":[{"negotiated_rates":[{"provider\\u005fgroups":[{"npi":[1811992084],"tin":{"type":"ein","value":"111111111"}}]}]}]}'
        _, out = scan(d)
        self.assertEqual(len(groups(out)), 1)
        d = b'{"in_network":[],"in_network":[]}'
        _, out = scan(d)
        self.assertEqual(summary(out)['anomalies']['duplicate_key'], 1)

    def test_invalid_json_is_an_error(self):
        bad = [b'{"in_network":[]} x', b'{"in_network":[1,]}', b'{"a":"\xc0\xaf","in_network":[]}', b'{"a":01,"in_network":[]}',
               b'{"a":"\\ud800","in_network":[]}', b'{"in_network":[' * 1 + b'[' * 200 + b']' * 200 + b']}', b'', b'[1]',
               b'{"a":"x\x01","in_network":[]}', b'{"a":tru,"in_network":[]}']
        for b in bad:
            code, out = scan(b)
            self.assertEqual(code, 2, b[:40]); self.assertEqual(out[-1]['k'], 'error')

    def test_end_of_input_is_an_error_not_a_give_back(self):
        for cut in (b'{"a":[', b'{"version":', b'{"provider_references":[{"provider_groups":[{"npi":[',
                    b'{"provider_references":[', b'{"in_network":[{"negotiated_rates":[{"provider_references":['):
            code, out = scan(cut)
            self.assertEqual(code, 2)
            self.assertEqual(next(x for x in out if x['k'] == 'error')['reason'], 'unexpected_eof', cut)

    def test_other_group_keys_and_case_variants_make_the_scan_incomplete(self):
        g = grp([], OTHER_EIN); g['NPI'] = [int(NPI)]
        _, out = scan(doc([pr(1, g)], [item(rate([1]))]))
        self.assertEqual(summary(out)['anomalies']['unexpected_group_key'], 1)
        _, out = scan(doc([pr(1, grp([int(OTHER_NPI)], OTHER_EIN), Provider_Groups=[])], [item(rate([1]))]))
        self.assertEqual(summary(out)['anomalies']['unexpected_provider_key'], 1)

    def test_containers_in_scalar_fields_make_the_scan_incomplete(self):
        # wave 3 review: an object or array where a provider scalar belongs was skipped without a flag
        for bad in ({}, [], {'url': 'https://x/y.json'}, ['https://x/y.json']):
            for field in ('location', 'provider_group_id', 'type', 'value', 'business_name'):
                p = pr(1, grp([int(OTHER_NPI)], OTHER_EIN))
                if field in ('location', 'provider_group_id'): p[field] = bad
                else: p['provider_groups'][0]['tin'][field] = bad
                _, out = scan(doc([p], [item(rate([1]))]))
                self.assertGreater(summary(out)['anomalies']['bad_type'], 0, (field, bad))
        # the one unsound case before the fix: inline groups plus a non-text location read as a complete entry
        p = pr(1, grp([int(OTHER_NPI)], OTHER_EIN), location={'url': 'https://x/y.json'})
        _, out = scan(doc([p], [item(rate([1]))]))
        self.assertGreater(summary(out)['anomalies']['bad_type'], 0)
        self.assertTrue(any(summary(out)['anomalies'][k] for k in membership.BLOCKING))

    def test_npi_strings_and_tin_npi(self):
        _, out = scan(doc([pr(1, grp([NPI], NPI, 'npi'))], [item(rate([1]))]))
        self.assertEqual(groups(out), [('/provider_references/0/provider_groups/0', 'npi', NPI, (NPI,))])


# ---------- an independent reference: json.loads plus a walk of the same paths ----------
def reference(text, eins, npis):
    d = json.loads(text)
    out, anomalies = [], 0
    defined, used = set(), set()

    def tin_of(g):
        t = g.get('tin')
        if not isinstance(t, dict): return None
        ty, v = t.get('type'), t.get('value')
        if ty == 'ein' and isinstance(v, str):
            v2 = v[:2] + v[3:] if len(v) == 10 and v[2] == '-' else v
            return ('ein', v2) if len(v2) == 9 and v2.isdigit() and v2.isascii() else None
        if ty == 'npi' and isinstance(v, str) and len(v) == 10 and v.isdigit() and v.isascii():
            return ('npi', v)
        return None

    def npi_of(x):
        if isinstance(x, bool): return None
        if isinstance(x, int) and 10 ** 9 <= x < 10 ** 10: return str(x)
        if isinstance(x, str) and len(x) == 10 and x.isdigit() and x.isascii(): return x
        return None

    def check(ptr, g):
        nonlocal anomalies
        t = tin_of(g)
        ns = [npi_of(x) for x in g.get('npi', [])] if isinstance(g.get('npi'), list) else []
        if t is None or None in ns or not isinstance(g.get('npi'), list): anomalies += 1
        if t is None:
            hits = tuple(n for n in ns if n in npis)
            if hits: out.append((ptr, 'unreadable', '', hits))
            return
        target = (t[0] == 'ein' and t[1] in eins) or (t[0] == 'npi' and t[1] in npis)
        hits = [n for n in ns if n in npis]
        if target or hits:
            out.append((ptr, t[0], t[1], tuple(n for n in ns if n and (target or n in npis))))

    for i, e in enumerate(d.get('provider_references') or []):
        if 'location' in e: anomalies += 1
        if 'provider_groups' in e:
            if isinstance(e.get('provider_group_id'), int): defined.add(e['provider_group_id'])
            for j, g in enumerate(e['provider_groups']):
                check(f'/provider_references/{i}/provider_groups/{j}', g)
    for i, it in enumerate(d['in_network']):
        for j, r in enumerate(it.get('negotiated_rates') or []):
            used.update(r.get('provider_references') or [])
            for k, g in enumerate(r.get('provider_groups') or []):
                check(f'/in_network/{i}/negotiated_rates/{j}/provider_groups/{k}', g)
    out.sort(key=lambda x: (not x[0].startswith('/provider_references'), x[0]))
    return out, anomalies, len(used - defined)


class Differential(unittest.TestCase):
    def random_doc(self, rnd):
        ids = list(range(1, rnd.randint(2, 12)))
        pool_npi = [NPI, NPI2, OTHER_NPI, '1003661554']
        pool_tin = [(EIN, 'ein'), ('23-1352152', 'ein'), (OTHER_EIN, 'ein'), (NPI, 'npi'), ('12-345', 'ein'), ('9' * 10, 'npi')]

        def g():
            tv, tt = rnd.choice(pool_tin)
            npis = [rnd.choice([int(x) for x in pool_npi] + pool_npi + [12345]) for _ in range(rnd.randint(0, 4))]
            return grp(npis, tv, tt, rnd.choice(['A', 'Ü b', 'q"x\\y', '\U0001F600']))
        prs = [pr(i, *[g() for _ in range(rnd.randint(1, 3))], nets=[rnd.choice(['N', 'Ñ'])]) for i in ids]
        if rnd.random() < 0.2:
            prs.append({'provider_group_id': 99, 'location': 'https://x/y'})
        items = []
        for _ in range(rnd.randint(1, 4)):
            rates = []
            for _ in range(rnd.randint(1, 3)):
                if rnd.random() < 0.3: rates.append(rate(grps=[g() for _ in range(rnd.randint(1, 2))]))
                else: rates.append(rate(refs=rnd.sample(ids + [77], rnd.randint(1, 2))))
            items.append(item(*rates))
        order = rnd.random() < 0.5
        d = {'in_network': items, 'provider_references': prs} if order else {'provider_references': prs, 'in_network': items}
        d['reporting_entity_name'] = 'R'
        return json.dumps(d, ensure_ascii=rnd.random() < 0.5, indent=rnd.choice([None, 1])).encode()

    def test_scanner_matches_reference_on_random_documents(self):
        rnd = random.Random(20261211)
        eins, npis = {EIN}, {NPI, NPI2}
        for n in range(400):
            text = self.random_doc(rnd)
            code, out = scan(text)
            self.assertEqual(code, 0, n)
            want, anomalies, undefined = reference(text, eins, npis)
            got = sorted(groups(out), key=lambda x: (not x[0].startswith('/provider_references'), x[0]))
            self.assertEqual(got, want, n)
            s = summary(out)
            self.assertEqual(s['refs_undefined'], undefined, n)
            blocking = sum(v for k, v in s['anomalies'].items() if k in membership.BLOCKING)
            self.assertEqual(blocking > 0, anomalies > 0, n)


# ---------- the extractor, end to end ----------
HOSP_CSV = ('hospital_name,last_updated_on,version,location_name,type_2_npi,license_number|PA,,\r\n'
            f'Example Hospital,2026-09-15,3.0.0,Example Hospital,{NPI}|{NPI2},123,,\r\n'
            'description,code|1,code|1|type,standard_charge|gross\r\nOffice visit,99213,CPT,100\r\n').encode()


class Corpus:
    def __init__(self):
        self.root = tempfile.mkdtemp(dir=os.environ.get('TMPDIR')); ROOTS.append(self.root)
        self.unit = os.path.join(self.root, 'collect', 'S4', 'acq'); os.makedirs(os.path.join(self.unit, 'private'))
        self.recs = []

    def add(self, data, name, url):
        sha = hashlib.sha256(data).hexdigest(); p = f'private/{name}'
        open(os.path.join(self.unit, p), 'wb').write(data)
        self.recs.append({'schema': 'collect/3', 'artifact': sha, 'url': url, 'path': p, 'bytes': len(data), 'via': 's-1',
                          'retrieved_at': '2026-12-10T00:00:00Z'})
        with open(os.path.join(self.unit, 'artifacts.jsonl'), 'w') as f:
            for r in self.recs: f.write(json.dumps(r) + '\n')
        return sha


class Extractor(unittest.TestCase):
    def corpus(self):
        c = Corpus()
        h = c.add(HOSP_CSV, 'h.csv', f'https://hospital.example/files/{EIN}_example-hospital_standardcharges.csv')
        present = gzip.compress(doc([pr(1, grp([int(NPI)], EIN))], [item(rate([1]))]))
        absent = gzip.compress(doc([pr(1, grp([int(OTHER_NPI)], OTHER_EIN))], [item(rate([1]))]))
        two_members = gzip.compress(doc([pr(1, grp([int(OTHER_NPI)], OTHER_EIN))], [item(rate([1]))])[:40]) + \
            gzip.compress(doc([pr(1, grp([int(OTHER_NPI)], OTHER_EIN))], [item(rate([1]))])[40:])
        truncated = gzip.compress(doc([pr(1, grp([int(NPI)], EIN))], [item(rate([1]))]))[:-12]
        external = doc([{'provider_group_id': 1, 'location': 'https://x'}], [item(rate([1]))])
        shas = {k: c.add(v, f'{k}.json' + ('.gz' if k != 'external' else ''), f'https://payer.example/{k}.json.gz')
                for k, v in dict(present=present, absent=absent, two_members=two_members, truncated=truncated, external=external).items()}
        return c, h, shas

    def test_end_to_end_and_verify(self):
        c, h, shas = self.corpus()
        d = extract.run('membership', c.root, [h] + list(shas.values()))
        run = json.load(open(os.path.join(d, 'RUN.json')))
        self.assertEqual(run['targets'], {'ein': [EIN], 'npi': sorted([NPI, NPI2])})
        cov = {x['artifact']: x for x in run['coverage']}
        self.assertTrue(cov[shas['present']]['complete'])
        self.assertTrue(cov[shas['absent']]['complete'])
        self.assertTrue(cov[shas['two_members']]['complete']); self.assertEqual(cov[shas['two_members']]['gzip_members'], 2)
        self.assertFalse(cov[shas['truncated']]['complete'])
        self.assertFalse(cov[shas['external']]['complete'])
        self.assertTrue(cov[h]['npis_complete']); self.assertEqual(cov[h]['ein'], EIN)
        obs = [json.loads(x) for x in open(os.path.join(d, 'observations.jsonl'))]
        pairs = {(o['artifact'], o['args']['ein'], o['args']['npi']) for o in obs if o['predicate'] == 'group_lists_pair'}
        self.assertEqual(pairs, {(shas['present'], EIN, NPI)})
        self.assertNotIn('123.45', open(os.path.join(d, 'observations.jsonl')).read() + open(os.path.join(d, 'RUN.json')).read())
        ok, why = extract.verify(c.root, d)
        self.assertTrue(ok, why)

    def test_changed_bytes_stop_the_run(self):
        c, h, shas = self.corpus()
        p = os.path.join(c.unit, 'private', 'absent.json.gz')
        open(p, 'ab').write(b'\0')
        with self.assertRaises(common.ExtractError):
            extract.run('membership', c.root, [h] + list(shas.values()))

    def test_file_name_ein(self):
        f = membership.file_name_ein
        self.assertEqual(f('https://x/pricelist/Complete%20File/231352152%20_jefferson-abington-hospital_standardcharges.csv'), '231352152')
        self.assertEqual(f('https://x/270260289_Rothman_RSH_MRI_standardcharges.csv'), '270260289')
        self.assertIsNone(f('https://x/2313521520_name.csv'))
        self.assertIsNone(f('https://x/standardcharges.csv'))
        self.assertIsNone(f('https://x/123456789.csv'))
        self.assertIsNone(f('https://x/123456789_name_standardcharges.zip'))
        self.assertIsNone(f('https://x/\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669_name_standardcharges.csv'))

    def test_tax_id_npi_is_recorded_as_a_listed_npi(self):
        c = Corpus()
        h = c.add(HOSP_CSV, 'h.csv', f'https://hospital.example/files/{EIN}_example-hospital_standardcharges.csv')
        r = c.add(gzip.compress(doc([pr(1, grp([], NPI, 'npi'))], [item(rate([1]))])), 'r.json.gz', 'https://payer.example/r.json.gz')
        d = extract.run('membership', c.root, [h, r])
        pairs = {(o['args']['ein'], o['args']['npi']) for o in map(json.loads, open(os.path.join(d, 'observations.jsonl')))
                 if o['predicate'] == 'group_lists_pair'}
        self.assertEqual(pairs, {('', NPI)})

    def test_header_line_breaks_inside_quotes_are_never_dropped(self):
        for brk in ('\n', '\r'):
            csv_bytes = ('hospital_name,last_updated_on,version,type_2_npi\r\n'
                         f'Example Hospital,2026-09-15,3.0.0,"{NPI}{brk}|{NPI2}"\r\n').encode()
            c = Corpus()
            h = c.add(csv_bytes, 'h.csv', f'https://hospital.example/{EIN}_example_standardcharges.csv')
            run = json.load(open(os.path.join(extract.run('membership', c.root, [h]), 'RUN.json')))
            cov = run['coverage'][0]
            self.assertFalse(cov['npis_complete'], brk)
            self.assertEqual(cov['npi_parts'], 2)

    def test_early_scanner_stop_is_deterministic(self):
        # invalid JSON at the start, then many small gzip members: members and err must not depend on timing
        body = b'x' + b' ' * 3_000_000
        data = b''.join(gzip.compress(body[i:i + 16384]) for i in range(0, len(body), 16384))
        d = tempfile.mkdtemp(dir=os.environ.get('TMPDIR')); ROOTS.append(d)
        p = os.path.join(d, 'r.gz'); open(p, 'wb').write(data)
        t = os.path.join(d, 't.txt'); open(t, 'w').write(f'ein {EIN}\n')
        seen = {membership.scan_one(('0', p, 'tic_gzip', membership.scanner_binary(), t, d))[3:5] for _ in range(8)}
        self.assertEqual(seen, {(-(-len(body) // 16384), None)})


def tearDownModule():
    for r in ROOTS:
        shutil.rmtree(r, ignore_errors=True)


if __name__ == '__main__':
    unittest.main()
