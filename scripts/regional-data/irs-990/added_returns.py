#!/usr/bin/env python3
"""Rebuild the added IRS Form 990 returns beside the reviewed roster (nothing in roster.json, filings.json,
amounts.json or measures.json is rewritten).

    python3 added_returns.py RAW [--out DIR]

RAW is a folder that holds
    xml/<object id>.xml          every 990 XML named in inventory.json (fetch.py in the same folder makes it)
    inventory.json               object id -> {ein, tax_period, ...} from the IRS yearly indexes and the raw mirror's EIN index
    xml_receipts.json            how each file was fetched (IRS ZIP member or public copy) and its checksum
    zipdirs/*.json               central directories of the IRS ZIP archives (member name, CRC-32)

Writes roster-added.json, filings-added.json, amounts-added.json, measures-added.json (the same shapes as the
reviewed files) and return-status.json (months covered, year end, replaced-by, filed time, blank-or-zero status
of each Schedule H line, mailing county) for every held and added return.

The extraction functions are those of ops/irs_990_history.py, so codes and values are the ones the reviewed files use.
"""
import argparse
import csv
import json
import hashlib
import sys
from datetime import date
from pathlib import Path
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / 'ops'))
import irs_990  # noqa: E402
import irs_990_finance as finance  # noqa: E402
import irs_990_history as history  # noqa: E402

NS = '{http://www.irs.gov/efile}'
REGION = {'42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia',
          '34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer'}
CMS_POS = ('https://data.cms.gov/sites/default/files/2025-08/ab6b6f06-c7e6-49f1-a93d-c4564dfa394f/'
           'Hospital_and_Other_data_Q2_2025.csv')

# County of a city, from the Census place and county of each mailing or hospital address in the returns.
CITY_COUNTY = {
    ('ABINGTON', 'PA'): '42091', ('ALLENTOWN', 'PA'): '42077', ('BENSALEM', 'PA'): '42017', ('BRIDGETON', 'NJ'): '34011',
    ('BROWNS MILLS', 'NJ'): '34005', ('BRYN MAWR', 'PA'): '42091', ('CAMDEN', 'NJ'): '34007', ('CHERRY HILL', 'NJ'): '34007',
    ('CONSHOHOCKEN', 'PA'): '42091', ('DARBY', 'PA'): '42045', ('DOYLESTOWN', 'PA'): '42017', ('EAGLEVILLE', 'PA'): '42091',
    ('EAST NORRITON', 'PA'): '42091', ('ELMER', 'NJ'): '34033', ('FURLONG', 'PA'): '42017', ('HAMILTON', 'NJ'): '34021',
    ('HUNTINGDON VALLEY', 'PA'): '42091', ('LANGHORNE', 'PA'): '42017', ('LANSDALE', 'PA'): '42091', ('LEHIGHTON', 'PA'): '42025',
    ('LIVONIA', 'MI'): '26163', ('MALVERN', 'PA'): '42029', ('MARLTON', 'NJ'): '34005', ('MEADOWBROOK', 'PA'): '42091',
    ('MEDIA', 'PA'): '42045', ('MOUNT HOLLY', 'NJ'): '34005', ('MULLICA HILL', 'NJ'): '34015', ('NEWTOWN SQUARE', 'PA'): '42045',
    ('NORRISTOWN', 'PA'): '42091', ('NOVI', 'MI'): '26125', ('PAOLI', 'PA'): '42029', ('PENNINGTON', 'NJ'): '34021',
    ('PHILADELPHIA', 'PA'): '42101', ('PHILADEPHIA', 'PA'): '42101', ('PHOENIXVILLE', 'PA'): '42029', ('PLAINSBORO', 'NJ'): '34023',
    ('POTTSTOWN', 'PA'): '42091', ('PRINCETON', 'NJ'): '34021', ('QUAKERTOWN', 'PA'): '42017', ('RADNOR', 'PA'): '42045',
    ('READING', 'PA'): '42011', ('ROCKLEDGE', 'PA'): '42091', ('ROYERSFORD', 'PA'): '42091', ('SALEM', 'NJ'): '34033',
    ('SELLERSVILLE', 'PA'): '42017', ('STRATFORD', 'NJ'): '34007', ('TAMPA', 'FL'): '12057', ('TRENTON', 'NJ'): '34021',
    ('TURNERSVILLE', 'NJ'): '34015', ('VINELAND', 'NJ'): '34011', ('VOORHEES', 'NJ'): '34007', ('WEST CHESTER', 'PA'): '42029',
    ('WILLINGBORO', 'NJ'): '34005', ('WILMINGTON', 'DE'): '10003', ('WYNNEWOOD', 'PA'): '42091',
    # Bethlehem straddles two counties and is left blank on purpose.
}
COUNTY_NAME = {**REGION, '34011': 'Cumberland', '34033': 'Salem', '34023': 'Middlesex', '42077': 'Lehigh', '42011': 'Berks',
               '42025': 'Carbon', '26163': 'Wayne', '26125': 'Oakland', '12057': 'Hillsborough', '10003': 'New Castle'}

# Filers added to the reviewed roster. role: hospital-operator files for hospitals it runs; parent-system and
# university files for an organization that owns or controls hospital filers.
ADDED = {
    '230596940': ('hospital-operator', 'Jefferson Health - Northeast (Aria Health until 2016)'),
    '232239131': ('parent-system', 'Jefferson Health - Northeast System (Aria Health System until 2016)'),
    '231352651': ('university', 'Thomas Jefferson University'),
    '232290323': ('parent-system', 'Jefferson Health Corporation (Albert Einstein Healthcare Network until 2022)'),
    '231381447': ('hospital-operator', 'Kensington Hospital'),
    '232331531': ('parent-system', 'Main Line Health Inc'),
    '232814503': ('parent-system', 'Main Line Health System'),
    '231529076': ('hospital-operator', 'Riddle Memorial Hospital'),
    '231352156': ('hospital-operator', 'The American Oncologic Hospital (Fox Chase Cancer Center)'),
    '232467337': ('parent-system', 'Fox Chase Network Inc'),
    '232825881': ('parent-system', 'Temple University Health System Inc'),
    '883577015': ('hospital-operator', 'CHH Community Health (Temple Health Chestnut Hill Hospital)'),
    '223524939': ('parent-system', 'Virtua Health Inc'),
    '232794121': ('hospital-operator', 'Nazareth Hospital'),
    '232212638': ('parent-system', 'Trinity Health of the Mid-Atlantic (Mercy Health System of Southeastern Pennsylvania until 2018)'),
    '351443425': ('parent-system', 'Trinity Health Corporation'),
    '232201344': ('parent-system', 'Tower Health (Reading Health System until 2017)'),
    '231550955': ('hospital-operator', 'Deborah Heart and Lung Center'),
    '231352115': ('hospital-operator', 'Eagleville Hospital'),
    '231894907': ('hospital-operator', 'Montgomery County Emergency Service Inc'),
    '236000204': ('hospital-operator', 'City of Philadelphia Trustee Administering Wills Eye Hospital'),
    '231352203': ('hospital-operator', "St. Luke's Quakertown Hospital"),
    '231352213': ('parent-system', "St. Luke's Hospital of Bethlehem PA"),
    '232384282': ('parent-system', "St. Luke's Health Network Inc"),
    '263359979': ('hospital-operator', 'Lansdale Hospital Corporation (Jefferson Lansdale)'),
    '208283421': ('hospital-operator', 'Philadelphia Post-Acute Partners LLC (Good Shepherd Penn Partners)'),
    '231476328': ('hospital-operator', 'The Magee Memorial Hospital for Convalescents (Magee Rehabilitation Hospital)'),
    '883155785': ('hospital-operator', 'ChristianaCare West Grove Inc'),
    '210634572': ('hospital-operator', 'Robert Wood Johnson University Hospital at Hamilton'),
    '362193608': ('parent-system', 'Shriners Hospitals for Children'),
    '510103684': ('parent-system', 'ChristianaCare Health Services Inc'),
    '222442036': ('parent-system', 'Kennedy Health System Inc'),
    '208065139': ('hospital-operator', 'Prime Healthcare Foundation Inc (lists Lower Bucks Hospital, Bristol PA, in Schedule H Part V)'),
    '204193243': ('hospital-operator', 'Einstein Medical Center Montgomery (own returns to June 2012, then in the Einstein group return)'),
    '231396794': ('hospital-operator', 'Albert Einstein Medical Center (own returns to June 2012, then in the Einstein group return)'),
}


def text(element, path):
    for part in path.split('/'):
        element = element.find(NS + part) if element is not None else None
    return element.text.strip() if element is not None and element.text and element.text.strip() else None


def header_facts(root):
    header = root.find(NS + 'ReturnHeader')
    first = lambda *paths: next((text(header, p) for p in paths if text(header, p)), None)
    form = root.find(NS + 'ReturnData/' + NS + 'IRS990')
    return {
        'name': first('Filer/BusinessName/BusinessNameLine1Txt', 'Filer/BusinessName/BusinessNameLine1', 'Filer/Name/BusinessNameLine1'),
        'city': first('Filer/USAddress/CityNm', 'Filer/USAddress/City'),
        'state': first('Filer/USAddress/StateAbbreviationCd', 'Filer/USAddress/State'),
        'zip': first('Filer/USAddress/ZIPCd', 'Filer/USAddress/ZIPCode'),
        'begin': first('TaxPeriodBeginDt', 'TaxPeriodBeginDate'), 'end': first('TaxPeriodEndDt', 'TaxPeriodEndDate'),
        'filed_ts': first('ReturnTs'),
        'amended': any((text(e, 'AmendedReturnInd') or text(e, 'AmendedReturn') or '').lower() in ('true', '1', 'x')
                       for e in (header, form) if e is not None),
        'final': (text(form, 'FinalReturnInd') or text(form, 'FinalReturn') or '').lower() in ('true', '1', 'x') if form is not None else False,
        'change_of_period': None,
    }


def hospital_facilities(root):
    schedule = root.find(NS + 'ReturnData/' + NS + 'IRS990ScheduleH')
    found = []
    if schedule is None:
        return found
    for group in schedule.findall(NS + 'HospitalFacilitiesGrp'):
        found.append({'name': text(group, 'BusinessName/BusinessNameLine1Txt'), 'city': text(group, 'USAddress/CityNm'),
                      'state': text(group, 'USAddress/StateAbbreviationCd'), 'zip': text(group, 'USAddress/ZIPCd'),
                      'license': text(group, 'StateLicenseNum'), 'address': text(group, 'USAddress/AddressLine1Txt')})
    return found


def county_of(city, state):
    return CITY_COUNTY.get(((city or '').upper().strip(), state))


# --- Schedule H lines: reported, zero or not reported --------------------------------------------------------
LINE_GROUPS = dict(irs_990.SCHEDULE_FIELDS)


def line_statuses(root):
    """For each Schedule H net-expense line say whether the filer wrote a number, wrote zero, or left it out.

    The group or its net-expense element missing is "not_reported"; the element present with 0 is "zero"."""
    schedule = root.find(NS + 'ReturnData/' + NS + 'IRS990ScheduleH')
    if schedule is None:
        return None
    out = {}
    for code, group_tag in LINE_GROUPS.items():
        legacy = finance.LEGACY_H_GROUPS[code]
        value = None
        group_seen = False
        for tag in dict.fromkeys((group_tag, legacy)):
            group = schedule.find(NS + tag)
            if group is None:
                continue
            group_seen = True
            for leaf in finance.H_NET:
                raw = text(group, leaf)
                if raw is not None:
                    value = int(float(raw))
        if value is None:
            out[code] = 'not_reported_group_empty' if group_seen else 'not_reported'
        else:
            out[code] = 'zero' if value == 0 else 'reported'
    return out


def subtotal_note(root, statuses):
    """When Medicaid is blank, say whether the printed subtotal equals the other parts (so nothing was reported)."""
    if statuses is None or not statuses.get('unreimbursed-medicaid', '').startswith('not_reported'):
        return None
    schedule = root.find(NS + 'ReturnData/' + NS + 'IRS990ScheduleH')

    def net(code):
        for tag in dict.fromkeys((LINE_GROUPS[code], finance.LEGACY_H_GROUPS[code])):
            group = schedule.find(NS + tag)
            for leaf in finance.H_NET:
                raw = text(group, leaf) if group is not None else None
                if raw is not None:
                    return int(float(raw))
        return None
    parts = [net('financial-assistance')]
    total = net('financial-assistance-and-means-tested-programs')
    if total is None:
        return 'subtotal_not_printed'
    return ('subtotal_equals_charity_care_alone_so_nothing_reported_for_medicaid' if parts[0] is not None and parts[0] == total
            else 'subtotal_differs_from_charity_care_alone_so_medicaid_blank_is_unknown')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raw', type=Path)
    parser.add_argument('--out', type=Path, default=HERE)
    args = parser.parse_args()
    raw, out = args.raw, args.out

    roster = json.loads((HERE / 'roster.json').read_text())
    held = json.loads((HERE / 'filings.json').read_text())
    held_amounts = dict(json.loads((HERE / 'amounts.json').read_text()))
    held_measures = json.loads((HERE / 'measures.json').read_text())
    columns = {c['field']: c for c in json.loads(history.MAP_FILE.read_text())['measure']['columns']}
    inventory = json.loads((raw / 'inventory.json').read_text())
    receipts = json.loads((raw / 'xml_receipts.json').read_text())
    held_ids = {f['object_id'] for f in held if f['source_format'] == 'xml'}
    specs = {s['ein']: s for s in roster}

    def xml_bytes(oid):
        return (raw / 'xml' / f'{oid}.xml').read_bytes()

    # ---- roster-added: one entry per added filer from its latest return -----------------------------------
    latest = {}
    for oid, item in inventory.items():
        if item['ein'] in ADDED and (item['ein'] not in latest or item['tax_period'] > inventory[latest[item['ein']]]['tax_period']):
            latest[item['ein']] = oid
    added_specs = {}
    for ein, (role, label) in sorted(ADDED.items()):
        oid = latest.get(ein)
        if oid is None:
            continue
        root = ET.fromstring(xml_bytes(oid))
        facts = header_facts(root)
        facilities = []
        for entry in hospital_facilities(root):
            fips = county_of(entry['city'], entry['state'])
            if fips in REGION and entry['name'] and entry['zip']:
                facilities.append({'name': entry['name'].title() if entry['name'].isupper() else entry['name'],
                                   'filed_name': entry['name'], 'city': entry['city'], 'state': entry['state'], 'zip': entry['zip'],
                                   'county_fips': fips, 'section': 'A', 'regional_evidence': CMS_POS})
        mailing_fips = county_of(facts['city'], facts['state'])
        spec = {'ein': ein, 'name': facts['name'], 'county_fips': mailing_fips, 'mailing_city': facts['city'].title(),
                'mailing_state': facts['state'], 'tax_period': inventory[oid]['tax_period'], 'object_id': oid,
                'role': role, 'label': label, 'regional_evidence': CMS_POS}
        if facilities:
            spec['facilities'] = facilities
        added_specs[ein] = spec
    (out / 'roster-added.json').write_text(json.dumps([added_specs[e] for e in sorted(added_specs)], indent=2, ensure_ascii=False) + '\n')
    all_specs = {**specs, **added_specs}

    # ---- parse every return that is new --------------------------------------------------------------------
    todo = sorted(oid for oid, item in inventory.items() if item['ein'] in all_specs and oid not in held_ids)
    documents = []
    for oid in todo:
        item = inventory[oid]
        data = xml_bytes(oid)
        receipt = receipts[oid]
        sha = hashlib.sha256(data).hexdigest()
        irs_zip = receipt.get('irs_zip')
        zip_member = receipt.get('irs_member')
        if irs_zip and receipt.get('irs_sha256') == sha:
            archive, member = irs_zip, zip_member
        else:
            archive = receipt.get('mirror_url') or history.MIRROR_XML + oid + '_public.xml'
            member = oid + '_public.xml'
        entry = {'ein': item['ein'], 'tax_period': item['tax_period'], 'sha256': sha, 'archive': archive, 'member': member,
                 'indexes': ([{'url': f'{irs_990.ARCHIVE}/{item["irs_index_year"]}/index_{item["irs_index_year"]}.csv',
                               'batch': item.get('irs_batch')}] if item.get('irs_index_year') else [])}
        spec = all_specs[item['ein']]
        spec_for_record = {**spec, 'mailing_city': spec['mailing_city'], 'mailing_state': spec['mailing_state']}
        record, sections = history.document_record(oid, entry, ET.fromstring(data), spec_for_record, None)
        record['index_sources'] = record['index_sources'] or [history.MIRROR_INDEX + item['ein']]
        record['name'] = record['name'] or header_facts(ET.fromstring(data))['name']  # 2010-2012 schema keeps the name under Filer/Name
        documents.append((record, sections))
    documents.sort(key=lambda d: (d[0]['ein'], d[0]['period_end'], d[0]['object_id']))

    # Repeated-group ordinals follow the reviewed files: groups repeated in any held or added return.
    repeats = set()
    held_docs = {}
    for filing in held:
        if filing['source_format'] != 'xml':
            continue
        root = ET.fromstring(xml_bytes(filing['object_id']))
        held_docs[filing['object_id']] = [e for e in (root.find(NS + 'ReturnData/' + NS + 'IRS990'),
                                                      root.find(NS + 'ReturnData/' + NS + 'IRS990ScheduleH')) if e is not None]
        for section in held_docs[filing['object_id']]:
            repeats |= set(finance.repeated_groups(section))
    held_repeats = set(repeats)
    # The two 2010-2012 Einstein hospital filers use groups that would renumber paths in reviewed returns, so
    # they are left out of the repeated-group set (their repeats are numbered only if the reviewed set repeats them).
    for record, sections in documents:
        if record['ein'] in ('204193243', '231396794'):
            continue
        for section in sections:
            repeats |= set(finance.repeated_groups(section))
    # The reviewed values must come out unchanged under the wider set, or the added codes would not line up.
    changed = 0
    for oid, sections in held_docs.items():
        amounts, _ = finance.extract_amounts(sections, repeats, columns)
        if amounts != {k: v for k, v in held_amounts[oid].items()}:
            changed += 1
    if changed:
        raise ValueError(f'{changed} reviewed returns would change under the wider repeated-group set')
    catalogue = {}
    added_amounts = []
    for record, sections in documents:
        amounts, measures = finance.extract_amounts(sections, repeats, columns)
        if not amounts:
            raise ValueError(f'No amounts in {record["object_id"]}')
        for code, details in measures.items():
            existing = catalogue.setdefault(code, details)
            if existing['unit'] != details['unit']:
                raise ValueError(f'Inconsistent unit for {code}')
            existing['paths'] = sorted(set(existing['paths'] + details['paths']))
        added_amounts.append([record['object_id'], amounts])
    new_measures = {code: details for code, details in sorted(catalogue.items()) if code not in held_measures}
    for code, details in catalogue.items():
        if code in held_measures and held_measures[code]['unit'] != details['unit']:
            raise ValueError(f'Added unit disagrees with reviewed measure {code}')
    history.write_lines(out / 'filings-added.json', [d[0] for d in documents])
    history.write_lines(out / 'amounts-added.json', sorted(added_amounts))
    (out / 'measures-added.json').write_text(json.dumps(new_measures, indent=2, ensure_ascii=False, sort_keys=True) + '\n')
    print(json.dumps({'added_filers': len(added_specs), 'added_returns': len(documents),
                      'new_measure_codes': len(new_measures), 'reviewed_values_unchanged': True}))


if __name__ == '__main__':
    main()
