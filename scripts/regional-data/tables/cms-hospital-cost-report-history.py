#!/usr/bin/env python3
"""Build cms-hospital-cost-report-history.csv.gz from CMS Hospital Provider Cost Report releases 2011-2024.

usage: cms-hospital-cost-report-history.py RAW_FOLDER [OUT_FILE]

RAW_FOLDER holds CostReport_<year>_Final.csv for every release (URLs in the data.cms.gov
catalogue, https://data.cms.gov/data.json, dataset title "Hospital Provider Cost Report").
Writes the same bytes every time. Standard library only.

Rules (each is stated again in the rows' `other` field):
- A report is in the region when its county cell names one of the nine counties in PA or NJ, or
  when the cell is blank / "USA" / "U.S.A." and the location resolves to a region county by (a) the
  reviewed locations file, (b) the same CCN's named-county reports in other years, or (c) the same
  state and city's named-county reports. Basis (b) and (c) are marked "county matched from other reports".
- A county cell with one of seven reviewed spellings (FILED_AS, FILED_BY) counts as the county it names and
  is marked 'county filed as "..."'. Any other spelling stays outside the region until someone reviews it.
- Reading Hospital (CCN 390044) is filed under Montgomery but is in Berks County: excluded.
- Without net patient revenue, distinguish each filed income amount excluded by the Desk from a blank.
- If CMS left other income blank, a calculated margin uses net patient revenue alone as its denominator.
  The separate other-income observation stays missing. An explicit zero is a reported amount.
- Days covered = fiscal year end - begin + 1; outside 350..380 days is marked short or long.
- Review flag when net patient revenue changes more than threefold from the same CCN's previous
  twelve-month report, when it is negative, or (Pennsylvania) differs by more than half from PHC4's report (STATE_CHECK below).
"""
import csv, glob, gzip, io, json, math, os, re, sys
from collections import defaultdict
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
COUNTIES = {('BUCKS', 'PA'): '42017', ('CHESTER', 'PA'): '42029', ('DELAWARE', 'PA'): '42045',
            ('MONTGOMERY', 'PA'): '42091', ('PHILADELPHIA', 'PA'): '42101', ('BURLINGTON', 'NJ'): '34005',
            ('CAMDEN', 'NJ'): '34007', ('GLOUCESTER', 'NJ'): '34015', ('MERCER', 'NJ'): '34021'}
REGION = set(COUNTIES.values())
BLANK = {'', 'USA', 'U.S.A.'}
# Filed county text that names a regional county in a form CMS did not standardize. Each entry was read against
# the hospital's filed city and ZIP. An unlisted spelling stays outside until someone reviews it.
FILED_AS = {('CHESTER COUNTY', 'PA'): 'CHESTER', ('DELAWARE COUNTY', 'PA'): 'DELAWARE', ('MONTGOMER', 'PA'): 'MONTGOMERY',
            ('PHILADELPHIA`', 'PA'): 'PHILADELPHIA', ('PHILADELPIHA', 'PA'): 'PHILADELPHIA', ('PHILDELPHIA', 'PA'): 'PHILADELPHIA'}
# Bariatric Care Centers of Pennsylvania filed "BAY", which is no Pennsylvania county, from Langhorne, Bucks County (ZIP 19047).
FILED_BY = {('390302', 'BAY'): 'BUCKS'}
COLS = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period', 'sex',
        'race', 'age', 'other', 'value', 'low', 'high', 'status']
T = 'Hospital finances'
B = 'Hospital beds and days'
MEASURES = [  # slug, label, unit, topic, source column
    ('net-patient-revenue', 'Net patient revenue', 'USD', T, 'Net Patient Revenue'),
    ('operating-expense', 'Total operating expense', 'USD', T, 'Less Total Operating Expense'),
    ('patient-care-net-income', 'Patient-care revenue minus all operating expense (other income not included)', 'USD', T, 'Net Income from Service to Patients'),
    ('other-income', 'Total other income (investments, donations, other non-patient income)', 'USD', T, 'Total Other Income'),
    ('other-expenses', 'Total other expenses (non-operating)', 'USD', T, 'Total Other Expenses'),
    ('net-income-all-sources', 'Net income from all sources (patient care plus other income minus other expenses)', 'USD', T, 'Net Income'),
    ('total-assets', 'Total assets', 'USD', T, 'Total Assets'),
    ('charity-care-cost', 'Cost of charity care', 'USD', T, 'Cost of Charity Care'),
    ('uncompensated-care-cost', 'Cost of uncompensated care (charity care and bad debt)', 'USD', T, 'Cost of Uncompensated Care'),
    ('beds-hospital', 'Beds: hospital as reported, without separately numbered units', 'beds', B, 'Number of Beds'),
    ('beds-with-subproviders', 'Beds: hospital plus all separately numbered units (subproviders)', 'beds', B, 'Number of Beds + Total for all Subproviders'),
    ('beds-adults-peds', 'Beds: adults and pediatrics only', 'beds', B, 'Hospital Number of Beds For Adults & Peds'),
    ('bed-days-available-all-units', 'Bed days available, hospital as reported', 'bed days', B, 'Total Bed Days Available'),
    ('bed-days-available-adults-peds', 'Bed days available, adults and pediatrics only', 'bed days', B, 'Hospital Total Bed Days Available For Adults & Peds'),
    ('inpatient-days-all-units', 'Inpatient days, Medicare + Medicaid + Title V + unknown, hospital as reported', 'patient days', B, 'Total Days (V + XVIII + XIX + Unknown)'),
    ('inpatient-days-adults-peds', 'Inpatient days, Medicare + Medicaid + Title V + unknown, adults and pediatrics only', 'patient days', B, 'Hospital Total Days (V + XVIII + XIX + Unknown) For Adults & Peds'),
    ('discharges-all-units', 'Discharges, Medicare + Medicaid + Title V + unknown, hospital as reported', 'discharges', B, 'Total Discharges (V + XVIII + XIX + Unknown)'),
    ('discharges-adults-peds', 'Discharges, Medicare + Medicaid + Title V + unknown, adults and pediatrics only', 'discharges', B, 'Hospital Total Discharges (V + XVIII + XIX + Unknown) For Adults & Peds'),
]
DERIVED_FROM_REVENUE = {'patient-care-net-income', 'net-income-all-sources'}
FLAGGED = {'net-patient-revenue', 'patient-care-net-income', 'net-income-all-sources', 'total-margin'}


# PHC4 Financial Analysis FY2025 (volumes one and three) net patient revenue in USD, by CCN and the
# CMS release year compared with. CCN pairing by hospital name and county, reviewed by hand.
STATE_CHECK = {
 "390012|2024": 107352000,
 "390025|2024": 5253000,
 "390026|2024": 178061000,
 "390027|2024": 2120222000,
 "390035|2024": 218136000,
 "390057|2024": 263221000,
 "390070|2024": 67212000,
 "390097|2024": 230241000,
 "390111|2024": 4308263000,
 "390115|2024": 648301000,
 "390116|2024": 18863000,
 "390123|2024": 146087000,
 "390127|2024": 192275000,
 "390139|2024": 460239000,
 "390142|2024": 662248000,
 "390153|2024": 427754000,
 "390156|2024": 208775000,
 "390174|2024": 2189545000,
 "390179|2024": 446222000,
 "390195|2024": 731571000,
 "390196|2024": 287619000,
 "390203|2024": 373042000,
 "390204|2024": 155722000,
 "390222|2024": 327183000,
 "390223|2024": 1191006000,
 "390226|2024": 811333000,
 "390231|2024": 774481000,
 "390258|2024": 383026000,
 "390272|2024": 30343000,
 "390278|2024": 49466000,
 "390304|2024": 78145000,
 "390322|2024": 69478000,
 "390324|2024": 48404000,
 "390329|2024": 302373000,
 "390331|2024": 44372000,
 "392027|2024": 56809000,
 "392050|2024": 67805000,
 "393025|2024": 91024000,
 "393038|2024": 74491000,
 "393055|2024": 35655000,
 "393303|2024": 3341384000,
 "393307|2024": 256850000,
 "393309|2024": 12321000,
 "394001|2024": 6723000,
 "394008|2024": 61060000,
 "394023|2024": 99845000,
 "394027|2024": 52450000,
 "394033|2024": 15239000,
 "394034|2024": 70688000,
 "394038|2024": 60918000,
 "394049|2024": 44983000,
 "394053|2024": 13072000,
 "394062|2024": 20098000
}


def text(v):
    return (v or '').strip()


def num(v):
    v = text(v).replace(',', '')
    if not v:
        return None
    try:
        f = float(v)
    except ValueError:
        return None
    return int(f) if f == int(f) and abs(f) < 1e15 else f


def fmt(v):
    if isinstance(v, int):
        return str(v)
    return ('%.6f' % v).rstrip('0').rstrip('.')


def day(s):
    return datetime.strptime(text(s), '%m/%d/%Y').date()


def load(raw):
    rows = []
    for path in sorted(glob.glob(os.path.join(raw, 'CostReport_*_Final.csv'))):
        year = int(re.search(r'_(\d{4})_', path).group(1))
        with open(path, encoding='utf-8-sig', newline='') as f:
            for r in csv.DictReader(f):
                r['_year'] = year
                rows.append(r)
    return rows


def filed_county(r):
    c, state = text(r['County']).upper(), text(r['State Code'])
    return FILED_BY.get((r['Provider CCN'], c)) or FILED_AS.get((c, state), c)


def resolve_counties(rows):
    with open(os.path.join(HERE, '..', 'waves', 'hospital-utilization', 'reviewed-report-locations.json'), encoding='utf-8') as f:
        reviewed = json.load(f)
    by_ccn, by_city = defaultdict(set), defaultdict(set)
    for r in rows:
        c = filed_county(r)
        if c not in BLANK:
            fips = COUNTIES.get((c, text(r['State Code'])), 'outside')
            by_ccn[r['Provider CCN']].add(fips)
            by_city[(text(r['State Code']), text(r['City']).upper())].add(fips)
    for r in rows:
        c = filed_county(r)
        r['_basis'] = ''
        key = '|'.join(text(r[k]) for k in ('Provider CCN', 'State Code', 'City', 'Street Address'))
        key = key + '|' + text(r['Zip Code'])[:5]
        hit = reviewed.get(key)
        if hit and (c in BLANK or (hit.get('filed_county') or '').upper() == c):
            r['_fips'] = hit['county_fips'] if hit['county_fips'] in REGION else None
        elif c not in BLANK:
            r['_fips'] = COUNTIES.get((c, text(r['State Code'])))
            if r['_fips'] and c != text(r['County']).upper():
                r['_basis'] = 'county filed as "%s"' % text(r['County'])
        else:
            got = by_ccn.get(r['Provider CCN'], set())
            if len(got) == 1:
                f = next(iter(got))
            else:
                got = by_city.get((text(r['State Code']), text(r['City']).upper()), set())
                f = next(iter(got)) if len(got) == 1 else None
            r['_fips'] = f if f in REGION else None
            r['_basis'] = 'county matched from other reports' if f in REGION else ''
    # Reading Hospital: the reviewed file puts it in Berks; apply to every year under the same CCN and city.
    for r in rows:
        if r['Provider CCN'] == '390044':
            r['_fips'] = None


def income_amount(row, column):
    """An unreadable input cannot stand in for a blank in a calculation or an exclusion."""
    raw = row.get(column)
    if raw is not None and not raw.strip():
        return None
    if raw is None or not re.fullmatch(r'[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?', raw.strip()):
        raise ValueError(f"Report {row['rpt_rec_num']} has invalid {column}")
    if not math.isfinite(float(raw.replace(',', ''))):
        raise ValueError(f"Report {row['rpt_rec_num']} has invalid {column}")
    return num(raw)


def build(raw):
    rows = load(raw)
    resolve_counties(rows)
    reg = [r for r in rows if r.get('_fips')]
    for r in reg:
        b, e = day(r['Fiscal Year Begin Date']), day(r['Fiscal Year End Date'])
        r['_b'], r['_e'], r['_n'] = b, e, (e - b).days + 1
        r['_income'] = {col: income_amount(r, col) for col in (
            'Net Patient Revenue', 'Total Other Income', 'Net Income', 'Net Income from Service to Patients')}
    # previous twelve-month report of the same CCN
    by = defaultdict(list)
    for r in reg:
        by[r['Provider CCN']].append(r)
    for ccn, lst in by.items():
        lst.sort(key=lambda r: (r['_b'], r['_e'], int(r['rpt_rec_num'])))
        for i, r in enumerate(lst):
            r['_review'] = []
            full = 350 <= r['_n'] <= 380
            npr = r['_income']['Net Patient Revenue']
            prev = [q for q in lst[:i] if 350 <= q['_n'] <= 380 and 0 <= (r['_b'] - q['_e']).days <= 3 and q['_income']['Net Patient Revenue']]
            if full and npr and prev:
                pn = prev[-1]['_income']['Net Patient Revenue']
                if pn > 0 and npr > 0 and (npr / pn > 3 or npr / pn < 1 / 3):
                    r['_review'].append('review: net patient revenue changed more than threefold from the previous twelve-month report')
            if npr is not None and npr < 0:
                r['_review'].append('review: negative net patient revenue as filed')
            sc = STATE_CHECK.get('%s|%s' % (ccn, r['_year']))
            if sc and npr and abs(npr - sc) > 0.5 * sc:
                r['_review'].append('review: differs by more than half from the state report (PHC4 financial analysis FY2025: %s)' % fmt(sc))
    names = {}
    for r in sorted(reg, key=lambda r: (r['_year'], int(r['rpt_rec_num']))):
        names[r['Provider CCN']] = text(r['Hospital Name'])
    out = []
    for r in reg:
        ccn, n = r['Provider CCN'], r['_n']
        period = '%s/%s' % (r['_b'].isoformat(), r['_e'].isoformat())
        marks = ['report %s' % r['rpt_rec_num']]
        if n < 350:
            marks.append('short report: %d days, not twelve months' % n)
        elif n > 380:
            marks.append('long report: %d days, not twelve months' % n)
        if r['_basis']:
            marks.append(r['_basis'])
        npr = r['_income']['Net Patient Revenue']

        def emit(slug, label, unit, topic, value, extra=(), reason=''):
            m = list(marks) + list(extra)
            if value is None:
                m.append(reason or 'not reported')
            out.append([ 'facility', ccn, names[ccn], r['_fips'], slug, label, unit, topic, period, '', '', '',
                         ' · '.join(m), '' if value is None else fmt(value), '', '', 'reported' if value is not None else 'missing'])
        for slug, label, unit, topic, col in MEASURES:
            v = r['_income'][col] if col in r['_income'] else num(r[col])
            extra, reason = [], ''
            if slug in DERIVED_FROM_REVENUE and npr is None:
                filed = v is not None
                extra.append('The Desk excluded a filed amount' if filed else 'CMS left this income field blank')
                v = None
                reason = 'patient revenue not reported'
            if slug in FLAGGED:
                extra += r['_review']
            if slug == 'total-assets' and v is not None and v < 0:
                extra.append('negative total assets as filed')
            emit(slug, label, unit, topic, v, extra, reason)
        # calculated margin: net income / (net patient revenue + other income)
        ni, oi = r['_income']['Net Income'], r['_income']['Total Other Income']
        margin_marks = ['calculated'] + r['_review']
        margin = None
        if npr is not None and ni is not None:
            denominator = npr if oi is None else npr + oi
            if denominator > 0:
                margin = round(100.0 * ni / denominator, 2)
                if oi is None:
                    margin_marks.append('CMS left other income blank. The Desk used net patient revenue alone as the denominator.')
        emit('total-margin', 'Total margin: net income from all sources as a share of net patient revenue plus other income (calculated)',
             'percent of total revenue', T, margin, margin_marks,
             'patient revenue not reported' if npr is None else 'not reported')
        emit('days-covered', 'Days covered by the cost report', 'days', 'Hospital finances', n)
    out.sort(key=lambda x: (x[1], x[8], x[4], x[12]))
    keys = set()
    for x in out:
        k = (x[4], x[1], x[8], x[12])
        assert k not in keys, k
        keys.add(k)
    return out


def write(out, path):
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\n')
    w.writerow(COLS)
    w.writerows(out)
    with open(path, 'wb') as raw:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0, compresslevel=9) as z:
            z.write(buf.getvalue().encode('utf-8'))


if __name__ == '__main__':
    rows = build(sys.argv[1])
    write(rows, sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'cms-hospital-cost-report-history.csv.gz'))
    print(len(rows), 'rows')
