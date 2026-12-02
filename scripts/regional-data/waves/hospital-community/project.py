"""Project reviewed CHNA document references to facility and county records.

Run with python3 project.py after reviewing documents.csv against the publisher
index and the cited report. A shared report can have multiple links. Its
document_id is stable across those links. County-chapter and service-area
records describe geography, while facility records use the facility's county.
Only bibliographic facts and links are republished.
"""

import csv
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
COUNTIES = {
    '34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer',
    '42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery',
    '42101': 'Philadelphia',
}
PA_LICENSE = 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/DepHealth/MapServer/6/query'
NJ_LICENSE = 'https://data.nj.gov/resource/mrzk-zrvp.json'
LOCAL_SITES = {
    'bryn-mawr-rehab': ('pa-hospital:540201', 'Bryn Mawr Rehabilitation Hospital', '42029', PA_LICENSE+'?where=ID_NUMBER%3D%27540201%27&outFields=NAME%2CCOUNTY&f=pjson'),
    'magee-rehab': ('pa-hospital:135301', 'Magee Rehabilitation Hospital', '42101', PA_LICENSE+'?where=ID_NUMBER%3D%27135301%27&outFields=NAME%2CCOUNTY&f=pjson'),
    'fox-chase': ('pa-hospital:12901', 'Hospital of Fox Chase Cancer Center', '42101', PA_LICENSE+'?where=ID_NUMBER%3D%2712901%27&outFields=NAME%2CCOUNTY&f=pjson'),
    'st-mary-rehab': ('pa-hospital:23760101', 'Saint Mary Rehabilitation Hospital', '42017', PA_LICENSE+'?where=ID_NUMBER%3D%2723760101%27&outFields=NAME%2CCOUNTY&f=pjson'),
    'cherry-hill': ('nj-hospital:NJ10401', 'Jefferson Cherry Hill Hospital', '34007', NJ_LICENSE+'?facid=NJ10401'),
    'washington-township': ('nj-hospital:NJ10802-1', 'Jefferson Washington Township Hospital', '34015', NJ_LICENSE+'?facid=NJ10802-1'),
    'marlton': ('nj-hospital:NJ10302', 'Virtua Marlton Hospital', '34005', NJ_LICENSE+'?facid=NJ10302'),
    'voorhees': ('nj-hospital:NJ310022', 'Virtua Voorhees Hospital', '34007', NJ_LICENSE+'?facid=NJ310022'),
    'mullica-hill': ('nj-hospital:NJ310069', 'Inspira Medical Center Mullica Hill', '34015', NJ_LICENSE+'?facid=NJ310069'),
    'woodbury-pavilion': ('hospital-site:inspira-woodbury-pavilion', 'Inspira Health Center Woodbury Pavilion', '34015', 'https://www.inspirahealthnetwork.org/locations/inspira-health-center-woodbury-pavilion/inpatient-behavioral-health'),
    'princeton-house': ('hospital-site:princeton-house-behavioral-health', 'Princeton House Behavioral Health – Inpatient Princeton', '34021', 'https://www.pennmedicine.org/practices/princeton-house-behavioral-health-inpatient'),
    'chop-kop': ('hospital-site:chop-king-of-prussia', 'Middleman Family Pavilion at CHOP, King of Prussia', '42091', 'https://www.chop.edu/locations/king-prussia-hospital'),
}
STATE_ATTRIBUTION = 'These data were provided by the Division of Health Informatics, Pennsylvania Department of Health. The Department specifically disclaims responsibility for any analysis, interpretations or conclusions.'


def provider_identities():
    accepted = {}
    for line in (HERE.parent/'health-measures'/'records.jsonl').read_text().splitlines():
        row = json.loads(line)
        fields = row['fields']
        ccn = fields['ccn']
        if ccn:
            accepted[ccn] = ('facility:'+ccn, fields['facility_name_as_reported'],
                             row['county_fips'], row['source_url'])
    return accepted


def project():
    sources = {s['source_id']: s for s in json.loads((HERE/'sources.json').read_text())}
    providers = provider_identities()
    records = []
    seen = set()
    with (HERE/'documents.csv').open(newline='') as stream:
        for doc in csv.DictReader(stream):
            key, source_id = doc['document_id'], doc['source_id']
            if key in seen or not doc['document_url'].startswith('https://'):
                raise ValueError(f'Duplicate document or invalid URL: {key}')
            seen.add(key)
            for subject in doc['subjects'].split():
                if subject in COUNTIES:
                    county = subject
                    identity = 'county:'+county
                    label = COUNTIES[county]+' County'
                    identity_url = doc['document_url']
                    unit = 'county'
                    county_basis = 'report_geography'
                else:
                    identity, label, county, identity_url = (LOCAL_SITES[subject] if subject in LOCAL_SITES else providers[subject])
                    unit = 'hospital-site' if subject in LOCAL_SITES else 'cms-reporting-provider'
                    county_basis = 'facility_location'
                if county not in COUNTIES:
                    raise ValueError(f'Outside regional facility scope: {key} {subject}')
                year = doc['document_year'] or None
                fields = dict(document_id=key, title=doc['title'], document_type=doc['document_type'],
                              document_year=int(year) if year else None, cycle_as_reported=doc['cycle_as_reported'] or None,
                              document_scope=doc['scope'], subject_name=label, county_basis=county_basis,
                              subject_evidence_url=identity_url, publisher_index=sources[source_id]['url'],
                              document_sha256=doc['pdf_sha256'] or None)
                if doc['priority_labels']:
                    fields['priority_labels_as_reported'] = doc['priority_labels'].split('|')
                    fields['priority_locator'] = doc['priority_locator']
                if doc['service_area_as_reported']:
                    fields['service_area_as_reported'] = doc['service_area_as_reported']
                if identity.startswith('pa-hospital:'):
                    fields['identity_attribution'] = STATE_ATTRIBUTION
                if identity.startswith('nj-hospital:'):
                    fields['identity_attribution'] = 'New Jersey Department of Health, Acute-Care Facilities.'
                records.append(dict(id=f'hospital-community:{key}:{identity}', source_id=source_id,
                                    subject_id=identity, subject_type=unit, record_type=doc['document_type'],
                                    period_start=year, period_end=year, county_fips=county, status='reported',
                                    source_record_id=key, source_url=doc['document_url'],
                                    source_locator=doc['title']+' — '+label, fields=fields))
    records.sort(key=lambda row: row['id'])
    (HERE/'records.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in records))
    refresh = [dict(source_id=s['source_id'], mode='review', interval_days=90,
                    probes=[s['url']]) for s in sources.values()]
    (HERE/'refresh.json').write_text(json.dumps(refresh, indent=2)+'\n')


if __name__ == '__main__':
    project()
