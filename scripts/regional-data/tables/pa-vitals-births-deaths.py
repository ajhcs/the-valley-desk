#!/usr/bin/env python3
"""Build pa-vitals-births-deaths.csv.gz from the Pennsylvania Department of Health's published
birth and death tables for Bucks, Chester, Delaware, Montgomery and Philadelphia counties,
their municipalities and the state.

Usage: pa-vitals-births-deaths.py RAW_DIR [OUT_FILE]

RAW_DIR holds (see the manifest.jsonl beside it for URLs, dates and SHA-256):
  pa_deaths_smxk.json            data.pa.gov dataset smxk-2cca, rows for the five counties and the state
  pa/unz/<name>/<name>.csv       the Department of Health's death CSV downloads (2025 and 2021-2025)
  pa/txt/Birth_*.txt             text layer of the Department's birth PDF tables (made with pdfplumber by
                                 work/.../vitals/scripts/pdf_to_text.py; only this one step needs a PDF library)
Standard library only. Output bytes are identical on every run.
"""
import csv, gzip, io, json, os, re, sys, unicodedata

REGION = {'42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia'}
HEAD = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period',
        'sex', 'race', 'age', 'other', 'value', 'low', 'high', 'status']
rows = {}


def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def add(geo_type, code, name, county, measure, label, unit, topic, period, value, sex='', race='', age='', other=''):
    key = (measure, code, period, sex, race, age, other)
    if key in rows:
        if rows[key][13] == str(value):
            return  # The Department prints some totals in two files.
        raise SystemExit('duplicate key %r with different values' % (key,))
    rows[key] = [geo_type, code, name, county, measure, label, unit, topic, period, sex, race, age, other,
                 str(value), '', '', 'reported']


def geo_of(fips5, name):
    if fips5 == '42000':
        return ('state', '42', 'Pennsylvania', '')
    return ('county', fips5, name + ' County', fips5)


# ---- deaths: data.pa.gov smxk-2cca (1990-2023, 100 cause groups, state and county) ------------------
SEX = {'T': '', 'M': 'Male', 'F': 'Female'}
RACE = {'T': '', 'W': 'White', 'B': 'Black', 'H': 'Hispanic', 'A': 'Asian / Pacific Islander', 'M': 'Multi-race'}


def deaths_smxk(raw):
    data = json.load(open(os.path.join(raw, 'pa_deaths_smxk.json')))
    for r in data:
        f = '42' + r['county_fips_code']
        fips = '42000' if r['county_fips_code'] == '000' else f
        if fips != '42000' and fips not in REGION:
            continue
        g = geo_of(fips, REGION.get(fips, ''))
        age = '' if r['age_group_code'] == '0' else r['age_group_name']
        cause = r['cause_of_death_name']
        base = dict(sex=SEX[r['sex_code']], race=RACE[r['race_ethnicity_code']], age=age, other='')
        topic = 'Deaths by cause (Pennsylvania residents)'
        m = 'deaths-all-causes' if cause == 'All causes of death' else 'deaths-' + slug(cause)
        if r.get('count') in (None, ''):
            continue
        add(*g, m, cause + ' deaths' if cause != 'All causes of death' else 'Deaths from all causes', 'deaths',
            topic, r['year'], r['count'], **base)
        if cause == 'All causes of death' and r.get('population') not in (None, ''):
            add(*g, 'population-used-for-death-rates', 'Population the Department of Health used for its death tables',
                'people', topic, r['year'], r['population'], **base)


# ---- deaths: 2025 and 2021-2025 CSV downloads ----------------------------------------------------
def csvrows(raw, name):
    with open(os.path.join(raw, 'pa', 'unz', name, name + '.csv'), newline='') as f:
        yield from csv.DictReader(f)


def deaths_csv(raw):
    topic = 'Deaths by cause (Pennsylvania residents)'
    for r in csvrows(raw, 'county-age-cause-2025'):
        if r['county_fips'] != '42000' and r['county_fips'] not in REGION:
            continue
        g = geo_of(r['county_fips'], REGION.get(r['county_fips'], ''))
        c = r['cause']
        m = 'deaths-all-causes' if c == 'Total' else 'deaths-2025-' + slug(c)
        lab = 'Deaths from all causes' if c == 'Total' else c + ' deaths'
        add(*g, m, lab, 'deaths', topic, '2025', r['count'], age='' if r['age'] == 'Total' else r['age'])
    for r in csvrows(raw, 'county-sex-race-age-2025'):
        if r['county_fips'] != '42000' and r['county_fips'] not in REGION:
            continue
        g = geo_of(r['county_fips'], REGION.get(r['county_fips'], ''))
        sex = '' if r['sex'] == 'Total' else r['sex']
        race = '' if r['race'] == 'Total' else r['race']
        age = '' if r['age'] == 'Total' else r['age']
        add(*g, 'deaths-all-causes', 'Deaths from all causes', 'deaths', topic, '2025', r['count'], sex=sex, race=race, age=age) if (sex or race or age) else None
    # municipalities
    for name, period in (('mcd-age-cause-2025', '2025'), ('mcd-age-cause-5y-2021-2025', '2021-2025')):
        for r in csvrows(raw, name):
            if r['county_fips'] not in REGION or r['mcd_fips'].endswith('00000') and r['mcd_name'] == r['county_name']:
                continue
            if r['age'] != 'Total':
                continue
            c = r['cause_mcd']
            m = 'deaths-all-causes' if c == 'Total' else 'deaths-mcd-' + slug(c)
            lab = 'Deaths from all causes' if c == 'Total' else c + ' deaths (municipal table)'
            add('municipality', r['mcd_fips'], r['mcd_name'], r['county_fips'], m, lab, 'deaths', topic, period, r['count'])
    for name, period in (('mcd-sex-race-age-2025', '2025'), ('mcd-sex-race-age-5y-2021-2025', '2021-2025')):
        for r in csvrows(raw, name):
            if r['county_fips'] not in REGION or r['mcd_name'] == r['county_name']:
                continue
            sex, race, age = r['sex'], r['race'], r['age']
            n = sum(x != 'Total' for x in (sex, race, age))
            if n > 1 or (sex == race == age == 'Total'):
                continue
            add('municipality', r['mcd_fips'], r['mcd_name'], r['county_fips'], 'deaths-all-causes-by-group',
                'Deaths from all causes, by sex, race or age', 'deaths', topic, period, r['count'],
                sex='' if sex == 'Total' else sex, race='' if race == 'Total' else race,
                age='' if age == 'Total' else age)


# ---- births: text of the Department's PDF tables --------------------------------------------------
NUM = r'\d[\d,]*'


def nums(s):
    return [int(x.replace(',', '')) for x in re.findall(NUM, s)]


def norm(n):
    return re.sub(r'[^a-z0-9]', '', n.lower())


AGES = ['Under 15', '<15', '15-17', '18-19', '20-24', '25-29', '30-34', '35-39', '40-44', '45+', 'Unknown', 'All Ages']
ALINE = re.compile(r'^(?:(?P<county>Pennsylvania|Bucks|Chester|Delaware|Montgomery|Philadelphia)\s+)?'
                   r'(?:(?P<year>\d{4}(?:-\d{4})?)\s+)?(?P<age>' + '|'.join(re.escape(a) for a in AGES) +
                   r')\s+(?P<n>(?:' + NUM + r'\s*)+)$')
BTOPIC = 'Births (Pennsylvania residents)'


def age_label(a):
    return {'Under 15': 'Under 15', '<15': 'Under 15', 'All Ages': ''}.get(a, a)


def county_year_tables(raw, fname, kind):
    ncol = 7 if kind == 'weight' else 6
    cur = year = None
    for line in open(os.path.join(raw, 'pa', 'txt', fname)).read().splitlines():
        m = ALINE.match(line.strip())
        if not m:
            continue
        if m['county']:
            cur = m['county']
        if m['year']:
            year = m['year']
        v = nums(m['n'])
        if cur is None or len(v) != ncol:
            raise SystemExit('unparsed line %r in %s' % (line, fname))
        yield cur, year, age_label(m['age']), v


def births_county(raw):
    seen_periods = set()
    files = [('Birth_AgeBirthWtYear_Cnty_2018_2022.txt', 'weight'), ('Birth_AgeBirthWtYear_Cnty_2021_2025.txt', 'weight'),
             ('Birth_PrenatalAgeYear_Cnty_2018_2022.txt', 'prenatal'), ('Birth_PrenatalAgeYear_Cnty_2021_2025.txt', 'prenatal')]
    done = set()
    for fname, kind in files:
        for cur, year, age, v in county_year_tables(raw, fname, kind):
            if cur == 'Pennsylvania':
                g = ('state', '42', 'Pennsylvania', '')
            else:
                f = [k for k, n in REGION.items() if n == cur][0]
                g = ('county', f, cur + ' County', f)
            if '-' in year:
                continue  # the Department's own multi-year summary row; per-year rows are loaded instead
            if (kind, g[1], year, age) in done:
                continue  # years 2021-2022 appear in both overlapping files; values must agree
            done.add((kind, g[1], year, age))
            if kind == 'weight':
                tot, vlow, low2, low, norm_, high, unk = v
                items = [('births', 'Resident live births', tot), ('births-very-low-weight', 'Births under 1,500 grams', vlow),
                         ('births-1500-2499-grams', 'Births of 1,500 to 2,499 grams', low2),
                         ('births-low-weight', 'Births under 2,500 grams (low birth weight)', low),
                         ('births-2500-3999-grams', 'Births of 2,500 to 3,999 grams', norm_),
                         ('births-4000-plus-grams', 'Births of 4,000 grams or more', high),
                         ('births-weight-unknown', 'Births with birth weight not reported', unk)]
            else:
                tot, first, second, third, none, unk = v
                items = [('births', 'Resident live births', tot),
                         ('births-prenatal-first-trimester', 'Births to mothers whose first prenatal visit was in the first trimester', first),
                         ('births-prenatal-second-trimester', 'Births to mothers whose first prenatal visit was in the second trimester', second),
                         ('births-prenatal-third-trimester', 'Births to mothers whose first prenatal visit was in the third trimester', third),
                         ('births-prenatal-none', 'Births to mothers with no prenatal care visits', none),
                         ('births-prenatal-unknown', 'Births with trimester of first prenatal visit not reported', unk)]
            for m, lab, val in items:
                key = (m, g[1], year, '', '', age, '')
                if key in rows:
                    if rows[key][13] != str(val):
                        raise SystemExit('overlapping files disagree %r' % (key,))
                    continue
                add(*g, m, lab, 'births', BTOPIC, year, val, age=age)


MLINE = re.compile(r'^(?P<name>[A-Za-z][^\d]*?)\s+(?P<n>(?:' + NUM + r'\s*)+)$')


def mcd_names(raw):
    out = {}
    for r in csvrows(raw, 'mcd-age-cause-2025'):
        if r['county_fips'] in REGION and r['mcd_name'] != r['county_name']:
            out[(r['county_fips'], norm(r['mcd_name']))] = (r['mcd_fips'], r['mcd_name'])
    return out


def births_mcd(raw, names, unmatched):
    spec = {
        'age': (['Total', '<15', '15-17', '18-19', '20-24', '25-29', '30-34', '35-39', '40-44', '45+', 'Unknown'], 11),
        'weight': (['Total', '<1500', '1500-2499', '2500+', 'Unknown'], 5),
        'prenatal': (['Total', 'none', 'first', 'second', 'third', 'Unknown'], 6),
    }
    files = [(f'Birth_Age_MCD_{y}.txt', 'age', str(y)) for y in (2022, 2023, 2024, 2025)]
    files += [(f'Birth_BirthWt_MCD_{a}_{b}.txt', 'weight', f'{a}-{b}') for a, b in ((2018, 2022), (2019, 2023), (2020, 2024), (2021, 2025))]
    files += [(f'Birth_Prenatal_MCD_{a}_{b}.txt', 'prenatal', f'{a}-{b}') for a, b in ((2018, 2022), (2019, 2023), (2020, 2024), (2021, 2025))]
    ctotals = {}
    for fname, kind, period in files:
        cols, n = spec[kind]
        county = None
        for line in open(os.path.join(raw, 'pa', 'txt', fname)).read().splitlines():
            line = line.strip()
            if not line:
                continue
            if not re.search(r'\d', line):
                if not re.search(r'Births|Grams|Trimester|Visits|Total|Unknown|County|Commonwealth|Division|Resident|Municipalities|Please|Note|First|Second|Third|Weight', line):
                    hit = [k for k, v in REGION.items() if v == line]
                    county = hit[0] if hit else None
                continue
            m = MLINE.match(line)
            if not m or county is None:
                continue
            v = nums(m['n'])
            if len(v) != n:
                continue
            nm = m['name'].strip()
            if nm.startswith('Total '):
                ctotals[(kind, period, county)] = v
                continue
            if nm in ('County', 'Page') or nm.startswith(('Commonwealth', 'Division', 'Resident', 'Municipalities')):
                continue
            hit = names.get((county, norm(nm)))
            if not hit:
                unmatched.append((fname, county, nm))
                continue
            code, mname = hit
            put = lambda mm, lab, val, age='': add('municipality', code, mname, county, mm, lab, 'births', BTOPIC, period, val, age=age)
            if kind == 'age':
                put('births', 'Resident live births', v[0])
                for a, x in zip(cols[1:], v[1:]):
                    put('births-by-age-of-mother', 'Resident live births, by age of mother', x, age=a)
            elif kind == 'weight':
                put('births', 'Resident live births', v[0]) if ('births', code, period, '', '', '', '') not in rows else None
                put('births-very-low-weight', 'Births under 1,500 grams', v[1])
                put('births-1500-2499-grams', 'Births of 1,500 to 2,499 grams', v[2])
                put('births-low-weight', 'Births under 2,500 grams (low birth weight)', v[1] + v[2])
                put('births-2500-plus-grams', 'Births of 2,500 grams or more', v[3])
                put('births-weight-unknown', 'Births with birth weight not reported', v[4])
            else:
                put('births', 'Resident live births', v[0]) if ('births', code, period, '', '', '', '') not in rows else None
                put('births-prenatal-none', 'Births to mothers with no prenatal care visits', v[1])
                put('births-prenatal-first-trimester', 'Births to mothers whose first prenatal visit was in the first trimester', v[2])
                put('births-prenatal-second-trimester', 'Births to mothers whose first prenatal visit was in the second trimester', v[3])
                put('births-prenatal-third-trimester', 'Births to mothers whose first prenatal visit was in the third trimester', v[4])
                put('births-prenatal-unknown', 'Births with trimester of first prenatal visit not reported', v[5])
    for (kind, period, county), v in sorted(ctotals.items()):
        g = ('county', county, REGION[county] + ' County', county)
        if kind == 'age':
            if period == '2025' or True:
                key = ('births', county, period, '', '', '', '')
                if key not in rows:
                    add(*g, 'births', 'Resident live births', 'births', BTOPIC, period, v[0])
        elif kind == 'weight':
            for mm, lab, val in (('births', 'Resident live births', v[0]), ('births-very-low-weight', 'Births under 1,500 grams', v[1]),
                                 ('births-1500-2499-grams', 'Births of 1,500 to 2,499 grams', v[2]),
                                 ('births-low-weight', 'Births under 2,500 grams (low birth weight)', v[1] + v[2]),
                                 ('births-2500-plus-grams', 'Births of 2,500 grams or more', v[3]),
                                 ('births-weight-unknown', 'Births with birth weight not reported', v[4])):
                if (mm, county, period, '', '', '', '') not in rows:
                    add(*g, mm, lab, 'births', BTOPIC, period, val)
        else:
            for mm, lab, val in (('births', 'Resident live births', v[0]),
                                 ('births-prenatal-none', 'Births to mothers with no prenatal care visits', v[1]),
                                 ('births-prenatal-first-trimester', 'Births to mothers whose first prenatal visit was in the first trimester', v[2]),
                                 ('births-prenatal-second-trimester', 'Births to mothers whose first prenatal visit was in the second trimester', v[3]),
                                 ('births-prenatal-third-trimester', 'Births to mothers whose first prenatal visit was in the third trimester', v[4]),
                                 ('births-prenatal-unknown', 'Births with trimester of first prenatal visit not reported', v[5])):
                if (mm, county, period, '', '', '', '') not in rows:
                    add(*g, mm, lab, 'births', BTOPIC, period, val)
    return ctotals


def calculated(rowsd):
    """Percent shares, calculated here from published counts (marked 'calculated')."""
    out = []
    by = {}
    for k, r in rowsd.items():
        by[(r[0], r[1], r[8], r[11], r[4])] = r
    for (gt, code, period, age, m), r in sorted(by.items()):
        for num, name, label in (('births-low-weight', 'low-birth-weight-percent', 'Share of births under 2,500 grams (calculated: low-weight births / all resident live births)'),
                                 ('births-prenatal-first-trimester', 'prenatal-first-trimester-percent', 'Share of births whose mother began prenatal care in the first trimester (calculated: first-trimester births / all resident live births)')):
            if m != num or age:
                continue
            den = by.get((gt, code, period, age, 'births'))
            if not den or int(den[13]) == 0:
                continue
            tot = int(den[13])
            if tot < 30:
                continue  # fewer than 30 births: percent too unstable to print
            out.append([gt, code, r[2], r[3], name, label, 'percent of births', BTOPIC, period, '', '', '',
                        'calculated', '%.1f' % (100.0 * int(r[13]) / tot), '', '', 'reported'])
    return out


def main():
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pa-vitals-births-deaths.csv.gz')
    deaths_smxk(raw)
    deaths_csv(raw)
    births_county(raw)
    unmatched = []
    births_mcd(raw, mcd_names(raw), unmatched)
    if unmatched:
        sys.stderr.write('UNMATCHED municipalities: %d %r\n' % (len(unmatched), unmatched[:10]))
    final = list(rows.values()) + calculated(rows)
    final.sort(key=lambda r: tuple(r[:13]) if False else (r[0], r[1], r[4], r[8], r[9], r[10], r[11], r[12]))
    buf = io.StringIO(newline='')
    w = csv.writer(buf, lineterminator='\n')
    w.writerow(HEAD)
    w.writerows(final)
    with open(out, 'wb') as raw_out:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw_out, mtime=0, compresslevel=9) as gz:
            gz.write(buf.getvalue().encode('utf-8'))
    sys.stderr.write('%d rows -> %s\n' % (len(final), out))


if __name__ == '__main__':
    main()
