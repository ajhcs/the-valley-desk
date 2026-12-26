"""Offline Census C27016 county edition. The source has no missing or suppressed cells."""
from collections import Counter
import csv
from hashlib import sha256
import gzip
import io
import json
import math
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
COUNTIES = {'34005':'Burlington', '34007':'Camden', '34015':'Gloucester', '34021':'Mercer',
            '42017':'Bucks', '42029':'Chester', '42045':'Delaware', '42091':'Montgomery', '42101':'Philadelphia'}
AGES = {'under19':'Under 19 years:', '19-64':'19 to 64 years:', '65plus':'65 years and over:'}
BANDS = range(2, 43, 10)
PERIOD = '2020-2024'
NOTICE = 'Source: U.S. Census Bureau, American Community Survey. This product is not endorsed or certified by the Census Bureau.'


def share(n, mn, d, md):
    if d == 0:
        return None, None, 'zero_den'
    p = n / d
    a, b = mn**2, (p * md)**2
    margin = 100 * math.sqrt(a - b if a > b and n < d else a + b) / d
    screen = 'under100' if d < 100 else 'wide' if margin > 10 else 'passes'
    return round(p * 100, 5), round(margin, 5), screen


def collect(raw):
    source = json.loads((raw / 'source.json').read_text())
    reference = json.loads((raw / 'reference.json').read_text())
    shell = (raw / 'definitions.txt').read_bytes()
    assert sha256(shell).hexdigest() == reference['definitions_sha256']
    fields = list(csv.DictReader(io.StringIO(shell.decode('latin1')), delimiter='|'))
    universe = fields[0]['Universe']
    assert universe == 'Civilian noninstitutionalized population for whom poverty status is determined'
    assert all(f['Universe'] == universe for f in fields)
    assert [f['Unique ID'] for f in fields] == [f'C27016_{n:03}' for n in range(1,52)]
    content = gzip.decompress((raw / 'regional.dat.gz').read_bytes())
    assert sha256(content).hexdigest() == source['kept_uncompressed_sha256']
    reader = csv.reader(io.StringIO(content.decode('ascii')), delimiter='|')
    header = next(reader)
    assert header == ['GEO_ID'] + [f'C27016_{k}{i:03}' for i in range(1,52) for k in 'EM']
    seen, rows, screen, records = set(), [], Counter(), []
    for geo, *cells in reader:
        prefix, code = geo.split('US')
        assert prefix == {5:'0500000', 11:'1400000'}[len(code)] and code[:5] in COUNTIES
        assert geo not in seen and code.isdigit()
        seen.add(geo)
        # Reject a changed release with missing cells or Census sentinel codes.
        assert len(cells) == 102 and all(v.isdigit() for v in cells)
        records.append((geo, 'county' if len(code)==5 else 'tract', code[:5], code, PERIOD, *map(int,cells)))
        values = {i:(int(x), int(m)) for i,(x,m) in enumerate(zip(cells[::2], cells[1::2]),1)}
        assert sum(values[i][0] for i in BANDS) == values[1][0]
        for band in BANDS:
            income = fields[band-1]['Label'].rstrip(':')
            assert sum(values[band+j][0] for j in (1,4,7)) == values[band][0]
            for age, line in zip(AGES, (band+1,band+4,band+7)):
                assert fields[line-1]['Label'] == AGES[age]
                assert fields[line+1]['Label'] == 'No health insurance coverage'
                n, mn = values[line+2]
                d, md = values[line]
                assert n + values[line+1][0] == d
                pct, moe, status = share(n, mn, d, md)
                if len(code) == 11:
                    if band == 2 and age == '19-64':
                        screen[status] += 1
                    continue
                if age == '19-64':
                    assert reference['adult_counties'][code][income] == dict(
                        den=d, den_moe=md, num=n, num_moe=mn, status=status, pct=pct, moe_pp=moe)
                rows.append(dict(county_fips=code, county=COUNTIES[code], state='PA' if code.startswith('42') else 'NJ',
                                 period=PERIOD, age=age, income_line=band, income=income, population=d,
                                 population_moe90=md, uninsured=n, uninsured_moe90=mn, share_pct=pct,
                                 share_moe90_pp=moe, screen=status, count_status='reported',
                                 population_line=f'C27016_{line:03}', uninsured_line=f'C27016_{line+2:03}',
                                 universe=universe, source=source['url']))
    assert len(seen) == source['kept_data_rows'] == 1458 and len(rows) == 135
    assert all(row['screen']=='passes' for row in rows)
    assert screen == reference['adult_below_screen']
    columns = ['GEO_ID','geo_type','county_fips','geo_code','period', *header[1:]]
    return rows, columns, records, dict(**source, period=PERIOD, universe=universe, notice=NOTICE,
                      shell_url=reference['shell_url'], shell_sha256=reference['shell_sha256'],
                      county_rows=len(rows), suppressed=0, missing=0, adult_below_tract_screen=screen)


def build():
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    rows, native, records, source = collect(HERE / 'raw')
    public = (HERE.parents[4] / 'public/data-answers/poverty-insurance' / PERIOD
              if HERE.parent.name == 'poverty-insurance' and HERE.name == PERIOD and len(HERE.parents) > 4
              else HERE / 'rebuilt')
    with tempfile.TemporaryDirectory(dir=HERE) as temp:
        d = Path(temp)
        shutil.copytree(HERE / 'raw', d / 'raw')
        for name in ('build.py', 'query.sql', 'check.R', 'README.md'):
            shutil.copyfile(HERE / name, d / name)
        with (d / 'counties.csv').open('w', newline='') as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]), lineterminator='\n')
            writer.writeheader()
            writer.writerows(rows)
        with (d / 'census.csv').open('w', newline='') as stream:
            writer = csv.writer(stream, lineterminator='\n')
            writer.writerow(native)
            writer.writerows(records)
        (d / 'source.json').write_text(json.dumps(source, indent=2)+'\n')
        db = sqlite3.connect(d / 'census.sqlite')
        columns = ','.join(key+' '+{int:'INTEGER',float:'REAL',str:'TEXT'}[type(v)] for key,v in rows[0].items())
        db.execute(f'CREATE TABLE county_groups({columns}, PRIMARY KEY(county_fips,age,income_line)) STRICT')
        db.executemany('INSERT INTO county_groups VALUES('+','.join('?' for _ in rows[0])+')',
                       [tuple(row.values()) for row in rows])
        definitions = ','.join(k+(' TEXT' if i<5 else ' INTEGER')+' NOT NULL' for i,k in enumerate(native))
        db.execute(f'CREATE TABLE census({definitions}, PRIMARY KEY(GEO_ID)) STRICT')
        db.executemany('INSERT INTO census VALUES('+','.join('?' for _ in native)+')', records)
        assert db.execute('SELECT * FROM census ORDER BY rowid').fetchall() == records
        db.execute('CREATE TABLE provenance(metadata TEXT)')
        db.execute('INSERT INTO provenance VALUES(?)', (json.dumps(source),))
        db.commit()
        db.row_factory = sqlite3.Row
        assert [dict(r) for r in db.execute('SELECT * FROM county_groups ORDER BY rowid')] == rows
        assert [len(db.execute(q).fetchall()) for q in (d/'query.sql').read_text().split(';') if q.strip()] == [9,5,408]
        db.close()
        subprocess.run([os.environ.get('RSCRIPT','Rscript'), '--vanilla', 'check.R'], cwd=d, check=True,
                       env={**os.environ, 'TMPDIR': str(d)})
        members = sorted(p for p in d.rglob('*') if p.is_file())
        with zipfile.ZipFile(d/'reproduce.zip','w') as archive:
            for p in members:
                info = zipfile.ZipInfo(p.relative_to(d).as_posix(), (2026,12,25,0,0,0))
                archive.writestr(info, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
        outputs = ['counties.csv','census.csv','census.sqlite','source.json','query.sql','reproduce.zip']
        public.mkdir(parents=True, exist_ok=True)
        for name in outputs:
            shutil.copyfile(d/name, public/name)
        (public/'SHA256SUMS.txt').write_text(''.join(f'{sha256((d/n).read_bytes()).hexdigest()}  {n}\n' for n in outputs))
        keep = ['county_fips','age','income_line','population','population_moe90','uninsured','uninsured_moe90','share_pct','share_moe90_pp']
        model = dict(source=source, counties=COUNTIES, groups=[{k:r[k] for k in keep} for r in rows])
        (HERE/'edition.json').write_text(json.dumps(model,separators=(',',':'))+'\n')


if __name__ == '__main__':
    build()
