"""Inventory and backfill the reviewed hospital filers from public IRS documents."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date
import hashlib
import json
import math
from pathlib import Path
import re
from xml.etree import ElementTree as ET

import irs_990
import irs_990_finance as finance

IRS_CATALOG = 'https://www.irs.gov/charities-non-profits/form-990-series-downloads'
MIRROR_INDEX = 'https://990-infrastructure.gtdata.org/irs-data/efilexml?ein='
MIRROR_XML = 'https://gt990datalake-rawdata.s3.amazonaws.com/EfileData/XmlFiles/'
NCCS_XML = 'https://nccs-efile.s3.us-east-1.amazonaws.com/xml2/v2_3_patch/'
ARCHIVE_LINK = re.compile(re.escape(irs_990.ARCHIVE) + r'/(20\d{2})/[\w]+\.zip')
OBJECT_ID = re.compile(r'\d{18}')
PAPER_NAME = re.compile(r'(\d{9})_(\d{6})_990_(\d{16})\.pdf')
PAPER_ARCHIVE = 'https://apps.irs.gov/pub/epostcard/cor/'
MAX_XML = 12_000_000
MAP_FILE = irs_990.SOURCE_DIR.parent / 'commons' / 'irs-990-hospital-filings.json'


def download(url, limit):
    with irs_990.OPENER.open(url, timeout=50) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Document exceeds size limit')
    return data


def cached(path, url, limit):
    if not path.is_file():
        data = download(url, limit)
        temporary = path.with_suffix(path.suffix + '.tmp')
        temporary.write_bytes(data)
        temporary.replace(path)
    return path.read_bytes()


def catalogue(workspace, roster):
    """Union the official annual indexes with the raw mirror's per-EIN index."""
    eins = {spec['ein'] for spec in roster}
    direct = {}
    mirror = {}
    catalogue_html = cached(workspace / 'irs-catalog.html', IRS_CATALOG, 500_000).decode()
    archives = sorted(set(m[0] for m in ARCHIVE_LINK.finditer(catalogue_html)))
    if not archives:
        raise ValueError('No IRS archive links in IRS catalogue')
    years = sorted({archive.split('/')[-2] for archive in archives})
    for year in years:
        path = workspace / 'index' / (year + '.csv')
        path.parent.mkdir(exist_ok=True)
        url = f'{irs_990.ARCHIVE}/{year}/index_{year}.csv'
        if not path.exists():
            cached(path, url, 200_000_000)
        with path.open(encoding='utf-8-sig', errors='replace') as source:
            for row in csv.DictReader(source):
                if row['EIN'] not in eins or row['RETURN_TYPE'] != '990':
                    continue
                oid = row['OBJECT_ID']
                if not OBJECT_ID.fullmatch(oid) or not re.fullmatch(r'20\d{2}(0[1-9]|1[0-2])|19\d{2}(0[1-9]|1[0-2])', row['TAX_PERIOD']):
                    raise ValueError(f'Invalid IRS index return {oid}')
                item = direct.setdefault(oid, {'ein': row['EIN'], 'tax_period': row['TAX_PERIOD'], 'indexes': []})
                if (item['ein'], item['tax_period']) != (row['EIN'], row['TAX_PERIOD']):
                    raise ValueError(f'Conflicting IRS identities for {oid}')
                entry = {'url': url, 'batch': row.get('XML_BATCH_ID') or None}
                if entry not in item['indexes']:
                    item['indexes'].append(entry)
    for ein in sorted(eins):
        body = json.loads(cached(workspace / f'gt-{ein}.json', MIRROR_INDEX + ein, 2_000_000))['body']
        if not isinstance(body, dict) or body['query'] != ein or body['no_results'] != len(body['results']):
            raise ValueError(f'Incomplete raw archive response for EIN {ein}')
        for row in body['results']:
            if row['FormType'] != '990':
                continue
            oid = row['ObjectId']
            tax_period = row['TaxPeriodEndDate'][:7].replace('-', '')
            if row['EIN'] != ein or not OBJECT_ID.fullmatch(oid):
                raise ValueError(f'Invalid mirror index identity for EIN {ein}')
            item = mirror.setdefault(oid, {'ein': ein, 'tax_period': tax_period, 'indexes': [],
                                           'mirror_sha256': row.get('FileSha256')})
            if item['ein'] != ein or item['tax_period'] != tax_period:
                raise ValueError(f'Conflicting mirror identities for {oid}')
    for oid, record in direct.items():
        if oid in mirror and (record['ein'], record['tax_period']) != (mirror[oid]['ein'], mirror[oid]['tax_period']):
            raise ValueError(f'IRS and raw archive disagree for {oid}')
        record['mirror_sha256'] = mirror.get(oid, {}).get('mirror_sha256')
    return {**mirror, **direct}, archives


def record_document(oid, spec, archives, workspace):
    """Retrieve just the indexed public XML and keep its document provenance."""
    member = oid + '_public.xml'
    cache = workspace / 'xml' / (oid + '.xml')
    receipt = workspace / 'xml' / (oid + '.json')
    if cache.is_file() and receipt.is_file():
        return json.loads(receipt.read_text())
    sources = [MIRROR_XML + member, NCCS_XML + member]
    for source in sources:
        try:
            data = download(source, MAX_XML)
            digest = hashlib.sha256(data).hexdigest()
            if source.startswith(MIRROR_XML) and spec['mirror_sha256'] and spec['mirror_sha256'] != digest:
                continue
            result = {**spec, 'archive': source, 'member': member, 'sha256': digest}
            break
        except (OSError, ValueError):
            continue
    else:
        years = {entry['url'].rsplit('/', 2)[-2] for entry in spec['indexes']}
        preferred = {entry['batch'].upper() for entry in spec['indexes'] if entry['batch']}
        urls = sorted((url for url in archives if url.split('/')[-2] in years),
                      key=lambda url: not any(Path(url).stem.upper().startswith(batch[:-1]) for batch in preferred))
        for source in urls:
            try:
                data, path = irs_990.read_member(source, member, workspace)
                result = {**spec, 'archive': source, 'member': path, 'sha256': hashlib.sha256(data).hexdigest()}
                break
            except (OSError, ValueError):
                continue
        else:
            return {**spec, 'unavailable': True}
    cache.write_bytes(data)
    receipt.write_text(json.dumps(result, sort_keys=True) + '\n')
    return result


def collect(workspace, roster):
    workspace.mkdir(parents=True, exist_ok=True)
    (workspace / 'xml').mkdir(exist_ok=True)
    items, archives = catalogue(workspace, roster)
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = dict(zip(items, pool.map(lambda oid: record_document(oid, items[oid], archives, workspace), items)))
    print(json.dumps({'indexed': len(results), 'unavailable': [oid for oid, r in results.items() if r.get('unavailable')]}))
    (workspace / 'inventory.json').write_text(json.dumps(results, indent=2, sort_keys=True) + '\n')


def text(element, modern, legacy):
    return irs_990.field(element, modern) or irs_990.field(element, legacy)


def document_record(oid, item, document, spec, pinned):
    header = document.find('irs:ReturnHeader', irs_990.NS)
    if header is None:
        raise ValueError(f'Missing return header for {oid}')
    start, end = (date.fromisoformat(text(header, f'TaxPeriod{key}Dt', f'TaxPeriod{key}Date')) for key in ('Begin', 'End'))
    if (text(header, 'ReturnTypeCd', 'ReturnType') != '990' or irs_990.field(header, 'Filer/EIN') != spec['ein']
            or item['ein'] != spec['ein'] or end.strftime('%Y%m') != item['tax_period'] or start > end):
        raise ValueError(f'IRS return identity mismatch for {oid}')
    city = text(header, 'Filer/USAddress/CityNm', 'Filer/USAddress/City')
    state = text(header, 'Filer/USAddress/StateAbbreviationCd', 'Filer/USAddress/State')
    zip_code = text(header, 'Filer/USAddress/ZIPCd', 'Filer/USAddress/ZIPCode')
    form = document.find('irs:ReturnData/irs:IRS990', irs_990.NS)
    schedule = document.find('irs:ReturnData/irs:IRS990ScheduleH', irs_990.NS)
    if form is None:
        raise ValueError(f'Missing Form 990 for {oid}')
    fields = ('AmendedReturnInd', 'AmendedReturn')
    amendment = any((irs_990.field(element, field) or '').lower() in ('true', '1', 'x')
                    for element in (header, form) for field in fields)
    # A historical return can have another mailing address. Only publish a county with reviewed evidence.
    county = spec['county_fips'] if ((city or '').upper(), state) == (spec['mailing_city'].upper(), spec['mailing_state']) else None
    facilities = []
    if schedule is not None:
        for facility in spec.get('facilities', []):
            try:
                facilities.extend(irs_990.reviewed_facilities(schedule, [facility]))
            except ValueError:
                continue  # The named campus or exact tax form entry may differ across years.
    if pinned and pinned['sha256'] == item['sha256']:
        archive, member, index_batch = (pinned[key] for key in ('archive', 'member', 'index_batch'))
    else:
        archive, member = item['archive'], item['member']
        index_batch = next((entry['batch'] for entry in item['indexes'] if entry['batch']), None)
    return {
        'return_id': oid, 'object_id': oid, 'ein': spec['ein'], 'name': spec['name'], 'county_fips': county,
        'mailing_city': city, 'mailing_state': state, 'mailing_zip': zip_code, 'period_start': start.isoformat(),
        'period_end': end.isoformat(), 'amended_return_marked': amendment, 'schedule_h_present': schedule is not None,
        'xml_version': document.get('returnVersion'), 'archive': archive, 'member': member, 'index_batch': index_batch,
        'index_sources': [entry['url'] for entry in item['indexes']] or [MIRROR_INDEX + spec['ein']],
        'sha256': item['sha256'], 'regional_evidence': spec['regional_evidence'], 'facilities': facilities,
        'source_format': 'xml',
    }, [element for element in (form, schedule) if element is not None]


def write_lines(path, records):
    """Generated data keeps each complete return on one reviewable line."""
    lines = [json.dumps(row, ensure_ascii=False, separators=(',', ':'), sort_keys=True) for row in records]
    path.write_text('[\n' + ',\n'.join(lines) + '\n]\n')


def append_paper(workspace, specs, documents, catalogue, output_amounts, columns):
    """Add manually reconciled cells from the IRS scans, keeping page and line provenance."""
    review_path = irs_990.SOURCE_DIR / 'reviewed-scans.json'
    if not review_path.exists():
        return []
    results = []
    for review in json.loads(review_path.read_text()):
        filename = review['file']
        match = PAPER_NAME.fullmatch(filename)
        if not match:
            raise ValueError('Invalid IRS paper filing name')
        ein, period, dln = match.groups()
        if ein not in specs:
            continue
        spec = specs[ein]
        if any(record['ein'] == ein and record['period_end'][:7].replace('-', '') == period for record, _ in documents):
            continue
        archive = PAPER_ARCHIVE + filename
        (workspace / 'pdf').mkdir(exist_ok=True)
        data = cached(workspace / 'pdf' / filename, archive, 25_000_000)
        if not data.startswith(b'%PDF-') or hashlib.sha256(data).hexdigest() != review['sha256']:
            raise ValueError(f'IRS scan differs from the reviewed document {filename}')
        identifier = 'pdf-' + dln
        amounts, verified_lines = {}, {}
        for page, line, path, value in review['cells']:
            unit = finance.unit_for(path, path.rsplit('/', 1)[-1], str(value))
            if unit is None or not finance.SAFE_PATH.fullmatch(path) or page < 1 or not re.fullmatch(r'(?:Form 990|Schedule H) .+', line):
                raise ValueError(f'Invalid reviewed scan cell {filename} {line}')
            code, fields = finance.measure(path, unit, columns)
            if code in amounts:
                raise ValueError(f'Duplicate reviewed scan cell {filename} {line}')
            details = catalogue.setdefault(code, {**fields, 'paths': []})
            details['paths'] = sorted(set(details['paths'] + [path]))
            amounts[code] = value
            verified_lines[code] = {'page': page, 'line': line}
        output_amounts.append([identifier, amounts])
        results.append({
            'return_id': identifier, 'object_id': None, 'ein': ein, 'name': spec['name'],
            'county_fips': review['county_fips'], 'mailing_city': review['mailing_city'],
            'mailing_state': review['mailing_state'], 'mailing_zip': review['mailing_zip'],
            'period_start': review['period_start'], 'period_end': review['period_end'],
            'amended_return_marked': review['amended_return_marked'], 'schedule_h_present': True,
            'archive': archive, 'member': None, 'index_batch': None, 'index_sources': [],
            'xml_version': None, 'source_format': 'pdf', 'sha256': review['sha256'],
            'regional_evidence': spec['regional_evidence'], 'facilities': [],
            'verified_lines': verified_lines,
        })
    return results


def prepare(workspace, output, roster):
    specs = {spec['ein']: spec for spec in roster}
    inventory = json.loads((workspace / 'inventory.json').read_text())
    pinned = {record['object_id']: record for record in json.loads((irs_990.SOURCE_DIR / 'filings.json').read_text())}
    columns = {column['field']: column for column in json.loads(MAP_FILE.read_text())['measure']['columns']}
    documents = []
    missing = []
    for oid, item in inventory.items():
        if item['ein'] not in specs:
            continue
        if item.get('unavailable'):
            missing.append({'object_id': oid, 'ein': item['ein'], 'tax_period': item['tax_period']})
            continue
        raw = (workspace / 'xml' / (oid + '.xml')).read_bytes()
        if hashlib.sha256(raw).hexdigest() != item['sha256']:
            raise ValueError(f'Cached XML differs from receipt for {oid}')
        documents.append(document_record(oid, item, ET.fromstring(raw), specs[item['ein']], pinned.get(oid)))
    documents.sort(key=lambda entry: (entry[0]['ein'], entry[0]['period_end'], entry[0]['object_id']))
    repeats = {group for _, sections in documents for section in sections for group in finance.repeated_groups(section)}
    catalogue = {}
    output_amounts = []
    for record, sections in documents:
        oid = record['object_id']
        amounts, measures = finance.extract_amounts(sections, repeats, columns)
        for code, value in pinned.get(oid, {}).get('values', {}).items():
            if amounts.get(code) != value:
                raise ValueError(f'Historical extraction changed reviewed value {oid} {code}')
        if not amounts:
            raise ValueError(f'No financial amounts found for {oid}')
        for code, details in measures.items():
            existing = catalogue.setdefault(code, details)
            if existing['unit'] != details['unit']:
                raise ValueError(f'Inconsistent unit for {code}')
            existing['paths'] = sorted(set(existing['paths'] + details['paths']))
        output_amounts.append([oid, amounts])
    papers = append_paper(workspace, specs, documents, catalogue, output_amounts, columns)
    records = [record for record, _ in documents] + papers
    records.sort(key=lambda record: (record['ein'], record['period_end'], record['return_id']))
    output.mkdir(parents=True, exist_ok=True)
    write_lines(output / 'filings.json', records)
    write_lines(output / 'amounts.json', sorted(output_amounts))
    (output / 'measures.json').write_text(json.dumps(catalogue, indent=2, ensure_ascii=False, sort_keys=True) + '\n')
    print(json.dumps({'filings': len(records), 'scans': len(papers), 'measures': len(catalogue),
                      'observations': sum(len(values) for _, values in output_amounts), 'unavailable': missing}))


ROLES = ('hospital-operator', 'parent-system', 'university')


def return_marks(filing):
    """What the return itself says about every value on it, in the observation's marks column (never in `other`)."""
    start, end = (date.fromisoformat(filing[key]) for key in ('period_start', 'period_end'))
    months = (end.year - start.year) * 12 + end.month - start.month + 1
    marks = []
    if months < 12:
        marks.append(f'short year, {months} months')
    if filing['replaced_by']:
        marks.append('replaced by a later return')
    return marks


def rows_from_history(folder, regional_counties):
    filings = json.loads((folder / 'filings.json').read_text())
    measures = json.loads((folder / 'measures.json').read_text())
    amount_entries = json.loads((folder / 'amounts.json').read_text())
    amounts = dict(amount_entries)
    approved = {spec['ein']: spec for spec in json.loads((irs_990.SOURCE_DIR / 'roster.json').read_text())}
    if len(amounts) != len(amount_entries) or len(amounts) != len(filings) or not amounts:
        raise ValueError('Historical IRS amounts and filing identities do not match')
    for code, fields in measures.items():
        if (not re.fullmatch(r'[a-z0-9-]{1,80}', code) or fields['unit'] not in ('USD', 'ratio', 'count')
                or not fields['paths'] or not all(finance.SAFE_PATH.fullmatch(path) for path in fields['paths'])):
            raise ValueError(f'Invalid historic IRS measure {code}')
    for filing in filings:
        oid, ein = (filing[key] for key in ('return_id', 'ein'))
        county = filing['county_fips']
        spec = approved.get(ein)
        archive, member = (filing[key] for key in ('archive', 'member'))
        paper = PAPER_NAME.fullmatch(archive.removeprefix(PAPER_ARCHIVE)) if archive.startswith(PAPER_ARCHIVE) else None
        valid_source = (paper is not None and paper[1] == ein and paper[2] == filing['period_end'][:7].replace('-', '')
                        and oid == 'pdf-' + paper[3] and filing['object_id'] is None and member is None
                        and county in (*regional_counties, None)) if filing['source_format'] == 'pdf' else (
                            OBJECT_ID.fullmatch(oid) and filing['object_id'] == oid and Path(member).name == oid + '_public.xml'
                            and (archive in (MIRROR_XML + oid + '_public.xml', NCCS_XML + oid + '_public.xml')
                                 or ARCHIVE_LINK.fullmatch(archive)) and spec is not None
                                 and (county is None or re.fullmatch(r'\d{5}', county)))
        if (not valid_source or spec is None or oid not in amounts or filing['name'] != spec['name']
                or not re.fullmatch(r'[a-f0-9]{64}', filing['sha256']) or spec['role'] not in ROLES
                or not set(filing.get('not_reported_lines', []) + filing.get('nothing_reported_lines', [])) <= measures.keys()
                or any(f['county_fips'] not in regional_counties for f in filing['facilities'])):
            raise ValueError(f'Unapproved historic IRS filing {oid}')
        if date.fromisoformat(filing['period_start']) > date.fromisoformat(filing['period_end']):
            raise ValueError(f'Invalid fiscal period for {oid}')
        values = amounts.pop(oid)
        if not values or not values.keys() <= measures.keys():
            raise ValueError(f'Missing or unknown financial measures for {oid}')
        # Keep a filing present in the trace index even when its revenue line is blank.
        if 'total-revenue' not in values:
            values['total-revenue'] = None
        # A line the filer left blank stays a null value, marked; it is never written as zero.
        blank = {code: 'nothing reported' if code in filing.get('nothing_reported_lines', []) else 'not reported'
                 for code in filing.get('not_reported_lines', []) + filing.get('nothing_reported_lines', [])}
        if blank.keys() & values.keys():
            raise ValueError(f'A blank line also has a value in {oid}')
        values.update({code: None for code in blank})
        for code, value in values.items():
            details = measures[code]
            if value is not None and (type(value) not in (int, float) or not math.isfinite(value)
                    or abs(value) > 9_007_199_254_740_991 or (details['unit'] != 'ratio' and type(value) is not int)):
                raise ValueError(f'Invalid historic IRS measure {oid} {code}')
            yield {**{key: filing[key] for key in ('ein', 'name', 'county_fips', 'period_start', 'period_end')}, 'object_id': oid,
                   'measure_code': code, 'measure_label': details['label'], 'measure_unit': details['unit'],
                   'measure_topic': details['topic'], 'source_path': ' | '.join(details['paths']), 'value': value,
                   'marks': ' · '.join([*([blank[code]] if code in blank else []), *return_marks(filing)])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workspace', type=Path, help='Workspace for transient public source documents')
    parser.add_argument('--ein', action='append', help='Limit acquisition to these reviewed EINs')
    parser.add_argument('--prepare', type=Path, help='Extract checked amounts from an acquired inventory')
    args = parser.parse_args()
    roster = json.loads((irs_990.SOURCE_DIR / 'roster.json').read_text())
    if args.ein and not set(args.ein) <= {spec['ein'] for spec in roster}:
        parser.error('EIN outside the reviewed roster')
    roster = [spec for spec in roster if not args.ein or spec['ein'] in args.ein]
    if args.prepare:
        prepare(args.workspace, args.prepare, roster)
    else:
        collect(args.workspace, roster)


if __name__ == '__main__':
    main()
