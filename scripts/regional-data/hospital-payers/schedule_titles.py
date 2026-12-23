"""Build public labels for comparison codes and historical MS-DRGs in hospital files."""
from pathlib import Path
import csv
import hashlib
import io
import json
import sys
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent


def project(cache):
    schedules = json.loads((HERE / 'published-schedules.json').read_text())['schedules']
    keys = {row['code'].split(':')[1].zfill(3) for schedule in schedules
            for group in schedule['relationships'] for row in group['codes']}
    current, legacy = {}, set()
    with (HERE.parent / 'code-meanings/out/codes.jsonl').open() as stream:
        for line in stream:
            record = json.loads(line)
            if not record['key'].startswith('MS-DRG:'):
                continue
            code = record['key'].split(':')[1]
            versions = record.get('versions', {})
            if not versions:
                legacy.add(code)
            else:
                version = '43' if '43' in versions else max(versions)
                current[code] = {'title': versions[version]['title'], 'year': int(version) + 1983}
    history = {}
    sources = json.loads((HERE / 'cms-history.json').read_text())
    for year, src in sorted(sources.items()):
        path = cache / (year + '.zip')
        if hashlib.sha256(path.read_bytes()).hexdigest() != src['sha256']:
            raise ValueError(f'CMS source changed for FY {year}')
        with ZipFile(path) as archive:
            text = archive.read(src['member']).decode('cp1252')
        table = {}
        for row in csv.reader(io.StringIO(text), delimiter='\t'):
            if len(row) < 7 or len(row[0]) != 3 or not row[0].isdigit() or row[4] not in ('SURG', 'MED'):
                continue
            if not row[5].strip() or row[0] in table:
                raise ValueError(f'Invalid label {year}/{row[0]}')
            table[row[0]] = ' '.join(row[5].split())
        if len(table) < 700 or '001' not in table:
            raise ValueError(f'Incomplete CMS table for FY {year}')
        for code in legacy & table.keys():
            history[code] = {'year': int(year), 'title': table[code]}
    labels = {**current, **history}
    if keys - labels.keys():
        raise ValueError(f'Unresolved comparison codes: {sorted(keys - labels.keys())}')
    print(len(keys), 'schedule titles,', len(history), 'historical references,',
          len(legacy - history.keys()), 'unresolved historical keys')
    return {k: labels[k] for k in keys}, history


if __name__ == '__main__':
    schedule, historical = project(Path(sys.argv[1]))
    for name, data in [('schedule-titles', schedule), ('historical-ms-drg', historical)]:
        (HERE / (name + '.json')).write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
