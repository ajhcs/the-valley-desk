"""Form 5500 extractor (source kind S8).

Reads the Department of Labor's yearly "Latest" datasets, as stored zip artifacts:
  F_5500_<year>_Latest.zip                     main form, one row per filing (ACK_ID)
  F_SCH_A_<year>_Latest.zip                    Schedule A insurance contracts
  F_SCH_C_PART1_ITEM2_<year>_Latest.zip        Schedule C service providers
  F_SCH_C_PART1_ITEM2_CODES_<year>_Latest.zip  their service codes
Emits, for welfare filings whose benefit codes include 4A (health), or that carry a Schedule A row with a
health-related benefit flag:
  plan_filing              one per filing
  plan_insurance_contract  every Schedule A row on those filings (the math filters by benefit)
  plan_service_provider    every Schedule C row on those filings, with its service codes
Free text that looks like a dollar amount is dropped and counted.
Never reads a dollar column. Records facts; it does not decide funding (COLLECTION-SPEC.md R7).
"""
import re

from common import ExtractError, V, clean_text, header_index, new_run, observation, open_artifact, zip_csv, corpus_artifacts

NAME = 'form5500'
KINDS = {  # kind: (member pattern, required columns)
    'main': (r'f_5500_(\d{4})_latest\.csv', [
        'ACK_ID', 'FORM_PLAN_YEAR_BEGIN_DATE', 'FORM_TAX_PRD', 'TYPE_PLAN_ENTITY_CD', 'TYPE_DFE_PLAN_ENTITY_CD', 'PLAN_NAME', 'SPONS_DFE_PN', 'SPONSOR_DFE_NAME',
        'SPONS_DFE_DBA_NAME', 'SPONS_DFE_EIN', 'SPONS_DFE_LOC_US_STATE', 'SPONS_DFE_MAIL_US_STATE', 'ADMIN_NAME',
        'ADMIN_EIN', 'TYPE_WELFARE_BNFT_CODE', 'FUNDING_INSURANCE_IND', 'FUNDING_SEC412_IND', 'FUNDING_TRUST_IND',
        'FUNDING_GEN_ASSET_IND', 'BENEFIT_INSURANCE_IND', 'BENEFIT_SEC412_IND', 'BENEFIT_TRUST_IND',
        'BENEFIT_GEN_ASSET_IND', 'SCH_A_ATTACHED_IND', 'SCH_C_ATTACHED_IND',
        'COLLECTIVE_BARGAIN_IND', 'FILING_STATUS', 'DATE_RECEIVED', 'AMENDED_IND', 'FINAL_FILING_IND']),
    'sch_a': (r'f_sch_a_(\d{4})_latest\.csv', [
        'ACK_ID', 'FORM_ID', 'SCH_A_PLAN_YEAR_BEGIN_DATE', 'SCH_A_PLAN_YEAR_END_DATE', 'SCH_A_PLAN_NUM', 'SCH_A_EIN',
        'INS_CARRIER_NAME', 'INS_CARRIER_EIN', 'INS_CARRIER_NAIC_CODE', 'INS_CONTRACT_NUM', 'INS_PRSN_COVERED_EOY_CNT',
        'INS_POLICY_FROM_DATE', 'INS_POLICY_TO_DATE', 'WLFR_BNFT_HEALTH_IND', 'WLFR_BNFT_DENTAL_IND',
        'WLFR_BNFT_VISION_IND', 'WLFR_BNFT_LIFE_INSUR_IND', 'WLFR_BNFT_TEMP_DISAB_IND', 'WLFR_BNFT_LONG_TERM_DISAB_IND',
        'WLFR_BNFT_UNEMP_IND', 'WLFR_BNFT_DRUG_IND', 'WLFR_BNFT_STOP_LOSS_IND', 'WLFR_BNFT_HMO_IND',
        'WLFR_BNFT_PPO_IND', 'WLFR_BNFT_INDEMNITY_IND', 'WLFR_BNFT_OTHER_IND', 'WLFR_TYPE_BNFT_OTH_TEXT']),
    'sch_c': (r'f_sch_c_part1_item2_(\d{4})_latest\.csv', [
        'ACK_ID', 'ROW_ORDER', 'PROVIDER_OTHER_NAME', 'PROVIDER_OTHER_EIN', 'PROVIDER_OTHER_US_STATE',
        'PROVIDER_OTHER_SRVC_CODES', 'PROVIDER_OTHER_RELATION']),
    'codes': (r'f_sch_c_part1_item2_codes_(\d{4})_latest\.csv', ['ACK_ID', 'ROW_ORDER', 'CODE_ORDER', 'SERVICE_CODE']),
}
BENEFITS = {'WLFR_BNFT_HEALTH_IND': 'health', 'WLFR_BNFT_DENTAL_IND': 'dental', 'WLFR_BNFT_VISION_IND': 'vision',
            'WLFR_BNFT_LIFE_INSUR_IND': 'life', 'WLFR_BNFT_TEMP_DISAB_IND': 'temp_disability',
            'WLFR_BNFT_LONG_TERM_DISAB_IND': 'long_term_disability', 'WLFR_BNFT_UNEMP_IND': 'unemployment',
            'WLFR_BNFT_DRUG_IND': 'drug', 'WLFR_BNFT_STOP_LOSS_IND': 'stop_loss', 'WLFR_BNFT_HMO_IND': 'hmo',
            'WLFR_BNFT_PPO_IND': 'ppo', 'WLFR_BNFT_INDEMNITY_IND': 'indemnity', 'WLFR_BNFT_OTHER_IND': 'other'}
HEALTH_RELATED = {'health', 'drug', 'stop_loss', 'hmo', 'ppo', 'indemnity'}
FUNDING = {'insurance': 'INSURANCE', 'sec412': 'SEC412', 'trust': 'TRUST', 'general_assets': 'GEN_ASSET'}


def flag(v, anomalies, what):
    v = v.strip()
    if v == '1': return True
    if v == '0': return False
    if v == '': return None
    anomalies[what] = anomalies.get(what, 0) + 1
    return None


def iso(v, anomalies, what):
    v = v.strip()
    if not v: return None
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', v):
        anomalies[what] = anomalies.get(what, 0) + 1; return None
    try:
        return V.norm_date(v)
    except ValueError:
        anomalies[what] = anomalies.get(what, 0) + 1; return None


def ein(v):
    v = v.strip()
    return v if re.fullmatch(r'\d{9}', v) else (v or None)


def welfare_codes(v, anomalies):
    v = v.strip().upper()
    if not re.fullmatch(r'(?:[0-9][A-Z])*', v):
        anomalies['welfare_code_format'] = anomalies.get('welfare_code_format', 0) + 1
        return re.findall(r'[0-9][A-Z]', v)
    return [v[i:i + 2] for i in range(0, len(v), 2)]


def classify(root, shas, arts):
    """Which dataset each artifact is, from the zip member names (never from the agent's labels)."""
    import zipfile
    found = {}
    for sha in shas:
        p, _ = open_artifact(root, sha, arts)
        if not zipfile.is_zipfile(p):
            raise ExtractError(f'artifact {sha[:12]} is not a zip file')
        names = [n.lower() for n in zipfile.ZipFile(p).namelist()]
        hits = [(k, m.group(1)) for k, (pat, _) in KINDS.items() for n in names for m in [re.fullmatch(pat, n)] if m]
        if len(hits) != 1:
            raise ExtractError(f'artifact {sha[:12]} is not exactly one known Form 5500 dataset: {hits}')
        key = hits[0]
        if key in found:
            raise ExtractError(f'two artifacts for dataset {key}')
        found[key] = (sha, p)
    return found


def naic(v, anomalies):
    """Five-digit NAIC code, or None. A code that lost a leading zero is padded and flagged."""
    v = v.strip()
    if re.fullmatch(r'\d{5}', v) and v != '00000':
        return v, None
    if re.fullmatch(r'\d{1,4}', v) and int(v) > 0:
        anomalies['naic_padded'] = anomalies.get('naic_padded', 0) + 1
        return v.zfill(5), 'padded'
    if v:
        anomalies['naic_unusable'] = anomalies.get('naic_unusable', 0) + 1
    return None, ('unusable' if v else None)


def extract(root, shas):
    arts = corpus_artifacts(root)
    found = classify(root, shas, arts)
    run = new_run(NAME, __file__, shas)
    years = sorted({y for (_, y) in found})

    def rows(kind, year):
        sha, p = found[(kind, year)]
        member, rd = zip_csv(p, KINDS[kind][0]); header = next(rd); ix = header_index(header, KINDS[kind][1], member)
        for row_no, row in enumerate(rd, 1):
            if len(row) != len(header):
                raise ExtractError(f'{member} row {row_no}: {len(row)} fields, header has {len(header)}')
            yield sha, member, row_no, (lambda c, row=row: row[ix[c]])

    def gen():
        for year in years:
            if ('main', year) not in found:
                raise ExtractError(f'{year}: the main form dataset is required to join schedules')
            anomalies, cov = {}, {'dataset_release': year, 'datasets': {}}
            # pass 1: filings that carry a health-related Schedule A row, whatever their benefit codes
            health_a = set()
            if ('sch_a', year) in found:
                for _, _, _, g in rows('sch_a', year):
                    if HEALTH_RELATED & {v for c, v in BENEFITS.items() if g(c).strip() == '1'}:
                        health_a.add(g('ACK_ID'))
            # pass 2: the filings
            selected, n, via_a, plan_years = {}, 0, 0, {}
            for sha, member, row_no, g in rows('main', year):
                n += 1
                codes = welfare_codes(g('TYPE_WELFARE_BNFT_CODE'), anomalies)
                ack = g('ACK_ID')
                if '4A' not in codes and ack not in health_a:
                    continue
                if '4A' not in codes:
                    via_a += 1
                begin = iso(g('FORM_PLAN_YEAR_BEGIN_DATE'), anomalies, 'plan_year_begin')
                end = iso(g('FORM_TAX_PRD'), anomalies, 'plan_year_end')
                if begin: plan_years[begin[:4]] = plan_years.get(begin[:4], 0) + 1
                key = {'sponsor_ein': ein(g('SPONS_DFE_EIN')), 'plan_number': g('SPONS_DFE_PN').strip(), 'plan_year_begin': begin}
                selected[ack] = (key, '4A' in codes)
                args = dict(key, plan_name=clean_text(g('PLAN_NAME'), anomalies, 'plan_name'),
                            sponsor_name=clean_text(g('SPONSOR_DFE_NAME'), anomalies, 'sponsor_name'),
                            sponsor_dba=clean_text(g('SPONS_DFE_DBA_NAME'), anomalies, 'sponsor_dba'), ack_id=ack,
                            admin_name=clean_text(g('ADMIN_NAME'), anomalies, 'admin_name'), admin_ein=ein(g('ADMIN_EIN')))
                typed = {'welfare_codes': codes, 'health_code_4a': '4A' in codes,
                         'plan_entity_code': g('TYPE_PLAN_ENTITY_CD').strip() or None,
                         'dfe_entity_code': g('TYPE_DFE_PLAN_ENTITY_CD').strip() or None,
                         'funding': {k: flag(g(f'FUNDING_{c}_IND'), anomalies, 'funding_flag') for k, c in FUNDING.items()},
                         'benefit_arrangement': {k: flag(g(f'BENEFIT_{c}_IND'), anomalies, 'benefit_flag') for k, c in FUNDING.items()},
                         'schedule_a_attached': flag(g('SCH_A_ATTACHED_IND'), anomalies, 'sch_a_flag'),
                         'schedule_c_attached': flag(g('SCH_C_ATTACHED_IND'), anomalies, 'sch_c_flag'),
                         'collective_bargaining': flag(g('COLLECTIVE_BARGAIN_IND'), anomalies, 'cb_flag'),
                         'amended': flag(g('AMENDED_IND'), anomalies, 'amended_flag'),
                         'final_filing': flag(g('FINAL_FILING_IND'), anomalies, 'final_flag'),
                         'sponsor_state': (g('SPONS_DFE_LOC_US_STATE') or g('SPONS_DFE_MAIL_US_STATE')).strip() or None,
                         'filing_status': g('FILING_STATUS').strip(),
                         'date_received': iso(g('DATE_RECEIVED'), anomalies, 'date_received')}
                yield observation(run, 'plan_filing', sha, {'kind': 'csv_row', 'member': member, 'row': row_no, 'key': {'ACK_ID': ack}},
                                  args, typed, {'from': begin, 'to': end} if begin and end else None)
            cov['datasets']['main'] = {'artifact': found[('main', year)][0], 'rows': n, 'filings_emitted': len(selected),
                                       'filings_without_4a_but_health_schedule_a': via_a, 'plan_years': dict(sorted(plan_years.items()))}

            if ('sch_a', year) in found:
                n = k = blank = 0
                for sha, member, row_no, g in rows('sch_a', year):
                    n += 1
                    sel = selected.get(g('ACK_ID'))
                    if sel is None:
                        continue
                    key, has4a = sel
                    benefits = sorted(v for c, v in BENEFITS.items() if flag(g(c), anomalies, 'benefit_flag'))
                    if not benefits: blank += 1
                    k += 1
                    own = (ein(g('SCH_A_EIN')), g('SCH_A_PLAN_NUM').strip())
                    mismatch = own != (key['sponsor_ein'], key['plan_number'])
                    if mismatch:
                        anomalies['sch_a_plan_mismatch'] = anomalies.get('sch_a_plan_mismatch', 0) + 1
                    code, code_note = naic(g('INS_CARRIER_NAIC_CODE'), anomalies)
                    cnt = g('INS_PRSN_COVERED_EOY_CNT').strip()
                    args = dict(key, ack_id=g('ACK_ID'), form_id=g('FORM_ID').strip(),
                                carrier_name=clean_text(g('INS_CARRIER_NAME'), anomalies, 'carrier_name'),
                                carrier_ein=ein(g('INS_CARRIER_EIN')), carrier_naic=code,
                                contract_number=clean_text(g('INS_CONTRACT_NUM'), anomalies, 'contract_number'))
                    typed = {'benefits': benefits, 'health_related': bool(HEALTH_RELATED & set(benefits)),
                             'other_benefit_text': clean_text(g('WLFR_TYPE_BNFT_OTH_TEXT'), anomalies, 'other_benefit_text'),
                             'persons_covered': int(cnt) if cnt.isdigit() else None, 'naic_note': code_note,
                             'filing_health_code_4a': has4a, 'plan_mismatch': mismatch,
                             'schedule_sponsor_ein': own[0] if mismatch else None, 'schedule_plan_number': own[1] if mismatch else None}
                    pf = iso(g('INS_POLICY_FROM_DATE'), anomalies, 'policy_from'); pt = iso(g('INS_POLICY_TO_DATE'), anomalies, 'policy_to')
                    yield observation(run, 'plan_insurance_contract', sha,
                                      {'kind': 'csv_row', 'member': member, 'row': row_no,
                                       'key': {'ACK_ID': g('ACK_ID'), 'FORM_ID': g('FORM_ID').strip()}},
                                      args, typed, {'from': pf, 'to': pt} if pf and pt else None)
                cov['datasets']['sch_a'] = {'artifact': found[('sch_a', year)][0], 'rows': n, 'contracts_emitted': k,
                                            'contracts_with_no_benefit_flag': blank}

            if ('sch_c', year) in found:
                codes = {}
                if ('codes', year) in found:
                    for _, _, _, g in rows('codes', year):
                        if g('ACK_ID') in selected:
                            co = g('CODE_ORDER').strip()
                            codes.setdefault((g('ACK_ID'), g('ROW_ORDER').strip()), []).append((int(co) if co.isdigit() else 0, g('SERVICE_CODE').strip()))
                    cov['datasets']['codes'] = {'artifact': found[('codes', year)][0]}
                n = k = none = 0
                for sha, member, row_no, g in rows('sch_c', year):
                    n += 1
                    sel = selected.get(g('ACK_ID'))
                    if sel is None:
                        continue
                    key, has4a = sel
                    k += 1
                    sc = [c for _, c in sorted(codes.get((g('ACK_ID'), g('ROW_ORDER').strip()), []))]
                    source = 'codes_file' if sc else None
                    if not sc and g('PROVIDER_OTHER_SRVC_CODES').strip():
                        sc = re.findall(r'\d{2}', g('PROVIDER_OTHER_SRVC_CODES')); source = 'row_text'
                    if not sc: none += 1
                    args = dict(key, ack_id=g('ACK_ID'), row_order=g('ROW_ORDER').strip(),
                                provider_name=clean_text(g('PROVIDER_OTHER_NAME'), anomalies, 'provider_name'),
                                provider_ein=ein(g('PROVIDER_OTHER_EIN')))
                    typed = {'service_codes': sc, 'codes_source': source or 'none', 'filing_health_code_4a': has4a,
                             'relation': clean_text(g('PROVIDER_OTHER_RELATION'), anomalies, 'relation'),
                             'provider_state': g('PROVIDER_OTHER_US_STATE').strip() or None}
                    yield observation(run, 'plan_service_provider', sha,
                                      {'kind': 'csv_row', 'member': member, 'row': row_no,
                                       'key': {'ACK_ID': g('ACK_ID'), 'ROW_ORDER': g('ROW_ORDER').strip()}}, args, typed)
                cov['datasets']['sch_c'] = {'artifact': found[('sch_c', year)][0], 'rows': n, 'providers_emitted': k,
                                            'providers_with_no_codes': none}
            cov['anomalies'] = dict(sorted(anomalies.items()))
            cov['complete'] = False
            cov['note'] = ('Filings in this release only, for the plan years listed. Small plans (exempt, or on Form 5500-SF, '
                           'not read here), late filers and plans funded from general assets that file no Schedule C are '
                           'missing, so absence means nothing. Across releases, use the latest date_received per plan year.')
            run['coverage'].append(cov)
    return run, gen()
