"""Project every CMS inpatient-rehabilitation (IRF) or long-term care hospital (LTCH) provider row
for reviewed local CCNs. One record per CMS source row; ids keep the `<track>:<ccn>:<measure_code>` form.

Shared by the irf and ltch projections. Standard library only.
"""
import datetime
import hashlib
import json
from pathlib import Path
import re

ROSTER = Path(__file__).resolve().parents[2] / 'hospital-coverage' / 'roster'
NUMBER = re.compile(r'-?\d[\d,]*(?:\.\d+)?\Z')
# Component suffix -> (what the number is, unit) from the IRF QRP data dictionary (Sept 2026), Table 9.
SUFFIXES = [  # longest first
    ('PPR_PD_RSRR_97_5', 'upper limit of the 95% interval on the risk-standardized rate', 'percent'),
    ('PPR_PD_RSRR_2_5', 'lower limit of the 95% interval on the risk-standardized rate', 'percent'),
    ('PPR_WI_RSRR_97_5', 'upper limit of the 95% interval on the risk-standardized rate', 'percent'),
    ('PPR_WI_RSRR_2_5', 'lower limit of the 95% interval on the risk-standardized rate', 'percent'),
    ('DTC_RS_RATE_97_5', 'upper limit of the 95% interval on the risk-standardized rate', 'percent'),
    ('DTC_RS_RATE_2_5', 'lower limit of the 95% interval on the risk-standardized rate', 'percent'),
    ('PPR_PD_RSRR', 'risk-standardized potentially preventable readmission rate', 'percent'),
    ('PPR_WI_RSRR', 'risk-standardized potentially preventable readmission rate', 'percent'),
    ('DTC_RS_RATE', 'risk-standardized discharge-to-community rate', 'percent'),
    ('PPR_PD_OBS_RATE', 'unadjusted potentially preventable readmission rate', 'percent'),
    ('PPR_WI_OBS_RATE', 'unadjusted potentially preventable readmission rate', 'percent'),
    ('DTC_OBS_RATE', 'observed discharge-to-community rate', 'percent'),
    ('PPR_PD_OBS_READM', 'number of potentially preventable readmissions', 'stays'),
    ('PPR_WI_OBS_READM', 'number of potentially preventable readmissions', 'stays'),
    ('PPR_PD_VOLUME', 'number of eligible stays', 'stays'),
    ('PPR_WI_VOLUME', 'number of eligible stays', 'stays'),
    ('DTC_VOLUME', 'number of eligible stays', 'stays'),
    ('DTC_NUMBER', 'observed number of discharges to community', 'stays'),
    ('PPR_PD_COMP_PERF', 'comparative performance category', None),
    ('PPR_WI_COMP_PERF', 'comparative performance category', None),
    ('DTC_COMP_PERF', 'comparative performance category', None),
    ('COMP_PERF', 'comparative performance category', None),
    ('CI_LOWER', 'lower limit of the 95% interval on the standardized infection ratio', 'ratio'),
    ('CI_UPPER', 'upper limit of the 95% interval on the standardized infection ratio', 'ratio'),
    ('DOPC_DAYS', 'device or patient days', 'days'),
    ('ELIGCASES', 'predicted number of infections', 'infections'),
    ('SIR', 'standardized infection ratio (reported / predicted)', 'ratio'),
    ('MSPB_SCORE', 'Medicare Spending Per Beneficiary score', 'ratio'),
    ('MSPB_NUMB', 'number of eligible episodes', 'episodes'),
    ('ADJ_CHG_MOBL_SCORE', 'risk-adjusted change in mobility score', 'points'),
    ('OBS_CHG_MOBL_SCORE', 'observed change in mobility score', 'points'),
    ('ADJ_RATE', 'risk-adjusted rate', 'percent'),
    ('OBS_RATE', 'observed facility rate', 'percent'),
    ('NUMERATOR', 'numerator', 'count'),
    ('DENOMINATOR', 'denominator', 'count'),
]
# Which component is the count a family's figures rest on (IRF dictionary wording).
COUNT_SUFFIX = ['DENOMINATOR', 'PPR_PD_VOLUME', 'PPR_WI_VOLUME', 'DTC_VOLUME', 'MSPB_NUMB', 'DOPC_DAYS']


def iso(text):
    return datetime.datetime.strptime(text, '%m/%d/%Y').date().isoformat() if text and text != '-' else None


def split(code):
    for suffix, meaning, unit in SUFFIXES:
        if code.endswith('_' + suffix):
            return code[: -len(suffix) - 1], suffix, meaning, unit
    # Several LTCH codes end in a condition marker (_C1, _C2): split it off and retry.
    m = re.fullmatch(r'(.*)_(C\d)', code)
    if m:
        family, suffix, meaning, unit = split(m[1])
        return family + '_' + m[2], suffix, meaning, unit
    raise ValueError('Unknown CMS component ' + code)


def load(cache, folder):
    rows = []
    for pin in json.loads((folder / 'inputs.json').read_text()):
        raw = (cache / pin['file']).read_bytes()
        if hashlib.sha256(raw).hexdigest() != pin['sha256']:
            raise ValueError('source snapshot hash mismatch')
        data = json.loads(raw)
        if len(data['results']) != data['count']:
            raise ValueError('incomplete source snapshot')
        rows.extend(data['results'])
    return rows


def project_all(cache, folder, sites, *, program, dataset, kind, labels, release, dictionary_url, label_note):
    roster = {r['site_id']: r for r in map(json.loads, (ROSTER / 'sites.jsonl').read_text().splitlines())}
    ids = {(r['identifier'], r['site_id']) for r in map(json.loads, (ROSTER / 'identities.jsonl').read_text().splitlines())
           if r['namespace'] == 'cms-ccn' and r['relationship'] == 'reporting-facility'}
    rows = load(cache, folder)
    by_ccn = {}
    for r in rows:
        by_ccn.setdefault(r['cms_certification_number_ccn'], {})[r['measure_code']] = r
    out = []
    for ccn, (site, county) in sites.items():
        if (ccn, site) not in ids or roster[site]['county_fips'] != county:
            raise ValueError('Unverified CMS provider or county ' + ccn)
        own = by_ccn.get(ccn)
        if not own:
            raise ValueError('No CMS rows for ' + ccn)
        for code, r in sorted(own.items()):
            family, suffix, meaning, unit = split(code)
            score = r['score']
            number = NUMBER.fullmatch(score) is not None
            value = (float(score.replace(',', '')) if '.' in score else int(score.replace(',', ''))) if number else None
            category = score if (suffix.endswith('COMP_PERF') and score not in ('-', '')) else None
            if not number and not category:
                status = 'unavailable'
            else:
                status = 'reported'
            count = None
            for cs in COUNT_SUFFIX:
                mk = re.fullmatch(r'(.*)_(C\d)', family)
                other = own.get(f'{mk[1]}_{cs}_{mk[2]}' if mk else f'{family}_{cs}')
                if other is not None and NUMBER.fullmatch(other['score']):
                    count = {'source_column': other['measure_code'], 'value': int(other['score'].replace(',', '')),
                             'meaning': split(other['measure_code'])[2]}
                    break
            # PPR / DTC families name their volume with a prefix inside the code.
            if count is None:
                for cs in ('PPR_PD_VOLUME', 'PPR_WI_VOLUME', 'DTC_VOLUME'):
                    other = own.get(f'{family}_{cs}')
                    if other and NUMBER.fullmatch(other['score']):
                        count = {'source_column': other['measure_code'], 'value': int(other['score'].replace(',', '')),
                                 'meaning': 'number of eligible stays'}
                        break
            footnote = None if r['footnote'] in ('-', '') else r['footnote']
            fields = {
                'facility_id': ccn, 'facility_name_as_reported': r['provider_name'],
                'address_as_reported': r['address_line_1'], 'city_as_reported': r['citytown'],
                'measure_id': code, 'measure_family': family,
                'measure_label': labels.get(family) or f'{label_note} ({family})',
                'component': meaning, 'value': value, 'source_value': score, 'unit': unit,
                'performance_category': category, 'count': count, 'footnote': footnote,
                'publisher_release': release, 'source_details': r, 'dictionary_url': dictionary_url,
            }
            out.append(dict(
                id=f'hospital-quality-{program}:{ccn}:{code}', source_id=f'cms-{program}-quality-2026-09',
                subject_id='facility:' + ccn, subject_type='facility', record_type=kind,
                period_start=iso(r['start_date']), period_end=iso(r['end_date']), county_fips=county,
                status=status, source_record_id=f'{ccn}|{code}',
                source_url=f'https://data.cms.gov/provider-data/dataset/{dataset}',
                source_locator=f'CMS {dataset} {ccn} / {code}', fields=fields))
    return out
