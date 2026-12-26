"""Shared code for the Valley Desk American Community Survey tables (standard library only).

A builder (acs-*.py) hands this module a RAW_DIR filled by census_acs_fetch.py and gets back tidy rows in the
reviewed-table column order. Nothing is guessed: a value the Census Bureau withholds stays withheld, margins are
stored as low and high (estimate minus and plus the published 90% margin) and are never clipped at zero.
"""
import csv, gzip, io, json, os, re, zipfile

COUNTIES = {'42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia',
            '34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer'}
COLUMNS = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period',
           'sex', 'race', 'age', 'other', 'value', 'low', 'high', 'status']
TOPIC = 'American Community Survey'

# Census Bureau codes for "no number" in the summary files (estimate column).
WITHHELD = {-666666666: 'suppressed', -222222222: 'suppressed'}   # too few sample cases to compute
NOT_AVAILABLE = {-999999999: 'missing', -888888888: 'missing'}      # not available / not applicable
OPEN_ENDED = {-333333333: 'missing'}                                 # median falls in an open-ended interval
NO_MARGIN = -555555555                                               # controlled estimate: no sampling margin

# What each table counts: the unit named for a reader (the Table Shells give the universe sentence).
UNITS = {'B17001': 'people', 'B27010': 'people', 'B18101': 'people', 'B08301': 'workers', 'B25070': 'renter households',
         'B08201': 'households', 'B01001': 'people', 'B01002': 'years of age (median)', 'B19001': 'households',
         'B19013': 'dollars (median, inflation-adjusted to the last year of the period)',
         'B19301': 'dollars (per person, inflation-adjusted to the last year of the period)', 'B02001': 'people',
         'B03002': 'people', 'C16001': 'people', 'B14001': 'people', 'B14006': 'people'}
RACES = {'A': 'White alone', 'B': 'Black or African American alone', 'C': 'American Indian and Alaska Native alone',
         'D': 'Asian alone', 'E': 'Native Hawaiian and Other Pacific Islander alone', 'F': 'Some other race alone',
         'G': 'Two or more races', 'H': 'White alone, not Hispanic or Latino', 'I': 'Hispanic or Latino'}


def unit_for(table):
    base = re.sub(r'([A-I])$', '', table) if re.fullmatch(r'B\d{5}[A-I]', table) else table
    return UNITS[base]


def num(text):
    text = (text or '').strip()
    if text in ('', '.', '-', '(X)', 'null'):
        return None
    try:
        f = float(text)
    except ValueError:
        return None
    return int(f) if f == int(f) else f


def fmt(x):
    if x is None:
        return ''
    if isinstance(x, float):
        x = round(x, 4)
        return str(int(x)) if x == int(x) else repr(x)
    return str(x)


def load_shells(raw, name='ACS20245YR_Table_Shells.txt'):
    """table -> {'title','universe','lines': {n: (indent, label)}, 'order': [n...]}, labels stacked by indent."""
    tables = {}
    with open(os.path.join(raw, name), encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f, delimiter='|'):
            t = tables.setdefault(r['Table ID'], {'title': r['Title'], 'universe': r['Universe'], 'rows': []})
            t['rows'].append((float(r['Line']), int(r['Indent']), r['Label']))
    for t in tables.values():
        stack, lines = [], {}
        for line, indent, label in t['rows']:
            label = label.strip()
            del stack[max(indent - 1, 0):]
            if label.endswith('--'):          # header line without cells ("Median age --")
                continue
            stack.append(label.rstrip(':'))
            if line == int(line) and line >= 1:
                lines[int(line)] = (indent, ', '.join(stack), label)
        t['lines'] = lines
        del t['rows']
    return tables


def measure_label(table, shells, n):
    _, label, _ = shells[table]['lines'][n]
    if table == 'B08301' and n == 16 and label == 'Taxi or ride-hailing services':
        # One label serves all periods. The 2024 ACS changed respondents' choices.
        return 'Taxi (ride-hailing added in 2024)'
    if n == 1 and not label.startswith(('Median', 'Per capita')):
        return f"Total: {shells[table]['universe']}"
    return label


def status_value(est, moe):
    """-> (status, value, low, high, mark) following the Census Bureau's published codes."""
    if est is None:
        return 'missing', '', '', '', ''
    if est in WITHHELD:
        return 'suppressed', '', '', '', ''
    if est in NOT_AVAILABLE or est in OPEN_ENDED:
        return NOT_AVAILABLE.get(est) or OPEN_ENDED[est], '', '', '', 'open-ended' if est in OPEN_ENDED else ''
    if est <= -100000000:
        return 'missing', '', '', '', ''
    if moe is None or moe <= -100000000:
        return 'reported', fmt(est), '', '', ''
    return 'reported', fmt(est), fmt(est - moe), fmt(est + moe), ''


# ------------------------------------------------------------------ geographies

def tb_geos(raw):
    """GEO_ID -> (geo_type, code, name, county_fips) for the 2020-2024 and 1-year table-based files."""
    out = {'0100000US': ('nation', 'US', 'United States', ''), '0400000US42': ('state', '42', 'Pennsylvania', ''),
           '0400000US34': ('state', '34', 'New Jersey', '')}
    names = {}
    for fn in ('Geos20245YR.txt', 'Geos20241YR.txt'):
        with open(os.path.join(raw, fn), encoding='latin-1', newline='') as f:
            for r in csv.DictReader(f, delimiter='|'):
                if r['COMPONENT'] != '00' or r['STATE'] + r['COUNTY'] not in COUNTIES:
                    continue
                gid, lvl = r['GEO_ID'], r['SUMLEVEL']
                if lvl == '050':
                    out[gid] = ('county', r['STATE'] + r['COUNTY'], COUNTIES[r['STATE'] + r['COUNTY']], r['STATE'] + r['COUNTY'])
                elif lvl == '140':
                    out[gid] = ('tract', gid.split('US')[1], '', r['STATE'] + r['COUNTY'])
                elif lvl == '060':
                    nm = r['NAME'].split(',')
                    out[gid] = ('municipality', gid.split('US')[1], f'{nm[0].strip()}, {nm[1].strip()}', r['STATE'] + r['COUNTY'])
    return out


def seq_geos(raw, span, state):
    """LOGRECNO -> (geo_type, code, name, county) for a 2019 sequence-based geography file (component 00 only)."""
    out = {}
    p = os.path.join(raw, 's2019', f'{span}yr', state)
    d = next(os.path.join(p, x) for x in sorted(os.listdir(p)))
    with open(os.path.join(d, f'g2019{span}{state}.csv'), encoding='latin-1', newline='') as f:
        for r in csv.reader(f):
            lvl, comp, logrec, gid, name = r[2], r[3], r[4], r[-5], r[-4]
            if comp != '00':
                continue
            if lvl == '010':
                out[logrec] = ('nation', 'US', 'United States', '')
            elif lvl == '040' and gid[-2:] in ('42', '34'):
                out[logrec] = ('state', gid[-2:], name, '')
            elif lvl in ('050', '060', '140'):
                code = gid.split('US')[1]
                if code[:5] not in COUNTIES:
                    continue
                if lvl == '050':
                    out[logrec] = ('county', code, COUNTIES[code], code)
                elif lvl == '060':
                    nm = name.split(',')
                    out[logrec] = ('municipality', code, f'{nm[0].strip()}, {nm[1].strip()}', code[:5])
                else:
                    out[logrec] = ('tract-2010', code, '', code[:5])
    return out


# ------------------------------------------------------------------ readers

def read_tb(raw, kind, period, table):
    """-> {GEO_ID: {line: (estimate, margin)}} from a filtered table-based file."""
    path = os.path.join(raw, kind, period, f'{table}.tsv.gz')
    out = {}
    with gzip.open(path, 'rt', encoding='latin-1', newline='') as f:
        rd = csv.reader(f, delimiter='|')
        head = next(rd)
        cols = {}
        for i, h in enumerate(head[1:], start=1):
            m = re.fullmatch(rf'{table}_([EM])(\d{{3}})', h)
            if m:
                cols.setdefault(int(m.group(2)), {})[m.group(1)] = i
        for row in rd:
            out[row[0]] = {n: (num(row[c['E']]), num(row[c['M']])) for n, c in cols.items()}
    return out


def seq_lookup(raw, span):
    out = {}
    with open(os.path.join(raw, 's2019', f'ACS_{span}yr_Seq_Table_Number_Lookup.txt'), encoding='latin-1', newline='') as f:
        for r in csv.DictReader(f):
            if r['Start Position']:
                out[r['Table ID']] = (r['Sequence Number'], int(r['Start Position']), int(r['Total Cells in Table'].split()[0]))
    return out


def seq_line_labels(raw, span, table):
    """{line: raw label} from the 2019 lookup (labels carry their own indentation only by colon, so we compare leaf text)."""
    out, started = {}, False
    with open(os.path.join(raw, 's2019', f'ACS_{span}yr_Seq_Table_Number_Lookup.txt'), encoding='latin-1', newline='') as f:
        for r in csv.DictReader(f):
            if r['Table ID'] == table:
                started = True
                if r['Line Number'] and r['Line Number'].isdigit():
                    out[int(r['Line Number'])] = r['Table Title'].strip()
            elif started:
                break
    return out


def read_seq(raw, span, state, table):
    """-> {LOGRECNO: {line: (estimate, margin)}} for the 2019 sequence-based files of one state (tracts and the rest)."""
    seq, start, cells = seq_lookup(raw, span)[table]
    base = os.path.join(raw, 's2019', f'{span}yr', state)
    out = {}
    for d in sorted(os.listdir(base)):
        path = os.path.join(base, d, f'2019{span}{state}{seq}000.zip')
        if not os.path.exists(path):
            continue
        with zipfile.ZipFile(path) as z:
            files = {n[0]: n for n in z.namelist()}
            e = csv.reader(io.TextIOWrapper(z.open(files['e']), encoding='latin-1', newline=''))
            m = csv.reader(io.TextIOWrapper(z.open(files['m']), encoding='latin-1', newline=''))
            for er, mr in zip(e, m):
                if er[5] != mr[5]:
                    raise SystemExit('estimate and margin files disagree on row order')
                out[er[5]] = {n: (num(er[start - 1 + n - 1]), num(mr[start - 1 + n - 1])) for n in range(1, cells + 1)}
    return out


# ------------------------------------------------------------------ rows

def rows_for(table, shells, period, geos, data, lines=None, race='', other=''):
    suffix = f' ({race})' if race else ''
    """Reviewed-table rows for one table, one period, from {key: {line: (est, moe)}} and {key: geo descriptor}."""
    unit = unit_for(table)
    for key in sorted(data):
        g = geos.get(key)
        if not g or all(e is None for e, _ in data[key].values()):
            continue          # place not tabulated for this table (blank row): nothing was published
        for n in (lines or sorted(shells[table]['lines'])):
            est, moe = data[key].get(n, (None, None))
            status, value, low, high, mark = status_value(est, moe)
            yield [g[0], g[1], g[2], g[3], f'{table.lower()}-{n:03d}', measure_label(table, shells, n) + ('' if n == 1 else suffix), unit, TOPIC, period,
                   '', race, '', ' · '.join(x for x in (other, mark) if x), value, low, high, status]


def write_table(path, rows):
    """Sorted rows, gzip mtime 0, UTF-8, the same bytes every time."""
    rows = sorted(rows, key=lambda r: (r[4], r[8], r[0], r[1], r[9], r[10], r[11], r[12]))
    keys = set()
    for r in rows:
        k = (r[4], r[0], r[1], r[8], r[9], r[10], r[11], r[12])
        if k in keys:
            raise SystemExit(f'repeated key {k}')
        keys.add(k)
    if len(rows) > 400_000:
        raise SystemExit(f'{len(rows)} rows is over the 400,000-row limit')
    buf = io.StringIO(newline='')
    w = csv.writer(buf, lineterminator='\n')
    w.writerow(COLUMNS)
    w.writerows(rows)
    data = buf.getvalue().encode('utf-8')
    with open(path, 'wb') as raw_out:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw_out, mtime=0, compresslevel=9) as gz:
            gz.write(data)
    return len(rows), len(data)
