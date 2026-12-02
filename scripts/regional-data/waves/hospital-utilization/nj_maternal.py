"""Project delivery metrics from the state library's pinned NJ DOH hospital report cards."""
import hashlib
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from nj_profiles import COUNTIES
from pypdf import PdfReader

ARCHIVES = 'https://dspace.njstatelib.org/server/api/core/bitstreams'
HERE = Path(__file__).resolve().parent
FIELDS = ['delivery_hospitalizations', 'cesarean_percent', 'vaginal_percent',
          'ntsv_cesarean_percent', 'vaginal_birth_after_cesarean_percent']
# Page 1, Delivery Methods & Procedures. The three Virtua 2022 PDFs embed these
# printed labels as raster images. Exact reviewed bytes are pinned in maternal-files.json.
RASTER_LABELS = {
    '35f297ad-810b-4170-b2e9-efd00a2ad1cd': [2045, 35.2, 64.8, 26.7, 2.5],
    '50dd753c-8023-45ca-8f92-776172fbe9e4': [693, 25.4, 74.6, 20.1, 3.8],
    '50a42340-056d-4f96-8c5b-3664ae2e8812': [6222, 28.9, 71.1, 20.9, 2.7],
}


def metrics(document, text):
    year = document['year']
    if year == 2016:
        old = ''.join(text.split())
        pat = (r'%DeliveryHospitalizations([\d,]+)NTSVCesareanRate([\d.]+)'
               r'MethodofDeliveryPercentCesarean([\d.]+)%Vaginal([\d.]+)%')
        totals, ntsv, cesarean, vaginal = re.search(pat, old).groups()
        return [int(totals.replace(',', '')), float(cesarean), float(vaginal), float(ntsv), None]
    if f'Year {year}' not in text:
        raise ValueError('Missing reporting year in ' + document['file'])
    if document['bitstream'] in RASTER_LABELS:
        return RASTER_LABELS[document['bitstream']]
    total = re.search(r'Total number of delivery hospitalizations: ([\d,]+)', text)
    if '_BPC_' in document['file']:
        return [int(total[1].replace(',', '')), None, None, None, None]
    deliveries = re.search(r'Method of Delivery Cesarean ([\d.]+)% Vaginal ([\d.]+)%', text)
    cesarean, vaginal = deliveries.groups()
    ntsv, vbac = None, None
    if year >= 2019:
        ntsv = float(re.search(r'\(NTSV\) Cesarean ([\d.]+)%', text)[1])
        vbac = float(re.search(r'\(VBAC\) ([\d.]+)%', text)[1])
    return [int(total[1].replace(',', '')), float(cesarean), float(vaginal), ntsv, vbac]


def collect(cache):
    cache.mkdir(parents=True, exist_ok=True)
    rows = []
    for document in json.loads((HERE / 'maternal-files.json').read_text()):
        bitstream, year = document['bitstream'], document['year']
        url = f'{ARCHIVES}/{bitstream}/content'
        path = cache / (bitstream + '.pdf')
        if not path.exists():
            with urlopen(Request(url, headers={'User-Agent': 'valley-desk-research/1.0'}), timeout=30) as response:
                raw = response.read()
            if hashlib.sha256(raw).hexdigest() != document['sha256']:
                raise ValueError(f'New PDF release for {bitstream}')
            path.write_bytes(raw)
        with path.open('rb') as fp:
            if hashlib.file_digest(fp, 'sha256').hexdigest() != document['sha256']:
                raise ValueError(f'Unreviewed PDF for {bitstream}')
        text = ' '.join(PdfReader(path).pages[0].extract_text().split())
        values = metrics(document, text)
        if (values[1] is not None and abs(values[1] + values[2] - 100) > 0.11) or any(v is not None and not 0 <= v <= 100 for v in values[1:]):
            raise ValueError(f'Unexpected delivery percentages for {bitstream}')
        facid = document['nj_facility_id']
        subject = 'nj:' + facid if facid else 'nj:historical-inspira-woodbury'
        name = re.sub(r'^H253_\d+_(?:(?:DM|BPC)_)?', '', document['file']).removesuffix('.pdf').replace('_', ' ')
        rows.append({'id': 'hospital-utilization:nj-maternity:' + bitstream, 'record_type': 'hospital-maternity-utilization',
                     'source_id': 'nj-maternal-hospital-report-card', 'subject_type': 'facility', 'subject_id': subject,
                     'county_fips': COUNTIES[document['county']], 'period_start': f'{year}-01-01', 'period_end': f'{year}-12-31',
                     'source_record_id': bitstream, 'source_url': url, 'source_locator': document['file'] + ', page 1',
                     'status': 'reported', 'fields': {'facility_name_as_reported': name, 'nj_facility_id': facid,
                         'archive_filename': document['file'], 'statistics': dict(zip(FIELDS, values, strict=True))}})
    return rows
