"""Reconcile the frozen source, verify every format, then refresh the public edition."""
import csv
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
PUBLIC = ROOT / 'public/data-answers/county-coverage/2025'
OUTPUTS = ['places.sqlite', 'places.xlsx', 'places.parquet', 'grid.csv', 'coverage.csv',
           'observations.csv', 'sleep.csv', 'query.sql', 'duck.sql', 'schema.sql', 'answer.json', 'reproduce.zip']


def compact(folder):
    """Preserve cells in county order, with nulls for the unavailable estimates."""
    def rows(file):
        with (folder / file).open(newline='', encoding='utf-8') as stream:
            return list(csv.DictReader(stream))
    answer = json.loads((folder / 'answer.json').read_text())
    cells = rows('grid.csv')
    counties = {r['county_fips']: [r['county'], r['state']] for r in cells}
    items = []
    for indicator in rows('coverage.csv'):
        code = indicator['indicator']
        item = dict(code=code, label=indicator['description'], year=int(indicator['survey_year']))
        for form in ['AgeAdjPrv', 'CrdPrv']:
            series = [r for r in cells if r['indicator'] == code and r['form'] == form]
            assert [r['county_fips'] for r in series] == list(counties)
            item[form] = dict(id=series[0]['measure_id'], values=[
                [float(r[k]) for k in ('estimate', 'low95', 'high95')] if r['coverage'] == 'reported' else None
                for r in series])
        items.append(item)
    result = {key: answer[key] for key in ('release', 'notice', 'citation', 'as_checked', 'release_notes', 'corrections')}
    result['counties'] = [dict(fips=fips, name=name, state=state) for fips, (name, state) in counties.items()]
    result['indicators'] = items
    return json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n'


def build():
    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    with tempfile.TemporaryDirectory(dir=HERE) as scratch:
        d = Path(scratch)
        for name in ('README.md', 'check.R', 'schema.sql', 'query.sql', 'duck.sql', 'sheet.py', 'columnar.py', 'reconcile.py'):
            shutil.copyfile(HERE / name, d / name)
        shutil.copytree(HERE / 'raw', d / 'raw')
        subprocess.run([sys.executable, '-B', 'reconcile.py'], cwd=d, check=True)
        with (d / 'R-verification.txt').open('w') as log:
            subprocess.run([os.environ.get('RSCRIPT', 'Rscript'), '--vanilla', 'check.R'], cwd=d, check=True,
                           env={**os.environ, 'TMPDIR': str(d)}, stdout=log)
        for name, key in [('sheet.py', 'SHEET_PYTHON'), ('columnar.py', 'ARROW_PYTHON')]:
            subprocess.run([os.environ.get(key, sys.executable), '-B', name], cwd=d, check=True)
        page_data = compact(d)
        members = sorted(p for p in d.rglob('*') if p.is_file())
        with zipfile.ZipFile(d / 'reproduce.zip', 'w') as archive:
            for path in members:
                info = zipfile.ZipInfo(path.relative_to(d).as_posix(), (2026, 12, 25, 0, 0, 0))
                archive.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
        checks = ''.join(f'{hashlib.sha256((d / name).read_bytes()).hexdigest()}  {name}\n' for name in OUTPUTS)
        PUBLIC.mkdir(parents=True, exist_ok=True)
        for name in OUTPUTS:
            shutil.copyfile(d / name, PUBLIC / name)
        (PUBLIC / 'SHA256SUMS.txt').write_text(checks)
        (HERE / 'edition.json').write_text(page_data, encoding='utf-8')
        print((d / 'R-verification.txt').read_text())


if __name__ == '__main__':
    build()
