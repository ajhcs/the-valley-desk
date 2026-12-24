"""Rebuild the nine-county quality snapshot from pinned CMS files.

Pass an external cache directory. Missing files download from CMS. Every cached
file must match the reviewed digest before records or source metadata are written.
"""
import argparse
import csv
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
from shutil import copyfileobj
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
COUNTIES = {
    ('PA', 'BUCKS'): '42017', ('PA', 'CHESTER'): '42029', ('PA', 'DELAWARE'): '42045',
    ('PA', 'MONTGOMERY'): '42091', ('PA', 'PHILADELPHIA'): '42101', ('NJ', 'BURLINGTON'): '34005',
    ('NJ', 'CAMDEN'): '34007', ('NJ', 'GLOUCESTER'): '34015', ('NJ', 'MERCER'): '34021',
}
ROSTER = HERE.parents[1] / 'hospital-coverage' / 'roster'


def roster_counties():
    """County of each CMS provider's reporting hospital in the reviewed local roster.

    CMS files carry a mailing county that can differ from the hospital's real one (Inspira Mullica
    Hill is still filed under Salem County, Bryn Mawr Hospital's payment rows under Delaware County).
    The roster is the reviewed source; CMS's county is kept apart as `county_as_reported`.
    """
    sites = {r['site_id']: r for r in map(json.loads, (ROSTER / 'sites.jsonl').read_text().splitlines())}
    found = {}
    for line in (ROSTER / 'identities.jsonl').read_text().splitlines():
        item = json.loads(line)
        if item['namespace'] == 'cms-ccn' and item['relationship'] == 'reporting-facility':
            county = sites[item['site_id']]['county_fips']
            if county in set(COUNTIES.values()):
                found.setdefault(item['identifier'], set()).add(county)
    return {ccn: next(iter(c)) for ccn, c in found.items() if len(c) == 1}


ROSTER_COUNTY = roster_counties()
REGISTRY = 'overall-stars'
PARTITIONS = {'cms-hospital-timely-care-2026-11', 'cms-hospital-readmissions-2026-11'}
VBP = 'value-purchasing'
FOOTNOTES = 'https://data.cms.gov/provider-data/dataset/y9us-9xdf'
REUSE = 'https://data.cms.gov/about'
META = 'https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/'
NUMERIC = re.compile(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)\Z')
MISSING = {'', 'Not Available', 'Not Applicable', 'Too Few to Report', 'N/A'}


# CMS hospital measure definitions:
# https://data.cms.gov/provider-data/topics/hospitals/measures-and-current-data-collection-periods
# https://data.cms.gov/provider-data/topics/hospitals/timely-effective-care
# The public reporting guide specifies the safety measure scale on pp. 11–12:
# https://www.qualityreportingcenter.com/globalassets/2026/11/iqr/pr_january-2027-combined-public-reporting-preview-help-guide_vfinal_508.pdf
PERCENT_TIMELY = {
    'IMM_3', 'IP_ExRad', 'MCS', 'MCS_Malnutrition_Diagnosis_Documented', 'MCS_Malnutrition_Screening',
    'MCS_Nutrition_Assessment', 'MCS_Nutrition_Care_Plan', 'OP_22', 'OP_23', 'OP_29', 'OP_31', 'OP_40',
    'SAFE_USE_OF_OPIOIDS', 'SEP_1', 'SEP_SH_3HR', 'SEP_SH_6HR', 'SEV_SEP_3HR', 'SEV_SEP_6HR',
    'STK_02', 'STK_03', 'STK_05', 'VTE_1', 'VTE_2',
}
TIMELY_UNITS = {
    **dict.fromkeys(PERCENT_TIMELY, 'percent'),
    **dict.fromkeys(('OP_18a', 'OP_18b', 'OP_18c', 'OP_18d'), 'minutes'),
    'AFH': 'points (0–5)', 'PSSM': 'points (0–5)', 'EDV': 'category', 'HH_HYPER': 'ratio',
    # CMS calls these proportions but does not state the numeric scale in this
    # CSV. Preserve each published score without a conversion or unit assertion.
    'HH_AKI': None, 'HH_HYPO': None, 'HH_ORAE': None, 'HH_PI': None,
}
HCAHPS_PERCENT_EXCEPTIONS = {
    'H_HSP_RATING_9_10', 'H_HSP_RATING_7_8', 'H_HSP_RATING_0_6',
    'H_RECMND_DY', 'H_RECMND_PY', 'H_RECMND_DN',
}


def verified_file(spec, cache):
    path = cache / spec['cache_file']
    if not path.exists():
        with NamedTemporaryFile(dir=cache, delete=False) as temporary:
            candidate = Path(temporary.name)
        try:
            with urlopen(spec['url'], timeout=120) as response, candidate.open('wb') as stream:
                copyfileobj(response, stream)
            verify(candidate, spec)
            candidate.replace(path)
        finally:
            candidate.unlink(missing_ok=True)
    else:
        verify(path, spec)
    return path


def verify(path, spec):
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != spec['sha256']:
            raise ValueError(f'Unreviewed source bytes in {path}')


def csv_rows(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream)


def measured(raw):
    if raw in MISSING or raw.startswith('Not Applicable ('):
        return None
    if NUMERIC.fullmatch(raw):
        return float(raw) if '.' in raw else int(raw)
    return raw


def status(value, raw, footnotes):
    if value is not None:
        return 'reported'
    if raw == 'Too Few to Report' or set(footnotes) & {'1', '4', '15'}:
        return 'suppressed'
    return 'unavailable'


def date_of(raw):
    return datetime.strptime(raw, '%m/%d/%Y').date().isoformat()


def fiscal_period(year):
    return f'{int(year) - 1}-10-01', f'{year}-09-30'


def project_measure(key, row):
    """Return source ID and caption, result column/unit, qualifier columns, and notes."""
    if key == REGISTRY:
        return ('hospital-overall-rating', 'Overall hospital quality star rating', 'Hospital overall rating',
                'stars', ['Hospital Type', 'Emergency Services', 'Meets criteria for birthing friendly designation'],
                'Hospital overall rating footnote')
    if key == 'patient-experience':
        code = row['HCAHPS Measure ID']
        if code.endswith('STAR_RATING'):
            column, unit, note = 'Patient Survey Star Rating', 'stars', 'Patient Survey Star Rating Footnote'
        elif code.endswith('LINEAR_SCORE'):
            column, unit, note = 'HCAHPS Linear Mean Value', 'linear mean score', None
        elif code.endswith('_P') or code in HCAHPS_PERCENT_EXCEPTIONS:
            column, unit, note = 'HCAHPS Answer Percent', 'percent', 'HCAHPS Answer Percent Footnote'
        else:
            raise ValueError(f'Unknown HCAHPS response type: {code}')
        extras = ['HCAHPS Question', 'Number of Completed Surveys',
                  'Number of Completed Surveys Footnote', 'Survey Response Rate Percent', 'Survey Response Rate Percent Footnote']
        return code, row['HCAHPS Answer Description'], column, unit, extras, note
    if key == 'acquired-conditions':
        return ('total-hac-score', 'Total HAC Score', 'Total HAC Score', 'score',
                ['Fiscal Year', 'Payment Reduction', 'Payment Reduction Footnote', 'PSI 90 Start Date', 'PSI 90 End Date',
                 'HAI Measures Start Date', 'HAI Measures End Date'], 'Total HAC Score Footnote')
    if key == VBP:
        domains = [col for col in row if col.endswith('Domain Score')]
        return 'total-performance-score', 'Total Performance Score', 'Total Performance Score', 'score', ['Fiscal Year', *domains], None
    if key == 'excess-readmissions':
        return (row['Measure Name'], row['Measure Name'], 'Excess Readmission Ratio', 'ratio',
                ['Number of Discharges', 'Predicted Readmission Rate', 'Expected Readmission Rate', 'Number of Readmissions'], 'Footnote')
    code = row['Measure ID']
    if key == 'unplanned-visits':
        # Units: CMS's dictionary states readmission rates as percentages and EDAC as days per 100
        # discharges. The three outpatient measures (OP_32, OP_35, OP_36) have no unit in the CSV.
        unit = ('percent' if code.startswith(('READM_30', 'Hybrid_HWR')) else
                'days per 100 discharges' if code.startswith('EDAC_30') else None)
        extras = ['Compared to National', 'Denominator', 'Lower Estimate', 'Higher Estimate',
                  'Number of Patients', 'Number of Patients Returned']
        return code, row['Measure Name'], 'Score', unit, extras, 'Footnote'
    if key == 'timely-care':
        unit = TIMELY_UNITS[code]
        extras = ['Condition', 'Sample']
    elif key == 'maternal-health':
        unit = {'PC_02': 'percent', 'PC_07a': 'per 10,000 delivery hospitalizations',
                'PC_07b': 'per 10,000 delivery hospitalizations', 'SM_7': 'response'}[code]
        extras = ['Category', 'Sample']
    else:
        if key != 'complications-deaths':
            raise ValueError(f'Unexpected dataset {key}')
        if code.startswith('MORT_30') or code in {'COMP_HIP_KNEE', 'Hybrid_HWM'}:
            unit = 'percent'
        elif code == 'PSI_90':
            unit = 'composite score'
        elif code.startswith('PSI_') or code == 'ISCMR':
            unit = 'per 1,000 eligible discharges'
        else:
            raise ValueError(f'Unknown complication/death measure: {code}')
        extras = ['Compared to National', 'Denominator', 'Lower Estimate', 'Higher Estimate']
    # CMS CSVs omit a unit column for these multi-measure files. Leave units
    # unspecified where the source measure definition has not been mapped.
    return code, row['Measure Name'], 'Score', unit, extras, 'Footnote'


def county_sources(specs, paths):
    spec_for = {spec['key']: spec for spec in specs}
    by_id = {}
    # FY2026 program scores carry contemporaneous county fields for payment-program
    # rows; the general registry supplies additional hospitals omitted by VBP.
    for key in [REGISTRY, VBP]:
        spec = spec_for[key]
        for row in csv_rows(paths[spec['source_id']]):
            by_id[(key, row['Facility ID'])] = (row, spec['url'])
    return by_id


def geography(row, registry, preferred):
    if 'County/Parish' in row:
        return row, None
    fid = row['Facility ID']
    for key in (preferred, REGISTRY, VBP):
        match = registry.get((key, fid))
        if match:
            if 'State' in row and row['State'] != match[0]['State']:
                raise ValueError(f'CMS facility state mismatch for {fid}')
            return match
    if row.get('State') in ('PA', 'NJ') or fid.startswith(('31', '39')):
        raise ValueError(f'Unresolved county for CMS facility {fid}')
    return None, None


MEDICARE_DISCHARGES = 'eligible Medicare discharges (CMS: "Eligible [Medicare] Discharges")'
COUNTS = {
    # key: (source column, what CMS counts)
    'patient-experience': ('Number of Completed Surveys', 'completed surveys'),
    'timely-care': ('Sample', 'cases in the sample'),
    'maternal-health': ('Sample', 'cases in the sample'),
    'excess-readmissions': ('Number of Discharges', 'discharges'),
}


def count_of(key, code, row):
    """The number of patients, discharges or surveys a figure rests on, with Medicare's wording."""
    if key in ('complications-deaths', 'unplanned-visits'):
        column = 'Denominator'
        medicare = code.startswith(('MORT_30', 'READM_30', 'EDAC_30', 'PSI_', 'Hybrid_')) or code in {'COMP_HIP_KNEE', 'ISCMR'}
        meaning = MEDICARE_DISCHARGES if medicare and code != 'PSI_90' else 'eligible cases (CMS: Denominator)'
    elif key in COUNTS:
        column, meaning = COUNTS[key]
    else:
        return None
    raw = (row.get(column) or '').strip()
    value = measured(raw)
    out = {'source_column': column, 'meaning': meaning, 'value': value if isinstance(value, int) else None}
    if value is None or not isinstance(value, int):
        out['as_reported'] = raw or 'blank'
    return out


def make_record(spec, row, geo, county, joined_url, measure, period, locator=None):
    measure_id, label, column, unit, qualifiers, footnote_column = measure
    raw = row[column]
    value = measured(raw)
    notes = [s.strip() for s in row[footnote_column].split(',') if s.strip()] if footnote_column else []
    fid = row['Facility ID']
    note_from = footnote_column
    if value is None and not notes and spec['key'] == 'patient-experience':
        # CMS puts the reason for a withheld HCAHPS result on the survey-count columns
        # (for the 12 hospitals outside the IQR/OQR programs, footnote 19) rather than the result's own.
        for column in ('Number of Completed Surveys Footnote', 'Survey Response Rate Percent Footnote'):
            notes = [n.strip() for n in row[column].split(',') if n.strip()]
            if notes:
                note_from = column
                break
    fields = {
        'facility_id': fid, 'facility_name_as_reported': row.get('Facility Name') or geo['Facility Name'],
        'state_as_reported': geo['State'], 'county_as_reported': geo['County/Parish'],
        'measure_id': measure_id, 'measure_label': label, 'source_column': column, 'value': value, 'unit': unit,
    }
    if raw != '' and (value is None or len(raw) > 12 and NUMERIC.fullmatch(raw)):
        fields['source_value'] = raw
    if value is None and raw and raw not in ('Not Available', 'Not Applicable', 'Too Few to Report', 'N/A'):
        fields['reason_not_reported'] = raw  # CMS gave the reason in words in the value cell
    if notes:
        fields['footnotes'] = notes
        fields['footnote_crosswalk_url'] = FOOTNOTES
        if note_from != footnote_column:
            fields['footnote_column'] = note_from
    count = count_of(spec['key'], measure_id, row)
    if count:
        fields['count'] = count
    if spec['key'] == REGISTRY:
        fields['emergency_services'] = {'Yes': 'yes', 'No': 'no'}.get(row.get('Emergency Services', ''), 'not stated')
    if qualifiers:
        # Preserve qualified source values and secondary-field footnotes verbatim.
        fields['source_details'] = {col: row[col] or None for col in qualifiers}
    if joined_url:
        fields['facility_identity_source_url'] = joined_url
    if spec.get('release'):
        fields['publisher_release'] = spec['release']
    start, end = period
    parts = [fid, measure_id, *filter(None, [start, end])]
    key = spec['key']
    return {
        'id': f'hospital-quality:{spec["source_id"]}:' + ':'.join(parts),
        'source_id': spec['source_id'], 'subject_id': 'facility:' + fid, 'subject_type': 'facility',
        'record_type': 'hospital-' + key, 'period_start': start, 'period_end': end,
        'county_fips': county, 'status': status(value, raw, notes), 'source_record_id': '|'.join(parts),
        'source_url': spec['url'], 'source_locator': locator or ' / '.join(parts), 'fields': fields,
    }


def quality_records(spec, path, registry, *, counties=COUNTIES, facility_ids=None):
    for row in csv_rows(path):
        if facility_ids is not None and row['Facility ID'] not in facility_ids:
            continue
        geo, url = geography(row, registry, VBP)
        if geo is None:
            continue
        county = ROSTER_COUNTY.get(row['Facility ID']) or counties.get((geo['State'], geo['County/Parish']))
        if county is None:
            continue
        period = (None, None)
        if 'Start Date' in row:
            period = (date_of(row['Start Date']), date_of(row['End Date']))
        elif 'Fiscal Year' in row:
            period = fiscal_period(row['Fiscal Year'])
        yield make_record(spec, row, geo, county, url, project_measure(spec['key'], row), period)


def payment_records(spec, path, registry, *, counties=COUNTIES, facility_ids=None):
    year = spec['year']
    preferred = VBP if year == 2026 else REGISTRY
    with ZipFile(path) as archive:
        lines = archive.read(spec['member']).decode('cp1252').splitlines()
    for cells in csv.reader(lines, delimiter='\t'):
        if not cells or not re.fullmatch(r'\d{6}', cells[0]):
            continue
        fid, raw = cells[:2]
        if facility_ids is not None and fid not in facility_ids:
            continue
        row = {'Facility ID': fid, 'Payment adjustment factor': raw, 'Fiscal Year': str(year)}
        geo, url = geography(row, registry, preferred)
        if geo is None:
            continue
        county = ROSTER_COUNTY.get(fid) or counties.get((geo['State'], geo['County/Parish']))
        if county is None:
            continue
        if not NUMERIC.fullmatch(raw):
            raise ValueError(f'Unexpected CMS payment factor {raw}')
        code = 'HRRP' if spec['key'].endswith('hrrp') else 'VBP'
        measure = (code, f'{code} payment adjustment factor', 'Payment adjustment factor', 'factor', ['Fiscal Year'], None)
        yield make_record(spec, row, geo, county, url, measure, fiscal_period(year), f'{spec["member"]}, CCN {fid}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Scratch directory for pinned public CMS downloads')
    parser.add_argument('--output', type=Path, default=HERE)
    args = parser.parse_args()
    specs = json.loads((HERE / 'inputs.json').read_text())
    args.cache.mkdir(parents=True, exist_ok=True)
    files = {s['source_id']: verified_file(s, args.cache) for s in specs}
    registry = county_sources(specs, files)
    records, catalog, refresh = [], [], []
    for spec in specs:
        project = quality_records if spec['dataset_id'] else payment_records
        rows = list(project(spec, files[spec['source_id']], registry))
        if not rows:
            raise ValueError(f'No regional rows for {spec["source_id"]}')
        records.extend(rows)
        catalog.append({'source_id': spec['source_id'], 'title': spec['title'], 'url': spec['landing'],
                        'publisher': 'Centers for Medicare & Medicaid Services', 'reuse_evidence_url': REUSE,
                        'attribution': 'Centers for Medicare & Medicaid Services (CMS)'})
        probe = META + spec['dataset_id'] if spec['dataset_id'] else spec['landing']
        refresh.append({'source_id': spec['source_id'], 'mode': 'review', 'interval_days': 30, 'probes': [probe]})
    if len({row['id'] for row in records}) != len(records):
        raise ValueError('Duplicate source observation keys')
    args.output.mkdir(parents=True, exist_ok=True)
    # One file may not pass 12 MB (ops/commons_wave_data.py), so two large sources go to partitions.
    for old in args.output.glob('records-*.jsonl'):
        old.unlink()
    for name in [None, *sorted(PARTITIONS)]:
        path = args.output / ('records.jsonl' if name is None else f'records-{name}.jsonl')
        with path.open('w', encoding='utf-8') as stream:
            for row in sorted(records, key=lambda r: r['id']):
                if (row['source_id'] == name) if name else (row['source_id'] not in PARTITIONS):
                    stream.write(json.dumps(row, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n')
    for name, entries in [('sources', catalog), ('refresh', refresh)]:
        (args.output / (name + '.json')).write_text(json.dumps(entries, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
