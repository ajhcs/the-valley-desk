#!/usr/bin/env python3
"""Builds wqp-water-quality-results.csv.gz: county-by-year summaries of health-relevant water sample results.

Usage: wqp-water-quality-results.py RAW_DIR [OUT.csv.gz]
RAW_DIR holds the Water Quality Portal Result files (dataProfile=resultPhysChem, mimeType=csv) named <analyte>.csv and the
Station search file stations.csv, all fetched for the nine counties from https://www.waterqualitydata.us/data/ (see fetch notes in the lane README).
Standard library only.
Rules:
 - One result is one lab or field measurement of one analyte (WQP ResultIdentifier); duplicates by organization+activity+result id are dropped.
 - A result is "quantified" when it has a number and no detection condition (not detected, present below quantification limit, detected not quantified).
 - Median and maximum use quantified results only, so the median of mostly-undetected analytes is biased upward; compare with 'not quantified' counts and reporting limits.
 - Rows are split by water type and sample fraction (in `other`); a unit basis such as 'mg/L as N' or a method such as CFU, MPN and count is never mixed: an analyte with several units gets one measure per unit (slug suffix). Results with no usable unit (blank, 'none', bare 'mpn', '#/ml') are left out and counted.
 - Ambient and monitoring-well results are not tap water; drinking water is in the SDWIS tables.
"""
import csv, collections, gzip, io, os, re, statistics, sys

NINE = {('42', '017'): ('42017', 'Bucks County, PA'), ('42', '029'): ('42029', 'Chester County, PA'), ('42', '045'): ('42045', 'Delaware County, PA'),
        ('42', '091'): ('42091', 'Montgomery County, PA'), ('42', '101'): ('42101', 'Philadelphia County, PA'), ('34', '005'): ('34005', 'Burlington County, NJ'),
        ('34', '007'): ('34007', 'Camden County, NJ'), ('34', '015'): ('34015', 'Gloucester County, NJ'), ('34', '021'): ('34021', 'Mercer County, NJ')}
# file -> (slug, plain name, target unit)
ANALYTES = {'lead': ('lead', 'Lead', 'ug/L'), 'arsenic': ('arsenic', 'Arsenic', 'ug/L'), 'mercury': ('mercury', 'Mercury', 'ug/L'), 'copper': ('copper', 'Copper', 'ug/L'),
            'cadmium': ('cadmium', 'Cadmium', 'ug/L'), 'chromium': ('chromium', 'Chromium', 'ug/L'), 'nitrate': ('nitrate', 'Nitrate', 'mg/L'), 'nitrite': ('nitrite', 'Nitrite', 'mg/L'),
            'chloride': ('chloride', 'Chloride', 'mg/L'), 'microcystin': ('microcystin', 'Microcystin', 'ug/L'), 'e-coli': ('e-coli', 'E. coli bacteria', None),
            'fecal-coliform': ('fecal-coliform', 'Fecal coliform bacteria', None), 'enterococcus': ('enterococcus', 'Enterococcus bacteria', None), 'pfas': ('pfas', 'PFAS', 'ng/L')}
FACTOR = {('mg/L', 'ug/L'): 1000, ('ng/L', 'ug/L'): 0.001, ('ug/L', 'mg/L'): 0.001, ('ug/L', 'ng/L'): 1000, ('mg/L', 'ng/L'): 1e6, ('ng/L', 'mg/L'): 1e-6}
CANON = {'ug/l': 'ug/L', 'mg/l': 'mg/L', 'ng/l': 'ng/L', 'ppb': 'ug/L', 'ppm': 'mg/L', 'mg/lasn': 'mg/L as N', 'mg/lasno3': 'mg/L as NO3', 'mg/lasno2': 'mg/L as NO2',
         'mg/lasnitrogen': 'mg/L as N', 'ug/lasn': 'ug/L as N', 'mpn/100ml': 'MPN/100mL', 'cfu/100ml': 'CFU/100mL', 'count/100ml': 'count/100mL', '#/100ml': '#/100mL'}
# Not a usable unit: left out and counted, never guessed. (Bare 'mpn' and '#/ml' do not say per what volume.)
NO_UNIT = {'', 'none', 'mpn', '#/ml'}
NONDETECT = {'not detected', 'present below quantification limit', 'detected not quantified', 'below detection limit', 'not reported', 'below reporting limit'}
MEDIA = {'surface water': 'surface water', 'groundwater': 'groundwater', '': 'water type not stated'}

def canon(u):
    u = re.sub(r'\s+', '', u.lower().replace('\u00b5', 'u').replace('\u03bc', 'u'))
    return CANON.get(u, u)

def convert(v, u, target, basis):
    """Return (value, unit, basis) in the analyte's target unit, or None when not convertible."""
    if u.endswith((' as N', ' as NO3', ' as NO2')):
        base, _, b = u.partition(' as '); basis = 'as ' + b; u = base
    if target is None or u == target:
        return v, (u + (' ' + basis if basis else '')), basis
    f = FACTOR.get((u, target))
    return (v * f, target + (' ' + basis if basis else ''), basis) if f else None

def main(raw, out):
    stations = {}
    for r in csv.DictReader(open(os.path.join(raw, 'stations.csv'), encoding='utf-8')):
        k = (r['StateCode'].zfill(2), r['CountyCode'].zfill(3))
        if k in NINE:
            stations[r['MonitoringLocationIdentifier']] = NINE[k]
    groups = collections.defaultdict(lambda: {'n': 0, 'sites': set(), 'q': [], 'rl': [], 'nq': 0})
    skipped = collections.Counter(); seen = set(); total = collections.Counter()
    for name, (slug, label, target) in ANALYTES.items():
        for r in csv.DictReader(open(os.path.join(raw, name + '.csv'), encoding='utf-8')):
            key = (r['OrganizationIdentifier'], r['ActivityIdentifier'], r['ResultIdentifier'])
            if key in seen:
                continue
            seen.add(key); total[name] += 1
            geo = stations.get(r['MonitoringLocationIdentifier'])
            year = r['ActivityStartDate'][:4]
            sub = r.get('ActivityMediaSubdivisionName', '').strip().lower()
            if not geo or not year.isdigit() or sub not in MEDIA:
                skipped[(name, 'outside the nine counties, undated or not water' if sub not in MEDIA or not geo else 'undated')] += 1; continue
            frac = r['ResultSampleFractionText'].strip().lower()
            frac = 'total' if frac in ('total', 'total recoverable', 'recoverable') else frac or 'fraction not stated'
            cond = r['ResultDetectionConditionText'].strip().lower()
            val = r['ResultMeasureValue'].strip()
            unit = canon(r['ResultMeasure/MeasureUnitCode']); rl = r['DetectionQuantitationLimitMeasure/MeasureValue'].strip(); rlu = canon(r['DetectionQuantitationLimitMeasure/MeasureUnitCode'])
            quant = bool(val) and cond not in NONDETECT
            if cond in NONDETECT or not val:
                quant = False
            try:
                v = float(val) if quant else None
                rlv = float(rl) if rl else None
            except ValueError:
                skipped[(name, 'non-numeric value')] += 1; continue
            if quant:
                if unit in NO_UNIT:
                    skipped[(name, 'no usable unit: ' + (unit or 'blank'))] += 1; continue
                conv = convert(v, unit, target, '')
                if conv is None:
                    skipped[(name, 'unit not convertible: ' + (unit or 'blank'))] += 1; continue
                v, ustr, basis = conv
            else:
                u2 = unit if unit not in NO_UNIT else rlu
                if u2 in NO_UNIT:
                    skipped[(name, 'no usable unit: ' + (u2 or 'blank'))] += 1; continue
                if rlv is not None:
                    conv = convert(rlv, u2, target, '')
                    if conv is None:
                        skipped[(name, 'unit not convertible: ' + u2)] += 1; continue
                    rlv, ustr, basis = conv
                else:
                    conv = convert(1.0, u2, target, '')
                    if conv is None:
                        skipped[(name, 'unit not convertible: ' + u2)] += 1; continue
                    ustr = conv[1]
            comp = r['CharacteristicName'] if name == 'pfas' else ''
            g = groups[(slug, comp, geo, year, MEDIA[sub], frac, ustr)]
            g['n'] += 1; g['sites'].add(r['MonitoringLocationIdentifier'])
            if quant:
                g['q'].append(v)
            else:
                g['nq'] += 1
                if rlv is not None:
                    g['rl'].append(rlv)
    rows = []
    label_of = {v[0]: v[1] for v in ANALYTES.values()}; unit_of = {v[0]: v[2] for v in ANALYTES.values()}
    def fmt(x):
        return ('%.6g' % x)
    units = collections.defaultdict(set)
    for (slug, comp, geo, year, media, frac, ustr) in groups:
        units[(slug, comp)].add(ustr)
    def usuffix(u):
        words = {'CFU/100mL': 'cfu', 'MPN/100mL': 'mpn', 'count/100mL': 'count', '#/100mL': 'number-per-100ml'}
        return words.get(u) or re.sub(r'[^a-z0-9]+', '-', u.lower()).strip('-')
    def ulabel(u):
        words = {'CFU/100mL': 'CFU per 100 mL', 'MPN/100mL': 'MPN per 100 mL', 'count/100mL': 'count per 100 mL', '#/100mL': 'number per 100 mL'}
        return words.get(u, u)
    for (slug, comp, geo, year, media, frac, ustr), g in sorted(groups.items()):
        what = label_of[slug] + (' (' + comp + ')' if comp else '')
        mslug = 'wqp-' + slug + ('-' + ''.join(c if c.isalnum() else '-' for c in comp.lower()).strip('-')[:60] if comp else '')
        multi = len(units[(slug, comp)]) > 1
        if multi:
            mslug += '-' + usuffix(ustr)
        other = media + ' · ' + frac
        def add(stat, lab, unit, val):
            lab = what + ': ' + lab + (' (' + ulabel(ustr) + ')' if multi else '')
            rows.append(['county', geo[0], geo[1], geo[0], mslug + '-' + stat, lab, unit, 'Water samples', year, '', '', '', other, val, '', '', 'reported'])
        add('results', 'number of results', 'results', g['n'])
        add('sites', 'number of sampling sites', 'sites', len(g['sites']))
        add('quantified', 'results with a measured number', 'results', len(g['q']))
        add('not-quantified', 'results not detected or below the quantification limit', 'results', g['nq'])
        if g['q']:
            add('median', 'median of measured results', ustr, fmt(statistics.median(g['q'])))
            add('max', 'highest measured result', ustr, fmt(max(g['q'])))
        if g['rl']:
            add('reporting-limit-min', 'lowest reporting limit among results not quantified', ustr, fmt(min(g['rl'])))
            add('reporting-limit-max', 'highest reporting limit among results not quantified', ustr, fmt(max(g['rl'])))
    # one unit and one label per measure
    seen_u = collections.defaultdict(set)
    for r in rows:
        seen_u[r[4]].add((r[5], r[6]))
    bad = {k: v for k, v in seen_u.items() if len(v) > 1}
    assert not bad, list(bad.items())[:3]
    keys = collections.Counter((r[4], r[1], r[8], r[9], r[10], r[11], r[12]) for r in rows)
    assert max(keys.values()) == 1
    buf = io.StringIO(); w = csv.writer(buf, lineterminator='\n')
    w.writerow('geo_type,geo_code,geo_name,county_fips,measure,measure_label,unit,topic,period,sex,race,age,other,value,low,high,status'.split(','))
    w.writerows(rows)
    with open(out, 'wb') as f, gzip.GzipFile(filename='', mode='wb', fileobj=f, mtime=0, compresslevel=9) as z:
        z.write(buf.getvalue().encode())
    print(len(rows), 'rows;', sum(total.values()), 'results read;', sum(g['n'] for g in groups.values()), 'kept;', sum(skipped.values()), 'left out;', dict(total), 'read per analyte;', dict(skipped), 'left out by reason')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'wqp-water-quality-results.csv.gz'))
