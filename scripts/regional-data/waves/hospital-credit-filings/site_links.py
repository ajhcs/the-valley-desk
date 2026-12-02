"""Link a Form 990 return to the licensed hospitals listed on its Schedule H.

Run from this directory: python3 site_links.py XML_CACHE --out ../../hospital-coverage/links/credit.jsonl
Only reviewed address, ZIP and filed-name combinations can create a relation.
"""

from argparse import ArgumentParser
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

from collect import FILINGS, NS, ROOT, SOURCE, business, load_xml, value, yes_no

# Source address variants are reviewed against state hospital directory locations.
# Historical names and exact filing-period evidence stay visible on the link.
MATCHES = {
    ('100 EAST LEHIGH AVENUE', '19125'): ('pa:campus-temple-episcopal', 'EPISCOPAL'),
    ('111 SOUTH 11 STREET', '19107'): ('pa:200801', 'THOMAS JEFFERSON'),
    ('111 SOUTH 11TH STREET', '19107'): ('pa:200801', 'THOMAS JEFFERSON'),
    ('1200 OLD YORK ROAD', '19001'): ('pa:270501', 'ABINGTON'),
    ('1201 LANGHORNE-NEWTON ROAD', '19047'): ('pa:710201', 'ST MARY'),
    ('1500 LANSDOWNE AVENUE', '19023'): ('pa:391901', 'MERCY FITZGERALD'),
    ('1600 HADDON AVENUE', '08103'): ('nj:NJ10404', 'OUR LADY OF LOURDES'),
    ('1648 HUNTINGDON PIKE', '19046'): ('pa:083901', 'HOLY REDEEMER'),
    ('18 EAST LAUREL ROAD', '08084'): ('nj:NJ10403', 'KENNEDY'),
    ('218 SUNSET ROAD', '08046'): ('nj:NJ310061', 'LOURDES MEDICAL CENTER OF BURLINGTON'),
    ('2201 CHAPEL AVENUE-WEST', '08002'): ('nj:NJ10401', 'KENNEDY'),
    ('2301 SOUTH BROAD STREET', '19148'): ('pa:campus-jefferson-methodist', 'METHODIST'),
    ('3400 SPRUCE STREET', '19104'): ('pa:341101', 'OF PENN'),
    ('3401 CIVIC CENTER BLVD', '19104'): ('pa:550401', "CHILDREN'S HOSPITAL OF PHILA"),
    ('34TH CIVIC CENTER BLVD', '19104'): ('pa:550401', "CHILDREN'S HOSPITAL OF PHILA"),
    ('34TH ST CIVIC CENTER BLVD', '19104'): ('pa:550401', "CHILDREN'S HOSPITAL OF PHILA"),
    ('34TH STREET CIVIC CENTER BOULEVAR', '19104'): ('pa:550401', "CHILDREN'S HOSPITAL OF PHILA"),
    ('435 HURFFVILLE-CROSSKEYS ROAD', '08012'): ('nj:NJ10802-1', 'KENNEDY'),
    ('5501 OLD YORK ROAD', '19141'): ('pa:270601', 'EINSTEIN'),
    ('559 WEST GERMANTOWN PIKE', '19403'): ('pa:22710101', 'EINSTEIN'),
    ('595 WEST STATE STREET', '18901'): ('pa:300401', 'DOYLESTOWN'),
    ('700 LAWN AVENUE', '18960'): ('pa:071001', 'GRAND VIEW'),
    ('700 MULLICA HILL ROAD', '08062'): ('nj:NJ310069', 'INSPIRA'),
    ('7600 CENTRAL AVENUE', '19111'): ('pa:campus-temple-jeanes', 'JEANES'),
    ('800 SPRUCE STREET', '19107'): ('pa:162701', 'PENNSYLVANIA HOSPITAL'),
    ('900 WALNUT STREET', '19107'): ('pa:campus-jefferson-neuroscience', 'JEFFERSON HOSPITAL FOR NEUROSCIENCE'),
    ('ONE COOPER PLAZA', '08103'): ('nj:NJ10402', 'COOPER'),
}
FACILITY_GROUPS = {'HospitalFacilitiesGrp', 'Form990ScheduleHPartVSectionA', 'Form990ScheduleHPartV'}


def site_links(filing, root, sites):
    for pos, schedule in enumerate(root.iter(NS + 'IRS990ScheduleH'), 1):
        for group in sorted(FACILITY_GROUPS):
            for num, facility in enumerate(schedule.findall(NS + group), 1):
                if yes_no(facility, 'LicensedHospitalInd', 'LicensedHospital') is not True:
                    continue
                address = facility.find(NS + 'USAddress')
                if address is None:
                    address = facility.find(NS + 'Address')
                if address is None:
                    continue
                name = business(facility.find(NS + 'BusinessName')) or business(facility.find(NS + 'Name'))
                street = value(address, 'AddressLine1Txt', 'AddressLine1') or ''
                zip5 = (value(address, 'ZIPCd', 'ZIPCode') or '')[:5]
                match = MATCHES.get((street.upper(), zip5))
                if match is None or name is None or match[1] not in name.upper():
                    continue
                site = sites[match[0]]
                state = value(address, 'StateAbbreviationCd', 'State')
                if site['zip'] != zip5 or site['state'] != state:
                    raise ValueError(f'State roster disagrees with {match[0]} and {street}')
                yield {
                    'site_id': site['site_id'], 'source_id': SOURCE,
                    'subject_id': 'irs-return:' + filing['object_id'], 'scope': 'organization',
                    'evidence_url': filing['archive'],
                    'source_locator': (f"{filing['member']} / IRS990ScheduleH[{pos}] / {group}[{num}]. "
                                       f"Licensed hospital as filed: {name}, {street}, {state} {zip5}. "
                                       "Facility listed on this return. Schedule K amounts apply to the filing organization."),
                }


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument('cache', type=Path)
    cli.add_argument('--out', required=True, type=Path)
    args = cli.parse_args()
    observations = {json.loads(line)['subject_id'] for line in (ROOT / 'records.jsonl').open()}
    sites = {r['site_id']: r for r in map(json.loads, (ROOT.parents[1] / 'hospital-coverage/roster/sites.jsonl').open())}
    links = {}
    for filing in json.loads(FILINGS.read_text()):
        if filing['source_format'] == 'xml' and 'irs-return:' + filing['object_id'] in observations:
            for row in site_links(filing, load_xml(filing, args.cache), sites):
                links.setdefault((row['site_id'], row['subject_id']), row)
    if not links:
        raise ValueError('No linked licensed hospitals on Schedule H')
    with NamedTemporaryFile('w', encoding='utf-8', dir=args.out.parent, delete=False) as out:
        for key in sorted(links):
            out.write(json.dumps(links[key], ensure_ascii=False) + '\n')
    Path(out.name).replace(args.out)
    print(f'{len(links)} site-to-return relationships.')


if __name__ == '__main__':
    main()
