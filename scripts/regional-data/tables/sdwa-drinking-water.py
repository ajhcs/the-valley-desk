#!/usr/bin/env python3
"""Builds sdwa-drinking-water-systems.csv.gz (Sites) and sdwa-drinking-water-county.csv.gz (Values).

Usage: sdwa-drinking-water.py RAW_DIR [OUT_DIR]
RAW_DIR holds SDWA_latest_downloads.zip from https://echo.epa.gov/files/echodownloads/SDWA_latest_downloads.zip (EPA ECHO bulk download of SDWIS Federal).
Standard library only. Contact names, e-mail addresses and telephone numbers in the public water system file are never read into the output.
Rules (also printed in the dataset notice):
 - A system belongs to a county when the geographic-areas file lists that county as served (area type CN). A system serving several counties has a row for each (id PWSID:county_fips) and is counted in each county.
 - Only systems with activity code A (active) are listed; the county table counts violations of every system that has ever served the county.
 - Violations are counted by the year their non-compliance period began (2016 to 2026). 'Health-based' is the file's own flag.
 - PFAS: if ucmr5-occurrence-data-by-state.zip (EPA UCMR 5 occurrence data) is in RAW_DIR, each tested system's highest detected result per compound is added in ng/L; detected means at or above the method reporting level. Only systems required to test (all large and a sample of small ones) have results.
 - Lead 90th percentile (contaminant code PB90) is the system's most recent reported result; comparison benchmark 0.015 mg/L (15 micrograms per litre).
"""
import csv, gzip, io, json, os, sys, zipfile, collections, statistics

NINE = {'42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia',
        '34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer'}
STATE = {'42': 'PA', '34': 'NJ'}
TYPES = {'CWS': 'Community water system', 'NTNCWS': 'Non-transient non-community system (schools, workplaces)', 'TNCWS': 'Transient non-community system (campgrounds, restaurants, rest stops)'}
SRC = {'GW': 'groundwater', 'SW': 'surface water', 'GWP': 'groundwater purchased', 'SWP': 'surface water purchased', 'GU': 'groundwater under the influence of surface water'}

def rows(z, name):
    with z.open(name) as f:
        r = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', errors='replace'))
        yield from r

def date_year(s):
    return s[-4:] if s and len(s) >= 8 else ''

def mdy(s):
    return s[-4:] + '-' + s[:2] + '-' + s[3:5] if s and len(s) == 10 else ''

def sample_attributes(a, result=None, above=None):
    a['Counting unit'] = 'One PWSID across all listed counties. Population covers the full system and can overlap.'
    a['Record date meaning'] = 'System last reported date, separate from sampling'
    if result is None:
        a['Lead sampling'] = 'Unknown — no result in this file'
        return
    period = result.split(', sampling ')[1]
    a['Lead, system tap 90th percentile (mg/L)'] = result
    a['Lead above 0.015 mg/L (benchmark only)'] = f"{above} · {period} · {a['System type']}"


def county_mark(measure):
    note = 'Systems can repeat across counties. Do not sum counties.'
    if measure == 'sdwa-community-population':
        return note + ' Full system populations can overlap and do not count unique residents.'
    if measure.startswith('sdwa-lead'):
        return note + ' Latest sampling periods vary by system and can date back decades. Benchmark only.'
    if measure.startswith('ucmr5'):
        return note + ' Treated water at distribution entry points.'
    return note


def main(raw, out):
    z = zipfile.ZipFile(os.path.join(raw, 'SDWA_latest_downloads.zip'))
    fips = lambda r: ('42' if r['PWSID'][:2] == 'PA' else '34') + r['ANSI_ENTITY_CODE']
    served = collections.defaultdict(set)
    for r in rows(z, 'SDWA_GEOGRAPHIC_AREAS.csv'):
        if r['PWSID'][:2] in ('PA', 'NJ') and r['AREA_TYPE_CODE'] == 'CN' and fips(r) in NINE:
            served[r['PWSID']].add(fips(r))
    pws = {}
    for r in rows(z, 'SDWA_PUB_WATER_SYSTEMS.csv'):
        if r['PWSID'] in served:
            pws[r['PWSID']] = {k: r[k] for k in ('PWS_NAME', 'PWS_ACTIVITY_CODE', 'PWS_TYPE_CODE', 'GW_SW_CODE', 'POPULATION_SERVED_COUNT', 'SERVICE_CONNECTIONS_COUNT',
                                                'OWNER_TYPE_CODE', 'CITY_NAME', 'ZIP_CODE', 'FIRST_REPORTED_DATE', 'LAST_REPORTED_DATE', 'PWS_DEACTIVATION_DATE', 'IS_SCHOOL_OR_DAYCARE_IND', 'PRIMARY_SOURCE_CODE')}
    codes = {r['VALUE_CODE']: r['VALUE_DESCRIPTION'] for r in rows(z, 'SDWA_REF_CODE_VALUES.csv') if r['VALUE_TYPE'] == 'CONTAMINANT_CODE'}
    owner = {r['VALUE_CODE']: r['VALUE_DESCRIPTION'] for r in rows(z, 'SDWA_REF_CODE_VALUES.csv') if r['VALUE_TYPE'] == 'OWNER_TYPE_CODE'}
    # lead 90th percentile: latest sampling period per system
    lead = {}
    for r in rows(z, 'SDWA_LCR_SAMPLES.csv'):
        if r['PWSID'] in pws and r['CONTAMINANT_CODE'] == 'PB90' and r['SAMPLE_MEASURE'] not in ('',):
            end = mdy(r['SAMPLING_END_DATE'])
            if r['PWSID'] not in lead or end > lead[r['PWSID']][0]:
                v = float(r['SAMPLE_MEASURE']); u = r['UNIT_OF_MEASURE']
                v = v / 1000 if u.lower() in ('ug/l', 'ppb') else v
                lead[r['PWSID']] = (end, mdy(r['SAMPLING_START_DATE']), v, r['RESULT_SIGN_CODE'])
    # UCMR 5 PFAS at the entry point to the distribution system
    pf = collections.defaultdict(lambda: collections.defaultdict(lambda: {'n': 0, 'det': 0, 'max': None, 'mrl': None})); pf_years = set()
    zp = os.path.join(raw, 'ucmr5-occurrence-data-by-state.zip')
    if os.path.exists(zp):
        uz = zipfile.ZipFile(zp)
        with uz.open('UCMR5_All_MA_WY.txt') as f:
            for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1'), delimiter='\t'):
                if r['PWSID'] in pws and r['Contaminant'] != 'lithium':
                    g = pf[r['PWSID']][r['Contaminant']]; g['n'] += 1; pf_years.add(r['CollectionDate'][-4:])
                    mrl = float(r['MRL']) * 1000
                    g['mrl'] = mrl
                    if r['AnalyticalResultsSign'] == '=' and r['AnalyticalResultValue']:
                        v = float(r['AnalyticalResultValue']) * 1000; g['det'] += 1
                        g['max'] = v if g['max'] is None or v > g['max'] else g['max']
    # violations
    seen = set(); by_year = collections.defaultdict(lambda: collections.Counter()); sysyear = collections.defaultdict(set)
    recent = collections.defaultdict(collections.Counter); open_hb = collections.Counter()
    for r in rows(z, 'SDWA_VIOLATIONS_ENFORCEMENT.csv'):
        p = r['PWSID']
        if p not in pws or r['VIOLATION_ID'] in seen and (p, r['VIOLATION_ID']) in seen:
            continue
        key = (p, r['VIOLATION_ID'])
        if key in seen:
            continue
        seen.add(key)
        y = date_year(r['NON_COMPL_PER_BEGIN_DATE'])
        if not y or not ('2016' <= y <= '2026'):
            continue
        hb = r['IS_HEALTH_BASED_IND'] == 'Y'
        for c in served[p]:
            by_year[(c, y)]['all'] += 1
            if hb:
                by_year[(c, y)]['health'] += 1; sysyear[(c, y)].add(p)
        if hb:
            recent[p][codes.get(r['CONTAMINANT_CODE'], 'contaminant ' + r['CONTAMINANT_CODE'])] += 1
            if r['VIOLATION_STATUS'] in ('Unaddressed', 'Addressed'):
                open_hb[p] += 1
    # sites
    sites = []
    for p in sorted(pws):
        s = pws[p]
        if s['PWS_ACTIVITY_CODE'] != 'A':
            continue
        for c in sorted(served[p]):
            a = {'System type': TYPES.get(s['PWS_TYPE_CODE'], s['PWS_TYPE_CODE']), 'Population served': s['POPULATION_SERVED_COUNT'], 'Service connections': s['SERVICE_CONNECTIONS_COUNT'],
                 'Water source': SRC.get(s['GW_SW_CODE'], s['GW_SW_CODE']), 'Ownership': owner.get(s['OWNER_TYPE_CODE'], s['OWNER_TYPE_CODE']),
                 'Counties served': ', '.join(NINE[x] + ' ' + STATE[x[:2]] for x in sorted(served[p])), 'Federal system ID (PWSID)': p,
                 'Health-based violations beginning 2016-2026': str(sum(recent[p].values())),
                 'Unresolved health-based violations': str(open_hb[p]),
                 'Publisher data as of': 'SDWIS Federal via EPA ECHO, quarter 2026Q3'}
            if s['IS_SCHOOL_OR_DAYCARE_IND'] == 'Y':
                a['School or daycare'] = 'yes'
            if recent[p]:
                a['Contaminants in health-based violations'] = '; '.join('%s (%d)' % (k, v) for k, v in recent[p].most_common(4))
            if p in pf:
                det = {k: g for k, g in pf[p].items() if g['det']}
                a['PFAS at distribution entry points, UCMR 5 (%s to %s)' % (min(pf_years), max(pf_years))] = ('detected: ' + '; '.join('%s %g ng/L at most' % (k, g['max']) for k, g in sorted(det.items())) if det else 'none detected at or above the reporting levels') + ' (%d compounds tested)' % len(pf[p])
            if p in lead:
                end, start, v, sign = lead[p]
                sample_attributes(a, '%s%g, sampling %s to %s' % (sign, v, start, end), 'yes' if v > 0.015 else 'no')
            else:
                sample_attributes(a)
            sites.append([p + ':' + c, s['PWS_NAME'].title() if s['PWS_NAME'].isupper() else s['PWS_NAME'], TYPES.get(s['PWS_TYPE_CODE'], s['PWS_TYPE_CODE']), '', s['CITY_NAME'].title(), s['ZIP_CODE'][:5], c, '', '', mdy(s['LAST_REPORTED_DATE']),
                          json.dumps(a, ensure_ascii=False, sort_keys=True)])
    # values
    vals = []
    def add(c, measure, label, unit, period, other, value):
        vals.append(['county', c, NINE[c] + ' County, ' + STATE[c[:2]], c, measure, label, unit, 'Drinking water', period, '', '', '', ' · '.join(filter(None, (other, county_mark(measure)))), value, '', '', 'reported'])
    stat = collections.defaultdict(collections.Counter); pop = collections.Counter()
    for p, s in pws.items():
        if s['PWS_ACTIVITY_CODE'] != 'A':
            continue
        for c in served[p]:
            stat[c][s['PWS_TYPE_CODE']] += 1
            if s['PWS_TYPE_CODE'] == 'CWS':
                pop[c] += int(s['POPULATION_SERVED_COUNT'] or 0)
    for c in sorted(NINE):
        for t, n in sorted(stat[c].items()):
            add(c, 'sdwa-active-systems', 'Active public water systems', 'systems', '2026Q3', TYPES.get(t, t), n)
        add(c, 'sdwa-community-population', 'Population served by active community systems (full systems, possible overlap)', 'people', '2026Q3', '', pop[c])
        for y in range(2016, 2027):
            cnt = by_year.get((c, str(y)), collections.Counter())
            add(c, 'sdwa-violations', 'Drinking water violations that began in the year', 'violations', str(y), '', cnt['all'])
            add(c, 'sdwa-health-violations', 'Health-based drinking water violations that began in the year', 'violations', str(y), '', cnt['health'])
            add(c, 'sdwa-systems-health-violation', 'Systems with a health-based violation that began in the year', 'systems', str(y), '', len(sysyear.get((c, str(y)), ())))
        cws = [p for p in pws if c in served[p] and pws[p]['PWS_TYPE_CODE'] == 'CWS' and pws[p]['PWS_ACTIVITY_CODE'] == 'A']
        have = [p for p in cws if p in lead]
        add(c, 'sdwa-lead-systems-reporting', 'Active community systems with a reported lead 90th percentile', 'systems', 'latest result', 'of %d active community systems' % len(cws), len(have))
        add(c, 'sdwa-lead-above-action-level', 'Active community systems whose latest lead 90th percentile is above 0.015 mg/L', 'systems', 'latest result', 'of %d with a reported result' % len(have), sum(1 for p in have if lead[p][2] > 0.015))
    if pf:
        for c in sorted(NINE):
            tested = [p for p in pf if c in served[p] and pws[p]['PWS_ACTIVITY_CODE'] == 'A']
            period = '%s/%s' % (min(pf_years), max(pf_years)) if False else '%s-%s' % (min(pf_years), max(pf_years))
            add(c, 'ucmr5-systems-tested', 'Active water systems with UCMR 5 PFAS results', 'systems', period, '', len(tested))
            for comp in ('PFOA', 'PFOS', 'PFHxS', 'PFNA', 'HFPO-DA', 'PFBS'):
                add(c, 'ucmr5-systems-detected-' + comp.lower(), comp + ' detected in at least one sample', 'systems', period, 'of %d systems tested' % len(tested), sum(1 for p in tested if pf[p].get(comp, {}).get('det')))
    vals.sort(key=lambda r: (r[1], r[4], r[8], r[12]))
    os.makedirs(out, exist_ok=True)
    def write(name, header, data):
        buf = io.StringIO(); w = csv.writer(buf, lineterminator='\n'); w.writerow(header); w.writerows(data)
        with open(os.path.join(out, name), 'wb') as raw_f, gzip.GzipFile(filename='', mode='wb', fileobj=raw_f, mtime=0, compresslevel=9) as g:
            g.write(buf.getvalue().encode())
        print(name, len(data))
    write('sdwa-drinking-water-systems.csv.gz', 'id,name,category,address,city,zip,county_fips,lat,lon,date,attributes'.split(','), sites)
    write('sdwa-drinking-water-county.csv.gz', 'geo_type,geo_code,geo_name,county_fips,measure,measure_label,unit,topic,period,sex,race,age,other,value,low,high,status'.split(','), vals)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(__file__)))
