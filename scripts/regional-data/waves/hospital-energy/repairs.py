#!/usr/bin/env python3
"""Quality marks on the Philadelphia building-energy-benchmark records (D059, D060, D158, D276).

Usage: python3 -B repairs.py records.jsonl > records.repaired.jsonl   (idempotent; values are never changed, only marked)
Run it after collect.py. Every mark names its rule so a reader can check it.

Added to each building-energy-benchmark record's `fields`:
  fuels_not_used            fuels whose figure is blank or zero ("not used"; 2013 electricity is "missing" instead)   [D276]
  uses_district_steam       true when a steam figure above zero is reported                                           [D276]
  fuels_usable              false for the four reports whose fuel amounts are in the wrong unit                       [D158]
  fuel_sum_vs_eui_area      ratio of listed fuels to site EUI x floor area, with a plain verdict (2013 excluded)      [D158]
  exclude_from_totals       true when adding this row to a total would count something twice or use a bad figure
  quality_marks             list of plain-language notes
"""
import json, sys

FUELS = {'electricity_kbtu': 'electricity', 'natural_gas_kbtu': 'natural gas', 'fuel_oil_no_2_kbtu': 'fuel oil no. 2', 'district_steam_kbtu': 'district steam'}
# Four reports whose fuel amounts are 10-1000 times other years of the same property (owner typed the wrong unit).
UNIT_ERRORS = {('2561862', '2018'): 'steam 128 billion kBtu against 112 to 144 million in other years',
               ('3117180', '2018'): 'steam 12.4 billion kBtu against about 12 million in neighbouring years',
               ('3117180', '2019'): 'steam 11.6 billion kBtu against about 12 million in neighbouring years',
               ('2848103', '2018'): 'electricity 909.8 million and gas 213.9 million kBtu against about 260 and 2 million in other years'}
COMBINED = '70175892'  # CurtisMainThompson, 2024: one report for Curtis, Main and Thompson
PART_OF_COMBINED = {'3635906', '3632497'}  # Main Building, Thompson Building
FACTOR_2024_NEW = 6846.8  # D060: the filing that uses the 2024 factor 79.65; the other (7,142.2) uses the older 87.77

def mark(rows):
    out = []
    for r in rows:
        if r['record_type'] != 'building-energy-benchmark':
            out.append(r); continue
        f = r['fields']; year = r['period_start'][:4]; pm = f['portfolio_manager_id']; marks = []
        unused = []
        for key, label in FUELS.items():
            v = f.get(key)
            if key == 'electricity_kbtu' and year == '2013' and v is None:
                continue  # missing, not unused
            if v is None or v == 0:
                unused.append(label)
        f['fuels_not_used'] = unused
        if year == '2013' and f.get('electricity_kbtu') is None:
            marks.append('2013 electricity is blank in the city file: missing, not zero. Do not use 2013 fuels for comparisons.')
        f['uses_district_steam'] = bool((f.get('district_steam_kbtu') or 0) > 0)
        f['fuels_usable'] = (pm, year) not in UNIT_ERRORS
        if not f['fuels_usable']:
            marks.append('Fuel amounts are in the wrong unit at the source (' + UNIT_ERRORS[(pm, year)] + '). Leave the fuel fields out of totals; use the published energy per square foot.')
        area, eui = f.get('floor_area_including_parking_sq_ft'), f.get('site_eui_kbtu_per_sq_ft')
        verdict = 'not tested'
        if year == '2013':
            verdict = 'not tested (2013 electricity is missing)'
        elif area and eui:
            total = sum(f.get(k) or 0 for k in FUELS)
            ratio = total / (area * eui)
            f['fuel_sum_vs_eui_area'] = {'ratio': round(ratio, 2)}
            if abs(ratio - 1) > 0.25:
                verdict = 'does not add up: listed fuels are %d%% of site energy per square foot times floor area' % round(ratio * 100)
                marks.append('Listed fuels do not add up to the published energy use intensity (' + verdict.split(': ', 1)[1] + '). A fuel such as chilled water may not be listed. Compare with the published energy per square foot, not a sum of fuels.')
            else:
                verdict = 'adds up within 25%'
        f['fuel_sum_check'] = verdict
        if 'Perelman' in f['property_name'] or pm == '2848414':
            marks.append('Perelman Center rows are doubtful: steam is about equal to electricity in 2023 and 2024.' if year in ('2023', '2024') else 'Perelman Center: see the 2023 and 2024 doubt on steam.')
        exclude = []
        if pm in PART_OF_COMBINED and year == '2024':
            marks.append('Part of the combined Curtis, Main and Thompson report (property %s) for 2024: leave out of totals. The 2024 floor area of 502,642 square feet is the combined building, not this one (169,807 or 171,219 before).' % COMBINED)
            f['part_of_combined_report'] = COMBINED
            exclude.append('part of a combined 2024 report')
            f['floor_area_known_wrong'] = True
        if pm == COMBINED:
            marks.append('Combined report for the Curtis, Main and Thompson buildings: count once.')
        if f.get('submissions_for_property_in_year', 1) > 1:
            if f['total_ghg_emissions_metric_tons_co2e'] == FACTOR_2024_NEW:
                marks.append('One of two 2024 reports for this property. Keep this one: its emissions use the 2024 grid factor (79.65).')
            else:
                marks.append('One of two 2024 reports for this property. Its emissions use the older factor (87.77); 295.4 tons higher than the other. Leave out of totals.')
                exclude.append('superseded duplicate filing')
        if not f['fuels_usable']:
            exclude.append('fuel amounts in the wrong unit (fuel totals only)')
        f['exclude_from_totals'] = bool([e for e in exclude if 'fuel totals only' not in e])
        f['exclude_from_fuel_totals'] = bool(exclude)
        f['exclude_reasons'] = exclude
        f['quality_marks'] = marks
        out.append(r)
    return out

if __name__ == '__main__':
    rows = [json.loads(l) for l in open(sys.argv[1], encoding='utf-8')]
    for r in mark(rows):
        print(json.dumps(r, ensure_ascii=False, separators=(', ', ': ')))
