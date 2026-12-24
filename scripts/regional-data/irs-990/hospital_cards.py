#!/usr/bin/env python3
"""Sort every open hospital card into: return loaded, does not file (for-profit / government / part of another filer),
files but not loaded, or unresolved (D134, D061).

    python3 hospital_cards.py RAW CARDS [--out DIR] [--evidence evidence.json]

CARDS is cards.json: one object per open card {id, ccn, name, type, county_fips, ownership, card_ein[], sites[], reviewed[]}
taken from the lab database (lab.hospitals body.identifiers.ein, body.sites, and institution_identifiers with
namespace irs-ein and role reviewed-*).  A card is linked to a return in this order of strength:
 1. its own tax number belongs to a loaded filer;
 2. the state licence number of one of its sites is printed in Schedule H Part V section A of a loaded return;
 3. otherwise the card is sorted by primary-source evidence in evidence.json (hand-checked pages and filings).
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import added_returns as ar  # noqa: E402


def licence(text):
    digits = re.sub(r'\D', '', text or '')
    return digits.lstrip('0') or None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raw', type=Path)
    parser.add_argument('cards', type=Path)
    parser.add_argument('--out', type=Path, default=HERE)
    parser.add_argument('--evidence', type=Path, default=HERE / 'hospital-card-evidence.json')
    args = parser.parse_args()
    out = args.out
    filings = json.loads((HERE / 'filings.json').read_text())
    xml_filings = [f for f in filings if f['source_format'] == 'xml']
    loaded = defaultdict(lambda: {'returns': 0, 'first': None, 'last': None, 'name': None})
    for f in filings:
        entry = loaded[f['ein']]
        entry['returns'] += 1
        entry['name'] = f['name']
        entry['first'] = min(filter(None, [entry['first'], f['period_end']]))
        entry['last'] = max(filter(None, [entry['last'], f['period_end']]))
    listed = defaultdict(list)  # licence -> [(ein, facility, object id, period_end)]
    seen = set()
    for f in sorted(xml_filings, key=lambda f: f['period_end']):
        root = ET.parse(args.raw / 'xml' / f'{f["object_id"]}.xml').getroot()
        for h in ar.hospital_facilities(root):
            key = (f['ein'], licence(h['license']), (h['name'] or '').upper())
            if licence(h['license']) and key not in seen:
                seen.add(key)
                listed[licence(h['license'])].append({'filer_ein': f['ein'], 'facility_as_filed': h['name'], 'city': h['city'],
                                                      'state': h['state'], 'first_object_id': f['object_id'], 'first_year_end': f['period_end']})
    evidence = json.loads(args.evidence.read_text()) if args.evidence.exists() else {}
    cards = json.loads(args.cards.read_text())
    result = []
    for c in cards:
        own = [e for e in dict.fromkeys([*c['card_ein'], *(r['ein'] for r in c['reviewed'])]) if e in loaded]
        site_licences = {licence(s.split(':')[-1].removeprefix('NJ')) for s in c['sites'] if re.fullmatch(r'site:(pa|nj):(NJ)?\d+[A-Z]?', s)}
        matches = [m for lic in site_licences if lic for m in listed.get(lic, [])]
        if not matches:  # PA site ids carry two extra digits after the licence printed on Schedule H
            matches = [m for lic in site_licences if lic for k, v in listed.items() if len(lic) == len(k) + 2 and lic.startswith(k) for m in v]
        row = {'card_id': c['id'], 'ccn': c['ccn'], 'name': c['name'], 'type': c['type'], 'county_fips': c['county_fips'],
               'medicare_ownership_label': c['ownership'], 'tax_numbers_on_card': c['card_ein'],
               'reviewed_tax_numbers': sorted({r['ein'] for r in c['reviewed']})}
        seen_f = {}
        for m in matches:
            seen_f.setdefault(m['filer_ein'], m)
        filers = [{'ein': e, 'filer': loaded[e]['name'], 'returns': loaded[e]['returns'], 'first_year_end': loaded[e]['first'],
                   'last_year_end': loaded[e]['last'], 'link': 'card_tax_number'} for e in own]
        filers += [{'ein': e, 'filer': loaded[e]['name'], 'returns': loaded[e]['returns'], 'first_year_end': loaded[e]['first'],
                    'last_year_end': loaded[e]['last'], 'link': 'listed_in_schedule_h_part_v', 'facility_as_filed': m['facility_as_filed'],
                    'city': m['city'], 'first_listed_in_return': m['first_object_id'], 'first_listed_year_end': m['first_year_end']}
                   for e, m in seen_f.items() if e not in own]
        if filers:
            row.update(status='return_loaded', basis='own_tax_number_matches_loaded_filer' if own else 'listed_in_schedule_h_part_v_of_loaded_return', filers=filers)
        else:
            ev = evidence.get(c['id'])
            if ev is None:
                row.update(status='unresolved', basis='no_evidence_recorded')
            else:
                row.update(ev)
                row['filers'] = [{**f, 'filer': loaded[f['ein']]['name'], 'returns': loaded[f['ein']]['returns'],
                                  'first_year_end': loaded[f['ein']]['first'], 'last_year_end': loaded[f['ein']]['last'],
                                  'link': 'name_and_city_match'} for f in ev.get('filers', [])]
        result.append(row)
    counts = defaultdict(int)
    for r in result:
        counts[(r['status'], r.get('basis') or r.get('reason'))] += 1
    # Einstein: one group return covers the Philadelphia and Montgomery hospitals (and Elkins Park until June 2023). D061.
    group = '465338502'
    years = []
    for f in sorted((f for f in xml_filings if f['ein'] == group), key=lambda f: f['period_end']):
        root = ET.parse(args.raw / 'xml' / f'{f["object_id"]}.xml').getroot()
        years.append({'year_end': f['period_end'], 'object_id': f['object_id'],
                      'schedule_h_part_v_facilities': [{'name': h['name'], 'city': h['city'], 'state_license_as_filed': h['license']}
                                                       for h in ar.hospital_facilities(root)]})
    relation = {'group_return_ein': group, 'group_return_name': loaded[group]['name'],
                'covers': [{'hospital': 'Albert Einstein Medical Center (Jefferson Einstein Philadelphia)', 'card_id': 'facility:390142', 'own_ein': '231396794', 'own_returns_through': '2012-06-30', 'state_license': '270601'},
                           {'hospital': 'Einstein Medical Center Montgomery (Jefferson Einstein Montgomery)', 'card_id': 'facility:390329', 'own_ein': '204193243', 'own_returns_through': '2012-06-30', 'state_license': '227101'},
                           {'hospital': 'Einstein Medical Center Elkins Park', 'card_id': None, 'own_ein': None, 'state_license': '840154', 'note': 'Third licence listed in the year-ended 2014-06-30 and 2015-06-30 group returns only (later returns list two hospitals); the 2025 return text says its Elkins Park campus operated until June 30, 2023'}],
                'by_year': years,
                'basis': 'Schedule H Part V section A of each group return; licence numbers match the card site ids (270601; 227101 is the printed form of 22710101)'}
    # The words each hospital page prints. Nothing is claimed beyond the evidence level.
    group_cards = {x['card_id'] for x in relation['covers'] if x['card_id']}
    reasons = {'government': 'Does not file: government hospital',
               'for-profit-or-llc-without-own-form-990': 'Does not file its own Form 990: operated by a for-profit company or LLC',
               'for-profit-per-medicare-label-only': 'Medicare lists it as for-profit'}
    compact = []
    for r in result:
        years = lambda f: f['last_year_end'][:4] if f['first_year_end'][:4] == f['last_year_end'][:4] else f['first_year_end'][:4] + '–' + f['last_year_end'][:4]
        if r['status'] == 'return_loaded':
            label = 'Return loaded'
            if r['card_id'] in group_cards:
                label = 'Covered by the Einstein group return'
        elif r['ccn'] == '394057':
            label = 'No Form 990 return was found'
        else:
            label = reasons[r['reason']]
        compact.append({'ccn': r['ccn'], 'status': r['status'], 'label': label,
                        'filers': [{'ein': f['ein'], 'name': f['filer'], 'years': years(f)} for f in r.get('filers', []) if 'returns' in f]})
    (out / 'hospital-return-status.json').write_text(json.dumps(compact, separators=(',', ':'), ensure_ascii=False) + '\n')
    (out / 'einstein-group-relation.json').write_text(json.dumps(relation, indent=1, ensure_ascii=False) + '\n')
    (out / 'hospital-card-returns.json').write_text(json.dumps(result, indent=1, ensure_ascii=False) + '\n')
    print(json.dumps({f'{k[0]} / {k[1]}': v for k, v in sorted(counts.items(), key=str)}, indent=1))
    return result


if __name__ == '__main__':
    main()
