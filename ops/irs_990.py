"""Extract allowlisted aggregate Form 990 values from reviewed IRS TEOS filings."""
import argparse
import csv
import hashlib
import io
import json
import re
import subprocess
import tempfile
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from regional_data_freshness import NoRedirect

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / 'scripts/regional-data/irs-990'
ARCHIVE = 'https://apps.irs.gov/pub/epostcard/990/xml'
ARCHIVE_BATCH = r'20\d{2}_TEOS_XML_\d{2}[A-Z]'
OPENER = build_opener(NoRedirect())
NS = {'irs': 'http://www.irs.gov/efile'}
FORM_FIELDS = {
    'total-revenue': 'CYTotalRevenueAmt',
    'total-expenses': 'CYTotalExpensesAmt',
    'total-assets': 'TotalAssetsEOYAmt',
    'total-liabilities': 'TotalLiabilitiesEOYAmt',
}
SCHEDULE_FIELDS = {
    'financial-assistance': 'FinancialAssistanceAtCostTyp',
    'unreimbursed-medicaid': 'UnreimbursedMedicaidGrp',
    'financial-assistance-and-means-tested-programs': 'TotalFinancialAssistanceTyp',
    'community-health-improvement': 'CommunityHealthServicesGrp',
    'health-professions-education': 'HealthProfessionsEducationGrp',
    'subsidized-health-services': 'SubsidizedHealthServicesGrp',
    'research': 'ResearchGrp',
    'cash-and-in-kind-contributions': 'CashAndInKindContributionsGrp',
    'other-benefits': 'TotalOtherBenefitsGrp',
    'total-community-benefits': 'TotalCommunityBenefitsGrp',
}
SCHEDULE_NET = 'NetCommunityBenefitExpnsAmt'
MEASURE_CODES = (*FORM_FIELDS, *SCHEDULE_FIELDS)
FACILITY_GROUPS = {
    'A': 'HospitalFacilitiesGrp',
    'D': 'OthHlthCareFcltsNotHospitalGrp/OthHlthCareFcltsGrp',
}


class HttpRangeFile(io.RawIOBase):
    """Read reviewed ZIP directory and entry ranges without storing unrelated filings."""
    def __init__(self, url, cache):
        self.url = url
        self.cache = cache
        self.position = 0
        with OPENER.open(Request(url, method='HEAD'), timeout=25) as response:
            self.length = int(response.headers['Content-Length'])

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=0):
        if whence == 1:
            offset += self.position
        if whence == 2:
            offset += self.length
        if offset < 0:
            raise ValueError('Invalid ZIP offset')
        self.position = offset
        return self.position

    def read(self, size=-1):
        first = self.position
        end = self.length if size < 0 else min(first + size, self.length)
        if end <= first:
            return b''
        if end - first > 16_000_000:
            raise ValueError('ZIP range exceeds extraction limit')
        request = Request(self.url, headers={'Range': f'bytes={first}-{end-1}'})
        with OPENER.open(request, timeout=25) as response:
            expected = f'bytes {first}-{end-1}/{self.length}'
            if response.status != 206 or response.headers.get('Content-Range') != expected:
                raise ValueError(f'Expected {expected}, got {response.status} {response.headers.get("Content-Range")}')
            result = response.read(end - first + 1)
        if len(result) != end - first:
            raise ValueError('Truncated ZIP range')
        self.cache.seek(first)
        self.cache.write(result)
        self.position = end
        return result


def snapshot_roster(roster):
    """Filers whose latest return is in an IRS yearly ZIP. A filer whose last return exists only as a public copy has no batch."""
    return [spec for spec in roster if spec.get('archive_batch')]


def index_entries(roster):
    """Require a match to the IRS index before opening any selected ZIP member."""
    expected = {row['object_id']: row for row in roster}
    if len(expected) != len(roster):
        raise ValueError('Duplicate IRS Object ID in review roster')
    found = set()
    for year in sorted({index_batch(spec)[:4] for spec in roster}):
        with OPENER.open(f'{ARCHIVE}/{year}/index_{year}.csv', timeout=45) as response:
            rows = csv.DictReader(io.TextIOWrapper(response, encoding='utf-8-sig'))
            for row in rows:
                key = row['OBJECT_ID']
                spec = expected.get(key)
                if spec is None:
                    continue
                if (key in found or row['EIN'] != spec['ein'] or row['TAX_PERIOD'] != spec['tax_period']
                        or row['RETURN_TYPE'] != '990' or row['XML_BATCH_ID'] != index_batch(spec)):
                    raise ValueError(f'Incomplete or conflicting IRS index identity for {key}')
                found.add(key)
    if found != expected.keys():
        raise ValueError(f'Missing IRS Object IDs: {sorted(expected.keys() - found)}')


def read_member(source, member_name, workspace):
    with tempfile.TemporaryDirectory(dir=workspace) as folder:
        cache_path = Path(folder) / 'filing-ranges.zip'
        with cache_path.open('w+b') as cache:
            remote = HttpRangeFile(source, cache)
            cache.truncate(remote.length)
            with ZipFile(remote) as archive:
                entries = [item for item in archive.infolist() if Path(item.filename).name == member_name]
                if len(entries) != 1 or entries[0].file_size > 12_000_000:
                    raise ValueError(f'Expected one bounded XML member for {member_name}')
                member = entries[0]
                if member.compress_type == 9:
                    remote.seek(0)
                    remote.read(65_536)
                    remote.seek(member.header_offset)
                    remote.read(min(archive.start_dir - member.header_offset, member.compress_size + 65_600))
                    cache.flush()
                    xml = subprocess.check_output(['7z', 'x', '-so', str(cache_path), member.filename], timeout=45)
                    if len(xml) != member.file_size:
                        raise ValueError(f'Truncated XML member {member_name}')
                else:
                    xml = archive.read(member)
                return xml, member.filename


def field(element, name):
    return element.findtext('/'.join('irs:' + part for part in name.split('/')), namespaces=NS)


def amount(element, name):
    value = field(element, name)
    return int(value) if value not in (None, '') else None


def reviewed_facilities(schedule, specs):
    """Match local facilities against the return's own Schedule H Part V entries."""
    facilities = []
    for spec in specs:
        path = '/'.join('irs:' + part for part in FACILITY_GROUPS[spec['section']].split('/'))
        matches = []
        for entry in schedule.findall(path, NS):
            name = field(entry, 'BusinessName/BusinessNameLine1Txt')
            city = field(entry, 'USAddress/CityNm')
            state = field(entry, 'USAddress/StateAbbreviationCd')
            zip_code = field(entry, 'USAddress/ZIPCd')
            if (name, city, state, zip_code) == (spec['filed_name'], spec['city'], spec['state'], spec['zip']):
                matches.append(entry)
        if len(matches) != 1:
            raise ValueError(f'Expected one Schedule H match for {spec["name"]}')
        entry = matches[0]
        facilities.append({
            **spec,
            'address': field(entry, 'USAddress/AddressLine1Txt'),
            'state_license': field(entry, 'StateLicenseNum'),
            'reported_type': field(entry, 'FacilityTxt'),
        })
    return facilities


def extract(spec, xml, member):
    doc = ET.fromstring(xml)
    header = doc.find('irs:ReturnHeader', NS)
    form = doc.find('irs:ReturnData/irs:IRS990', NS)
    schedule = doc.find('irs:ReturnData/irs:IRS990ScheduleH', NS)
    if header is None or form is None or schedule is None:
        raise ValueError('Expected both Form 990 and Schedule H')
    start, end = (date.fromisoformat(field(header, key)) for key in ('TaxPeriodBeginDt', 'TaxPeriodEndDt'))
    if (field(header, 'Filer/EIN') != spec['ein'] or end.strftime('%Y%m') != spec['tax_period']
            or field(header, 'ReturnTypeCd') != '990' or start > end):
        raise ValueError(f'IRS return identity mismatch for {spec["object_id"]}')
    city = field(header, 'Filer/USAddress/CityNm')
    state = field(header, 'Filer/USAddress/StateAbbreviationCd')
    if (city or '').upper() != spec['mailing_city'].upper() or state != spec['mailing_state']:
        raise ValueError(f'The return mailing location differs from the reviewed location for {spec["ein"]}')
    amendments = {v for v in (field(header, 'AmendedReturnInd'), field(form, 'AmendedReturnInd')) if v is not None}
    if not amendments <= {'false', '0', 'true', '1', 'X'}:
        raise ValueError('Unknown amended-return indicator')
    amended = any(v in {'true', '1', 'X'} for v in amendments)
    values = {key: amount(form, tag) for key, tag in FORM_FIELDS.items()}
    values.update({key: amount(schedule, tag + '/' + SCHEDULE_NET) for key, tag in SCHEDULE_FIELDS.items()})
    return {
        'object_id': spec['object_id'], 'ein': spec['ein'], 'name': spec['name'],
        'county_fips': spec['county_fips'], 'mailing_city': city, 'mailing_state': state,
        'period_start': start.isoformat(), 'period_end': end.isoformat(),
        'amended_return_marked': amended, 'xml_version': doc.get('returnVersion'),
        'index_batch': index_batch(spec), 'archive': archive_url(spec), 'member': member,
        'sha256': hashlib.sha256(xml).hexdigest(),
        'regional_evidence': spec['regional_evidence'], 'values': values,
        'facilities': reviewed_facilities(schedule, spec.get('facilities', [])),
    }


def index_batch(spec):
    actual = spec['archive_batch']
    reported = spec.get('index_batch', actual)
    if (not re.fullmatch(ARCHIVE_BATCH, reported) or not re.fullmatch(ARCHIVE_BATCH, actual)
            or reported[:4] != actual[:4]):
        raise ValueError('Invalid IRS archive batch')
    return reported


def archive_url(spec):
    index_batch(spec)
    batch = spec['archive_batch']
    return f'{ARCHIVE}/{batch[:4]}/{batch}.zip'


def rows_from_snapshot(path, counties):
    records = json.loads(path.read_text())
    if not isinstance(records, list) or not records:
        raise ValueError('IRS filing snapshot is empty')
    seen = set()
    rows = []
    for record in records:
        object_id = record['object_id']
        parsed = urlsplit(record['regional_evidence'])
        if (not re.fullmatch(r'\d{18}', object_id) or object_id in seen
                or not re.fullmatch(r'\d{9}', record['ein']) or not re.fullmatch(r'\d{5}', record['county_fips'])
                or not re.fullmatch(r'[a-f0-9]{64}', record['sha256'])
                or not re.fullmatch(ARCHIVE_BATCH, record['index_batch'])
                or not re.fullmatch(re.escape(ARCHIVE) + '/' + record['index_batch'][:4] + '/' + ARCHIVE_BATCH + r'\.zip', record['archive'])
                or Path(record['archive']).name[:4] != record['index_batch'][:4]
                or Path(record['member']).name != f'{object_id}_public.xml'
                or parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password
                or set(record['values']) != set(MEASURE_CODES)
                or any(type(v) is not int and v is not None for v in record['values'].values())):
            raise ValueError(f'Invalid or duplicate reviewed IRS filing {object_id}')
        start, end = (date.fromisoformat(record[k]) for k in ('period_start', 'period_end'))
        if start > end or not record['name'] or not any(value is not None for value in record['values'].values()):
            raise ValueError(f'Invalid period, name or values in IRS filing {object_id}')
        facilities = record['facilities']
        if record['county_fips'] not in counties and not facilities:
            raise ValueError(f'Missing regional facility for out-of-region filer {object_id}')
        for facility in facilities:
            evidence = urlsplit(facility['regional_evidence'])
            if (facility['county_fips'] not in counties or facility['section'] not in FACILITY_GROUPS
                    or not facility['address'] or not facility['name']
                    or evidence.scheme != 'https' or not evidence.hostname or evidence.username or evidence.password):
                raise ValueError(f'Invalid regional facility in IRS filing {object_id}')
        seen.add(object_id)
        rows.append({**{k: record[k] for k in ('object_id', 'ein', 'name', 'county_fips', 'period_start', 'period_end')},
                     **record['values']})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='Reviewed snapshot destination')
    args = parser.parse_args()
    roster = snapshot_roster(json.loads((SOURCE_DIR / 'roster.json').read_text()))
    index_entries(roster)
    records = []
    for spec in roster:
        if not re.fullmatch(r'\d{18}', spec['object_id']):
            raise ValueError('Invalid IRS Object ID')
        xml, member = read_member(archive_url(spec), spec['object_id'] + '_public.xml', args.output.parent)
        records.append(extract(spec, xml, member))
    records.sort(key=lambda row: (row['ein'], row['period_end'], row['object_id']))
    args.output.write_text(json.dumps(records, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
