"""Tests for the Form 5500 and registry extractors. Fixtures use the real column layouts.
Run from this folder:  TMPDIR=<scratch> python3 -B -m unittest test_extractors
"""
import hashlib, io, json, os, shutil, sys, tempfile, unittest, zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common, extract, form5500, registry  # noqa: E402

MAIN_COLS = ['ACK_ID', 'FORM_PLAN_YEAR_BEGIN_DATE', 'FORM_TAX_PRD', 'TYPE_PLAN_ENTITY_CD', 'TYPE_DFE_PLAN_ENTITY_CD', 'PLAN_NAME', 'SPONS_DFE_PN',
             'SPONSOR_DFE_NAME', 'SPONS_DFE_DBA_NAME', 'SPONS_DFE_EIN', 'SPONS_DFE_LOC_US_STATE', 'SPONS_DFE_MAIL_US_STATE',
             'ADMIN_NAME', 'ADMIN_EIN', 'TYPE_WELFARE_BNFT_CODE', 'FUNDING_INSURANCE_IND', 'FUNDING_SEC412_IND',
             'FUNDING_TRUST_IND', 'FUNDING_GEN_ASSET_IND', 'BENEFIT_INSURANCE_IND', 'BENEFIT_SEC412_IND',
             'BENEFIT_TRUST_IND', 'BENEFIT_GEN_ASSET_IND', 'SCH_A_ATTACHED_IND', 'NUM_SCH_A_ATTACHED_CNT',
             'SCH_C_ATTACHED_IND', 'COLLECTIVE_BARGAIN_IND', 'FILING_STATUS', 'DATE_RECEIVED', 'AMENDED_IND',
             'FINAL_FILING_IND', 'TOT_PARTCP_BOY_CNT']
SCH_A_COLS = form5500.KINDS['sch_a'][1] + ['INS_BROKER_COMM_TOT_AMT', 'WLFR_PREMIUM_RCVD_AMT', 'WLFR_CLAIMS_PAID_AMT']
SCH_C_COLS = form5500.KINDS['sch_c'][1] + ['PROVIDER_OTHER_DIRECT_COMP_AMT', 'PROV_OTHER_TOT_IND_COMP_AMT']
SECRET_AMOUNT = '987654.32'


def main_row(ack, ein, pn, codes, funding=('1', '0', '1', '0'), **kw):
    r = dict.fromkeys(MAIN_COLS, '')
    r.update(ACK_ID=ack, FORM_PLAN_YEAR_BEGIN_DATE='2023-01-01', FORM_TAX_PRD='2023-12-31', PLAN_NAME=f'PLAN {ack}',
             SPONS_DFE_PN=pn, SPONSOR_DFE_NAME=f'SPONSOR {ein}', SPONS_DFE_EIN=ein, SPONS_DFE_LOC_US_STATE='PA',
             TYPE_WELFARE_BNFT_CODE=codes, FUNDING_INSURANCE_IND=funding[0], FUNDING_SEC412_IND=funding[1],
             FUNDING_TRUST_IND=funding[2], FUNDING_GEN_ASSET_IND=funding[3], SCH_A_ATTACHED_IND='1',
             NUM_SCH_A_ATTACHED_CNT='2', FILING_STATUS='FILING_RECEIVED', DATE_RECEIVED='2024-07-01', TOT_PARTCP_BOY_CNT='120')
    r.update(kw); return r


def sch_a_row(ack, ein, pn, carrier, **flags):
    r = dict.fromkeys(SCH_A_COLS, '')
    r.update(ACK_ID=ack, FORM_ID='1', SCH_A_PLAN_NUM=pn, SCH_A_EIN=ein, INS_CARRIER_NAME=carrier, INS_CARRIER_EIN='231234567',
             INS_CARRIER_NAIC_CODE='54763', INS_CONTRACT_NUM='K-1', INS_PRSN_COVERED_EOY_CNT='75',
             INS_POLICY_FROM_DATE='2023-01-01', INS_POLICY_TO_DATE='2023-12-31', INS_BROKER_COMM_TOT_AMT=SECRET_AMOUNT,
             WLFR_PREMIUM_RCVD_AMT=SECRET_AMOUNT, WLFR_CLAIMS_PAID_AMT=SECRET_AMOUNT)
    for k, v in flags.items(): r[k] = v
    return r


def to_csv(cols, rows):
    out = io.StringIO()
    import csv
    w = csv.DictWriter(out, cols, lineterminator='\r\n'); w.writeheader(); w.writerows(rows)
    return out.getvalue().encode()


def zipped(member, data):
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w') as z:
        z.writestr(member, data); z.writestr(member.replace('.csv', '_layout.txt'), b'FIELD_POSITION,FIELD_NAME\n')
    return b.getvalue()


ROOTS = []


class Corpus:
    def __init__(self):
        self.root = tempfile.mkdtemp(dir=os.environ.get('TMPDIR')); ROOTS.append(self.root)
        self.unit = os.path.join(self.root, 'collect', 'S8', 'acq'); os.makedirs(os.path.join(self.unit, 'private'))
        self.recs = []

    def add(self, data, name):
        sha = hashlib.sha256(data).hexdigest(); p = f'private/{name}'
        open(os.path.join(self.unit, p), 'wb').write(data)
        self.recs.append({'schema': 'collect/3', 'artifact': sha, 'url': 'https://example.gov/' + name, 'path': p,
                          'bytes': len(data), 'via': 's-1', 'retrieved_at': '2026-12-11T00:00:00Z'})
        with open(os.path.join(self.unit, 'artifacts.jsonl'), 'w') as f:
            for r in self.recs: f.write(json.dumps(r) + '\n')
        return sha


def form5500_corpus():
    c = Corpus()
    main = [main_row('A1', '111111111', '501', '4A4B4D', TYPE_PLAN_ENTITY_CD='2'),  # health, mixed funding
            main_row('A2', '222222222', '502', '4B4D'),                          # no 4A, but a health Schedule A row
            main_row('A5', '666666666', '501', '4B', PLAN_NAME='LIFE PLAN $25,000'),  # no health at all: skipped
            main_row('A3', '333333333', '501', '4A', funding=('0', '0', '0', '1'), ADMIN_NAME='ACME TPA', ADMIN_EIN='444444444'),
            main_row('A4', '555555555', '501', '4Q4A')]                          # health listed second
    sch_a = [sch_a_row('A1', '111111111', '501', 'INDEPENDENCE HOSPITAL INDEMNITY PLAN', WLFR_BNFT_HEALTH_IND='1', WLFR_BNFT_PPO_IND='1'),
             sch_a_row('A1', '111111111', '501', 'LIFE CO', WLFR_BNFT_LIFE_INSUR_IND='1'),                 # life only: skipped
             sch_a_row('A2', '222222222', '502', 'HEALTH CO', WLFR_BNFT_HEALTH_IND='1', INS_CARRIER_NAIC_CODE='6006'),
             sch_a_row('A3', '999999999', '501', 'STOP LOSS CO', WLFR_BNFT_STOP_LOSS_IND='1', INS_CARRIER_NAIC_CODE='00000',
                       INS_CONTRACT_NUM='$8,670.10', WLFR_TYPE_BNFT_OTH_TEXT='LT-OR $10K'),
             sch_a_row('A5', '666666666', '501', 'LIFE ONLY', WLFR_BNFT_LIFE_INSUR_IND='1')]
    sch_c = []
    for ack, ro, name in (('A3', '1', 'ACME TPA'), ('A3', '2', 'BROKER LLC'), ('A2', '1', 'OTHER')):
        r = dict.fromkeys(SCH_C_COLS, ''); r.update(ACK_ID=ack, ROW_ORDER=ro, PROVIDER_OTHER_NAME=name, PROVIDER_OTHER_EIN='444444444',
                                                   PROVIDER_OTHER_DIRECT_COMP_AMT=SECRET_AMOUNT, PROV_OTHER_TOT_IND_COMP_AMT=SECRET_AMOUNT)
        sch_c.append(r)
    codes = [{'ACK_ID': 'A3', 'ROW_ORDER': '1', 'CODE_ORDER': '2', 'SERVICE_CODE': '64'},
             {'ACK_ID': 'A3', 'ROW_ORDER': '1', 'CODE_ORDER': '1', 'SERVICE_CODE': '13'},
             {'ACK_ID': 'A3', 'ROW_ORDER': '2', 'CODE_ORDER': '1', 'SERVICE_CODE': '60'}]
    shas = [c.add(zipped('f_5500_2023_latest.csv', to_csv(MAIN_COLS, main)), 'main.zip'),
            c.add(zipped('F_SCH_A_2023_latest.csv', to_csv(SCH_A_COLS, sch_a)), 'a.zip'),
            c.add(zipped('F_SCH_C_PART1_ITEM2_2023_latest.csv', to_csv(SCH_C_COLS, sch_c)), 'c.zip'),
            c.add(zipped('F_SCH_C_PART1_ITEM2_CODES_2023_latest.csv',
                         to_csv(['ACK_ID', 'ROW_ORDER', 'CODE_ORDER', 'SERVICE_CODE'], codes)), 'codes.zip')]
    return c, shas


BMF_HEADER = ','.join(registry.BMF_COLUMNS)


def bmf_row(ein, name, sort='', state='PA', aff='3'):
    vals = dict.fromkeys(registry.BMF_COLUMNS, '')
    vals.update(EIN=ein, NAME=name, STREET='1 MAIN ST', CITY='PHILADELPHIA', STATE=state, ZIP='19107-1234', AFFILIATION=aff,
                SUBSECTION='03', NTEE_CD='E22', SORT_NAME=sort, ASSET_AMT=SECRET_AMOUNT, REVENUE_AMT=SECRET_AMOUNT)
    return ','.join(f'"{vals[c]}"' if ',' in vals[c] else vals[c] for c in registry.BMF_COLUMNS)


NPPES = {'result_count': 3, 'results': [
    {'number': 1215097803, 'enumeration_type': 'NPI-2', 'basic': {'organization_name': 'EXAMPLE UNIVERSITY HOSPITAL',
     'organizational_subpart': 'NO', 'status': 'A'}, 'other_names': [{'organization_name': 'EXAMPLE PHARMACY', 'code': '3'}],
     'addresses': [{'address_purpose': 'LOCATION', 'address_1': '111 S 11TH ST', 'city': 'PHILADELPHIA', 'state': 'PA',
                    'postal_code': '191075563'}], 'taxonomies': [{'code': '282N00000X', 'primary': True}]},
    {'number': 1215097804, 'enumeration_type': 'NPI-2', 'basic': {'organization_name': 'BAD CHECK DIGIT'}, 'addresses': []},
    {'number': 1003000126, 'enumeration_type': 'NPI-1', 'basic': {'first_name': 'A', 'last_name': 'B'}, 'addresses': []}]}


def lines(d):
    return [json.loads(x) for x in open(os.path.join(d, 'observations.jsonl'))]


class T(unittest.TestCase):
    def tearDown(self):
        while ROOTS: shutil.rmtree(ROOTS.pop(), ignore_errors=True)

    def run5500(self):
        c, shas = form5500_corpus()
        d = extract.run('form5500', c.root, shas)
        return c, shas, d, lines(d), json.load(open(os.path.join(d, 'RUN.json')))

    def test_health_filings_only(self):
        _, _, _, obs, run = self.run5500()
        pf = [o for o in obs if o['predicate'] == 'plan_filing']
        self.assertEqual(sorted(o['args']['ack_id'] for o in pf), ['A1', 'A2', 'A3', 'A4'])
        a2 = next(o for o in pf if o['args']['ack_id'] == 'A2'); self.assertFalse(a2['typed']['health_code_4a'])
        a1 = next(o for o in pf if o['args']['ack_id'] == 'A1'); self.assertEqual(a1['typed']['plan_entity_code'], '2')
        a3 = next(o for o in pf if o['args']['ack_id'] == 'A3')
        self.assertEqual(a3['typed']['funding'], {'insurance': False, 'sec412': False, 'trust': False, 'general_assets': True})
        self.assertEqual(a3['args']['admin_name'], 'ACME TPA')
        self.assertEqual(a3['normalized']['period'], {'from': '2023-01-01', 'to': '2023-12-31'})
        m = run['coverage'][0]['datasets']['main']
        self.assertEqual((m['rows'], m['filings_emitted'], m['filings_without_4a_but_health_schedule_a']), (5, 4, 1))

    def test_schedule_a_all_rows_on_selected_filings(self):
        _, _, _, obs, run = self.run5500()
        ic = {o['args']['carrier_name']: o for o in obs if o['predicate'] == 'plan_insurance_contract'}
        self.assertEqual(sorted(ic), ['HEALTH CO', 'INDEPENDENCE HOSPITAL INDEMNITY PLAN', 'LIFE CO', 'STOP LOSS CO'])
        self.assertFalse(ic['LIFE CO']['typed']['health_related']); self.assertTrue(ic['STOP LOSS CO']['typed']['health_related'])
        sl = ic['STOP LOSS CO']
        self.assertEqual(sl['typed']['benefits'], ['stop_loss']); self.assertEqual(sl['typed']['persons_covered'], 75)
        self.assertEqual((sl['args']['sponsor_ein'], sl['typed']['plan_mismatch'], sl['typed']['schedule_sponsor_ein']), ('333333333', True, '999999999'))
        self.assertEqual((sl['args']['carrier_naic'], sl['typed']['naic_note']), (None, 'unusable'))
        self.assertEqual((ic['HEALTH CO']['args']['carrier_naic'], ic['HEALTH CO']['typed']['naic_note']), ('06006', 'padded'))

    def test_money_like_text_dropped_and_counted(self):
        _, _, d, obs, run = self.run5500()
        sl = next(o for o in obs if o['args'].get('carrier_name') == 'STOP LOSS CO')
        self.assertIsNone(sl['args']['contract_number']); self.assertIsNone(sl['typed']['other_benefit_text'])
        an = run['coverage'][0]['anomalies']
        self.assertEqual((an['money_like_text_removed:contract_number'], an['money_like_text_removed:other_benefit_text']), (1, 1))
        text = open(os.path.join(d, 'observations.jsonl')).read()
        for bad in ('8,670', '10K', '25,000'): self.assertNotIn(bad, text)

    def test_schedule_c_codes_in_order(self):
        _, _, _, obs, _ = self.run5500()
        sp = sorted((o for o in obs if o['predicate'] == 'plan_service_provider'), key=lambda o: o['locator']['row'])
        self.assertEqual([(o['args']['provider_name'], o['typed']['service_codes'], o['typed']['codes_source']) for o in sp],
                         [('ACME TPA', ['13', '64'], 'codes_file'), ('BROKER LLC', ['60'], 'codes_file'), ('OTHER', [], 'none')])

    def test_never_emits_amounts(self):
        _, _, d, _, _ = self.run5500()
        text = open(os.path.join(d, 'observations.jsonl')).read() + open(os.path.join(d, 'RUN.json')).read()
        self.assertNotIn(SECRET_AMOUNT, text); self.assertNotIn('987654', text)

    def test_claims_recompute(self):
        _, _, _, obs, _ = self.run5500()
        for o in obs:
            self.assertEqual((o['id'], o['claim']), common.V.obs_ids(o, o['artifact']))

    def test_verify_identical_and_detects_tampering(self):
        c, _, d, _, _ = self.run5500()
        self.assertEqual(extract.verify(c.root, d), (True, 'identical'))
        rc = json.load(open(os.path.join(d, 'VERIFIED.json')))
        self.assertEqual(rc['files']['observations.jsonl'], common.file_sha(os.path.join(d, 'observations.jsonl')))
        with open(os.path.join(d, 'observations.jsonl'), 'a') as f: f.write('{}\n')
        self.assertFalse(extract.verify(c.root, d)[0])
        self.assertFalse(os.path.exists(os.path.join(d, 'VERIFIED.json')))  # a failed verify leaves no receipt

    def test_verify_refuses_renamed_folder(self):
        c, _, d, _, _ = self.run5500()
        other = os.path.join(os.path.dirname(d), 'renamed'); os.rename(d, other)
        self.assertEqual(extract.verify(c.root, other), (False, 'folder name differs from run_id'))

    def test_ragged_row_refused(self):
        c = Corpus(); data = to_csv(MAIN_COLS, [main_row('B1', '111111111', '501', '4A')]) + b'B2,2023-01-01\r\n'
        sha = c.add(zipped('f_5500_2023_latest.csv', data), 'main.zip')
        with self.assertRaises(common.ExtractError): list(form5500.extract(c.root, [sha])[1])

    def test_verify_detects_code_change(self):
        c, _, d, _, _ = self.run5500()
        rec = json.load(open(os.path.join(d, 'RUN.json'))); rec['code_sha256'] = '0' * 64
        json.dump(rec, open(os.path.join(d, 'RUN.json'), 'w'))
        self.assertIn('code has changed', extract.verify(c.root, d)[1])

    def test_changed_bytes_refused(self):
        c, shas = form5500_corpus()
        with open(os.path.join(c.unit, 'private', 'main.zip'), 'ab') as f: f.write(b'x')
        with self.assertRaises(common.ExtractError): extract.run('form5500', c.root, shas)

    def test_missing_column_refused(self):
        c = Corpus(); cols = [x for x in MAIN_COLS if x != 'FUNDING_TRUST_IND']
        sha = c.add(zipped('f_5500_2023_latest.csv', to_csv(cols, [])), 'main.zip')
        with self.assertRaises(common.ExtractError): list(form5500.extract(c.root, [sha])[1])

    def test_schedules_need_main_form(self):
        c, shas = form5500_corpus()
        with self.assertRaises(common.ExtractError): list(form5500.extract(c.root, shas[1:])[1])

    def test_unknown_or_duplicate_dataset_refused(self):
        c, shas = form5500_corpus()
        other = c.add(zipped('f_5500_sf_2023_latest.csv', b'ACK_ID\n'), 'sf.zip')
        with self.assertRaises(common.ExtractError): form5500.extract(c.root, shas + [other])
        dup = c.add(zipped('f_5500_2023_latest.csv', to_csv(MAIN_COLS, [])), 'main2.zip')
        with self.assertRaises(common.ExtractError): form5500.extract(c.root, shas + [dup])

    def test_welfare_code_anomaly_counted(self):
        c = Corpus()
        sha = c.add(zipped('f_5500_2023_latest.csv', to_csv(MAIN_COLS, [main_row('B1', '111111111', '501', '4A 4B')])), 'main.zip')
        run, obs = form5500.extract(c.root, [sha]); obs = list(obs)
        self.assertEqual(len(obs), 1); self.assertEqual(run['coverage'][0]['anomalies'].get('welfare_code_format'), 1)

    # registry
    def test_bmf_complete_with_sort_names(self):
        c = Corpus()
        data = '\n'.join([BMF_HEADER, bmf_row('231352651', 'EXAMPLE HEALTH SYSTEM', 'EXAMPLE HEALTH'),
                          bmf_row('12345', 'BAD EIN'), bmf_row('231352652', 'OTHER, INC.', aff='9')]) + '\n'
        sha = c.add(data.encode(), 'eo_pa.csv')
        d = extract.run('registry', c.root, [sha]); obs = lines(d); run = json.load(open(os.path.join(d, 'RUN.json')))
        self.assertEqual([(o['args']['entity_text'], o['typed']['name_kind'], o['typed']['sort_name']) for o in obs],
                         [('EXAMPLE HEALTH SYSTEM', 'legal', 'EXAMPLE HEALTH'), ('OTHER, INC.', 'group_listing', None)])
        self.assertEqual(obs[0]['typed']['state'], 'PA'); self.assertEqual(run['coverage'][0]['states'], ['PA'])
        self.assertTrue(run['coverage'][0]['complete']); self.assertEqual(run['coverage'][0]['anomalies'], {'bad_ein': 1})
        self.assertNotIn('987654', open(os.path.join(d, 'observations.jsonl')).read())
        self.assertEqual(extract.verify(c.root, d), (True, 'identical'))

    def test_nppes_organizations_only_never_complete(self):
        c = Corpus(); sha = c.add(json.dumps(NPPES).encode(), 'q.json')
        d = extract.run('registry', c.root, [sha]); obs = lines(d); run = json.load(open(os.path.join(d, 'RUN.json')))
        self.assertEqual([(o['args']['entity_text'], o['typed']['name_kind']) for o in obs],
                         [('EXAMPLE UNIVERSITY HOSPITAL', 'legal'), ('EXAMPLE PHARMACY', 'other')])
        self.assertEqual(obs[0]['args']['address_text'], '111 S 11TH ST, PHILADELPHIA, PA, 19107')
        self.assertFalse(run['coverage'][0]['complete']); self.assertEqual(run['coverage'][0]['anomalies'], {'bad_npi': 1})

    def test_unknown_registry_format_refused(self):
        c = Corpus(); sha = c.add(b'NAME,EIN\nX,1\n', 'x.csv')
        with self.assertRaises(common.ExtractError): registry.extract(c.root, [sha])

    def test_nppes_error_response_refused(self):
        c = Corpus(); sha = c.add(json.dumps({'Errors': [{'description': 'bad'}]}).encode(), 'e.json')
        with self.assertRaises(common.ExtractError): list(registry.extract(c.root, [sha])[1])


if __name__ == '__main__':
    unittest.main()
