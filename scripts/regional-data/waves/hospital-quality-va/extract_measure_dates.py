#!/usr/bin/env python3
"""Extract VA's own measurement periods from the Measure_Dates PDFs in the FY2021-FY2023 releases.

Those workbooks have no "VA Data Time Frame" column; each quarterly folder in the ZIP carries a
Measure_Dates_FYxxQx.pdf table instead. This helper needs pdfplumber (not part of the standard
library), so it only writes the reviewed lookup `measure-dates.json`; `project.py` reads that file.

    python3 -I extract_measure_dates.py CACHE_DIRECTORY     # the folder holding the VA ZIPs
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
from zipfile import ZipFile

import pdfplumber

HERE = Path(__file__).resolve().parent
RELEASES = {2021: 'dk4k-6q54', 2022: 'twqi-8g6f', 2023: 'acry-f5hs'}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('cache', type=Path)
    cache = cli.parse_args().cache
    inputs = {s['dataset']: s for s in json.loads((HERE / 'inputs.json').read_text())}
    entries = []
    for year, dataset in RELEASES.items():
        path = cache / (dataset + '.zip')
        if hashlib.sha256(path.read_bytes()).hexdigest() != inputs[dataset]['sha256']:
            raise ValueError('Unexpected VA release ' + dataset)
        with ZipFile(path) as archive:
            for member in sorted(archive.namelist()):
                match = re.fullmatch(r'.*Measure_Dates_FY(\d\d)Q([1-4])\.pdf', member)
                if not match:
                    continue
                raw = archive.read(member)
                with pdfplumber.open(io.BytesIO(raw)) as pdf:
                    for page in pdf.pages:
                        for table in page.extract_tables():
                            for row in table:
                                if not row[0] or row[0].startswith('Measure') or not row[2]:
                                    continue
                                entries.append({
                                    'year': 2000 + int(match[1]), 'quarter': int(match[2]),
                                    'identifier': row[0].replace('\n', ''),
                                    'description': ' '.join(row[1].split()),
                                    'va_data_time': row[2].replace('\n', '').strip(),
                                    'file': Path(member).name, 'file_sha256': hashlib.sha256(raw).hexdigest(),
                                })
    entries.sort(key=lambda e: (e['year'], e['quarter'], e['identifier'], e['description']))
    (HERE / 'measure-dates.json').write_text(json.dumps(entries, indent=1, ensure_ascii=False) + '\n')
    print(len(entries), 'measure-date rows')


if __name__ == '__main__':
    main()
