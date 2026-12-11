"""Rebuild the regional HRSA Medicaid Exclusion and covered entity audit records."""

import argparse
from collections import Counter, defaultdict
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from audits import extract as extract_audits

HERE = Path(__file__).resolve().parent
OPAIS = HERE.parent / 'drug-pricing-340b' / 'records.jsonl'
ROSTER = HERE.parents[1] / 'hospital-coverage' / 'roster'
TRACK = 'drug-pricing-340b-integrity'
MEF = 'hrsa-340b-medicaid-exclusion'
AUDITS = 'hrsa-340b-covered-entity-audits'
MEF_URL = 'https://340bopais.hrsa.gov/ReportsMedicaidExclusionFile'
AUDIT_URL = 'https://www.hrsa.gov/opa/program-integrity/fy-{fiscal_year:02d}-audit-results'
QUARTERS = {
    'Q1': ('01-01', '03-31'),
    'Q2': ('04-01', '06-30'),
    'Q3': ('07-01', '09-30'),
    'Q4': ('10-01', '12-31'),
}
COLUMNS = (
    'Program Code', '340BID', 'CE ID', 'Medicaid Number', 'State', 'NPI Number', 'Entity Name',
    'Entity SubDivision Name', 'Street Address', 'City', 'St', 'Zip', 'Start Date', 'Termination Date',
)
XML = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def text(value):
    return ' '.join((value or '').split())


def digest(path):
    with path.open('rb') as file:
        return sha256(file.read()).hexdigest()


def load_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def registrations(path):
    index = {}
    with path.open(encoding='utf-8') as lines:
        for line in lines:
            row = json.loads(line)
            if row['record_type'] != '340b-registration':
                continue
            identifier = row['fields']['id_340b']
            if identifier in index:
                raise ValueError(f'Duplicate registration {identifier}')
            index[identifier] = row
    if not index:
        raise ValueError('The OPAIS projection contains no regional registrations')
    return index


def audit_regions(regional):
    combined = dict(regional)
    links = load_json(HERE / 'reviewed-audit-links.json')
    with (ROSTER / 'sites.jsonl').open(encoding='utf-8') as lines:
        sites = {row['site_id']: row for row in map(json.loads, lines)}
    with (ROSTER / 'identities.jsonl').open(encoding='utf-8') as lines:
        ccns = {(row['site_id'], row['identifier']) for row in map(json.loads, lines)
                if row['namespace'] == 'cms-ccn'}
    for audit_id, link in links.items():
        if audit_id in combined:
            continue
        if 'registration_id' in link:
            combined[audit_id] = regional[link['registration_id']]
        else:
            site = sites[link['site_id']]
            ccn = link['ccn']
            if (link['site_id'], ccn) not in ccns:
                raise ValueError(f"Reviewed audit CCN no longer matches roster: {audit_id}")
            combined[audit_id] = {
                'subject_id': f'facility:{ccn}',
                'subject_type': 'facility',
                'county_fips': site['county_fips'],
                'fields': {'ccn': ccn, 'state': site['state']},
            }
    return combined, links


def date_cell(value):
    if not value:
        return None
    if re.fullmatch(r'\d+(?:\.\d+)?', value):
        return (date(1899, 12, 30) + timedelta(days=int(value.split('.')[0]))).isoformat()
    return date.fromisoformat(value).isoformat()


def identifier_list(value):
    return [part.strip() for part in value.split(',') if part.strip()]


def workbook_rows(archive, expected_sheet):
    workbook = ET.fromstring(archive.read('xl/workbook.xml'))
    sheets = [row.get('name') for row in workbook.iter(f'{XML}sheet')]
    if sheets != [expected_sheet]:
        raise ValueError(f'Unexpected workbook sheets: {sheets}')
    with archive.open('xl/worksheets/sheet1.xml') as file:
        number = 0
        for _, element in ET.iterparse(file, events=('end',)):
            if element.tag != f'{XML}row':
                continue
            number = int(element.get('r', number + 1))
            if number >= 4:
                if any(cell.get('t') == 's' for cell in element):
                    raise ValueError(f'Unexpected shared strings at row {number}')
                values = [text(''.join(
                    node.text or '' for node in cell.iter() if node.tag in (f'{XML}t', f'{XML}v')
                )) for cell in element]
                yield number, values
            element.clear()


def mef_projection(path, spec, regional, location_overrides):
    if digest(path) != spec['sha256']:
        raise ValueError(f'Unexpected SHA-256 for {path.name}')
    quarter = spec['quarter']
    year, part = quarter.split('-')
    start, end = (f'{year}-{day}' for day in QUARTERS[part])
    filename = f'340B_Medicaid_Exclusion_File_for_{start.replace("-", "")}-{end.replace("-", "")}.xlsx'
    if path.name != f'medicaid-{quarter}-{filename}':
        raise ValueError(f'Unrecognized report filename {path.name}')
    snapshot = date.fromisoformat(spec['snapshot_date'])
    expected_sheet = f'MedicaidExclusion_{snapshot:%m_%d_%Y}'
    groups = defaultdict(list)
    geography_excluded = set()
    geography_reviewed = {}
    outside_registry = set()
    national_rows = 0
    with ZipFile(path) as archive:
        rows = workbook_rows(archive, expected_sheet)
        if next(rows, None) != (4, list(COLUMNS)):
            raise ValueError(f'{quarter}: unexpected workbook headings')
        for source_row, values in rows:
            if not any(values):
                continue
            if len(values) != len(COLUMNS) or not values[1]:
                raise ValueError(f'{quarter}: unexpected workbook row {source_row}')
            national_rows += 1
            _, identifier, _, medicaid, bill_state, npi, name, subdivision, street, _, state, postal, begin, term = values
            registration = regional.get(identifier)
            if not registration:
                outside_registry.add(identifier)
                continue
            fields = registration['fields']
            postal_prefix = postal.split('-')[0]
            if postal_prefix.isascii() and postal_prefix.isdecimal():
                postal_prefix = postal_prefix.zfill(5)
            if (state, postal_prefix) != (fields['state'], fields['zip']):
                reviewed = location_overrides.get(identifier)
                if (not reviewed or (state, postal_prefix) != (reviewed['state_as_reported'], reviewed['zip_as_reported'])
                        or registration['county_fips'] != reviewed['county_fips']):
                    geography_excluded.add(identifier)
                    continue
                geography_reviewed[identifier] = reviewed
            groups[identifier].append((
                source_row, medicaid, bill_state, npi, name, subdivision, begin, term, street, state, postal,
            ))
    if not groups:
        raise ValueError(f'{quarter}: no regional registrations')
    county_counts = Counter(regional[identifier]['county_fips'] for identifier in groups)
    manifest = {
        'national_workbook_rows': national_rows,
        'registration_ids_outside_regional_projection': len(outside_registry),
        'regional_ids_with_excluded_postal_or_state_mismatch': sorted(geography_excluded),
        'regional_ids_with_reviewed_county': sorted(geography_reviewed),
        'regional_registration_quarters': len(groups),
        'regional_workbook_rows': sum(len(values) for values in groups.values()),
        'county_counts': dict(sorted(county_counts.items())),
    }
    result = []
    for identifier, values in sorted(groups.items()):
        reg = regional[identifier]
        first = values[0]
        metadata = first[4:]
        if any(row[4:] != metadata for row in values):
            raise ValueError(f'{quarter}: inconsistent report metadata for {identifier}')
        fields = {
            'id_340b': identifier,
            'ccn': reg['fields']['ccn'],
            'facility_name_as_reported': first[4],
            'subdivision_as_reported': first[5] or None,
            'quarter': quarter,
            'snapshot_date': spec['snapshot_date'],
            'billing_scope': 'Medicaid fee-for-service',
            'medicaid_billing_states': sorted({row[2] for row in values if row[2]}),
            'participating_start_date_as_reported': date_cell(first[6]),
            'termination_date_as_reported': date_cell(first[7]),
            'entity_street_as_reported': first[8],
            'entity_state_as_reported': first[9],
            'entity_zip_as_reported': first[10],
            'billing_entries': [
                {
                    'source_row': number,
                    'medicaid_billing_state': state or None,
                    'medicaid_provider_numbers': identifier_list(medicaid),
                    'npis': identifier_list(npi),
                }
                for number, medicaid, state, npi, *_ in values
            ],
        }
        # A workbook prepared before the quarter can list a registration whose termination takes
        # effect on or before the quarter's first day. Keep the row, but mark it so counts of
        # active listings can leave it out. A later start date means the site re-registered.
        registered, terminated = fields['participating_start_date_as_reported'], fields['termination_date_as_reported']
        fields['registration_ended_by_quarter_start'] = bool(
            terminated and terminated <= start and (not registered or registered <= terminated))
        if identifier in geography_reviewed:
            fields['reviewed_geographic_link'] = geography_reviewed[identifier]
        result.append({
            'id': f'{TRACK}:medicaid:{quarter}:{identifier}',
            'source_id': MEF,
            'subject_id': reg['subject_id'],
            'subject_type': reg['subject_type'],
            'record_type': '340b-medicaid-carve-in',
            'period_start': start,
            'period_end': end,
            'county_fips': reg['county_fips'],
            'status': 'reported',
            'source_record_id': f'{quarter}:{identifier}',
            'source_url': MEF_URL,
            'source_locator': f'{filename}, {expected_sheet}, 340B ID {identifier}',
            'fields': fields,
        })
    return result, manifest


def audit_projection(audits, regional, reviewed_links):
    results = []
    for source in audits:
        identifiers = source['audited_340b_ids']
        matched = [regional[identifier] for identifier in identifiers if identifier in regional]
        if not matched:
            continue
        fiscal_year = source['audit_fiscal_year']
        spell = '-'.join(identifiers)
        subjects = {reg['subject_id']: reg['subject_type'] for reg in matched}
        counties = sorted({reg['county_fips'] for reg in matched})
        ccn_values = {reg['fields']['ccn'] for reg in matched}
        subject, kind = next(iter(subjects.items())) if len(subjects) == 1 else (
            f'hrsa-340b-audit:{fiscal_year}:{spell}', 'covered-entity-audit',
        )
        fields = {
            'id_340b': identifiers[0] if len(identifiers) == 1 else None,
            'ccn': next(iter(ccn_values)) if len(ccn_values) == 1 else None,
            'regional_340b_ids': [reg['fields']['id_340b'] for reg in matched if 'id_340b' in reg['fields']],
            'regional_county_fips': counties,
            'facility_name_as_reported': source['facility_name_as_reported'],
            'audit_state': source['audit_state'],
            'audit_fiscal_year': fiscal_year,
            'audited_340b_ids': identifiers,
            'findings': source['findings'],
            'sanctions': source['sanctions'],
            'corrective_action_status': source['corrective_action_status'],
            'audit_closed_on': source['audit_closed_on'],
        }
        links = [reviewed_links[identifier] for identifier in identifiers if identifier in reviewed_links]
        if links:
            fields['reviewed_geographic_links'] = links
        if 'duplicate_discount_determination' in source:
            fields['duplicate_discount_determination'] = source['duplicate_discount_determination']
        results.append({
            'id': f'{TRACK}:audit:{fiscal_year}:{spell}',
            'source_id': AUDITS,
            'subject_id': subject,
            'subject_type': kind,
            'record_type': '340b-covered-entity-audit',
            'period_start': str(fiscal_year),
            'period_end': None,
            'county_fips': counties[0] if len(counties) == 1 else None,
            'status': 'reported',
            'source_record_id': f'{fiscal_year}:{spell}',
            'source_url': AUDIT_URL.format(fiscal_year=fiscal_year % 100),
            'source_locator': f'FY{fiscal_year} finalized covered entity results, row {source["table_row"]}, 340B ID {", ".join(identifiers)}',
            'fields': fields,
        })
    if not results:
        raise ValueError('No audit records matched the regional registrations')
    if len({record['id'] for record in results}) != len(results):
        raise ValueError('Duplicate HRSA audit keys')
    return sorted(results, key=lambda row: row['id'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='directory holding the pinned quarterly workbooks')
    parser.add_argument('--out', type=Path, default=HERE, help='destination for records and coverage files')
    args = parser.parse_args()
    regional = registrations(OPAIS)
    sources = load_json(HERE / 'inputs.json')
    audit_rows = []
    audit_counts = {}
    audited_regions, reviewed_links = audit_regions(regional)
    for spec in sources['audits']:
        rows, counts = extract_audits(args.cache / spec['filename'], spec, audited_regions)
        audit_rows.extend(rows)
        audit_counts[str(spec['audit_fiscal_year'])] = counts
    audits = audit_projection(audit_rows, audited_regions, reviewed_links)
    manifest = {
        'opais_snapshot_dates': sorted({reg['fields']['snapshot_date'] for reg in regional.values()}),
        'regional_340b_registrations': len(regional),
        'audits': {'regional_records': len(audits), 'by_fiscal_year': audit_counts},
        'medicaid_exclusion': {},
    }
    records = list(audits)
    location_overrides = load_json(HERE / 'reviewed-mef-locations.json')
    for spec in sources['medicaid_exclusion']:
        output, counts = mef_projection(args.cache / spec['filename'], spec, regional, location_overrides)
        records.extend(output)
        manifest['medicaid_exclusion'][spec['quarter']] = counts
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / 'records.jsonl').write_text(''.join(
        json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n' for record in records
    ), encoding='utf-8')
    (args.out / 'coverage.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print(f'{len(records) - len(audits)} Medicaid registration-quarters, {len(audits)} audit records')


if __name__ == '__main__':
    main()
