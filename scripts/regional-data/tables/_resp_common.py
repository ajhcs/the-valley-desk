"""Shared CSV/gzip writer for the respiratory reviewed tables (standard library only)."""
import csv, gzip, io

COLUMNS = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period', 'sex', 'race',
           'age', 'other', 'value', 'low', 'high', 'status']
COUNTIES = {'42017': 'Bucks County, PA', '42029': 'Chester County, PA', '42045': 'Delaware County, PA',
            '42091': 'Montgomery County, PA', '42101': 'Philadelphia County, PA', '34005': 'Burlington County, NJ',
            '34007': 'Camden County, NJ', '34015': 'Gloucester County, NJ', '34021': 'Mercer County, NJ'}


def write(rows, path):
    keys = set()
    for r in rows:
        for c in COLUMNS:
            r.setdefault(c, '')
        k = (r['measure'], r['geo_type'], r['geo_code'], r['period'], r['sex'], r['race'], r['age'], r['other'])
        if k in keys:
            raise ValueError('duplicate key %r' % (k,))
        keys.add(k)
    rows.sort(key=lambda r: [str(r[c]) for c in COLUMNS])
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\n')
    w.writerow(COLUMNS)
    for r in rows:
        w.writerow([r[c] for c in COLUMNS])
    data = buf.getvalue().encode('utf-8')
    with open(path, 'wb') as raw:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0, compresslevel=9) as g:
            g.write(data)
    return len(rows)
