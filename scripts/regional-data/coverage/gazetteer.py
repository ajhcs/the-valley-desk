"""Build the coverage denominators from four Census state files, without a network call."""
import csv
import hashlib
import json
import sys
from pathlib import Path

counties = {'34005', '34007', '34015', '34021', '42017', '42029', '42045', '42091', '42101'}
base = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/'


def build(directory):
    sources, municipalities, tracts = [], {}, set()
    for kind in ('cousubs', 'tracts'):
        for state in ('34', '42'):
            name = f'2024_gaz_{kind}_{state}.txt'
            data = (directory / name).read_bytes()
            sources.append({'url': base + name, 'sha256': hashlib.sha256(data).hexdigest()})
            for row in csv.DictReader(data.decode('latin1').splitlines(), delimiter='\t'):
                code = row['GEOID']
                if code[:5] not in counties:
                    continue
                if not code.isdigit() or not code.startswith(state) or row['ANSICODE' if kind == 'cousubs' else 'GEOID'] == '00000000':
                    raise ValueError(code)
                if kind == 'cousubs':
                    if len(code) != 10 or code in municipalities or not row['NAME'].strip():
                        raise ValueError(code)
                    municipalities[code] = row['NAME'].strip()
                else:
                    if len(code) != 11 or code in tracts:
                        raise ValueError(code)
                    tracts.add(code)
    if (len(municipalities), len(tracts)) != (351, 1449):
        raise ValueError('Review the 2024 geography before changing the denominators')
    return dict(vintage=2024, sources=sources, municipalities=municipalities, tracts=sorted(tracts))


if __name__ == '__main__':
    print(json.dumps(build(Path(sys.argv[1])), indent=2))
