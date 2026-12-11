"""Download the HRSA annual tables into the review cache."""

import argparse
from pathlib import Path
import re
from urllib.request import Request, urlopen

INDEX = 'https://www.hrsa.gov/opa/program-integrity'
MATCH = re.compile(rb'href="(/opa/program-integrity/fy-(\d{2})-audit-results)"')


def fetch(url):
    headers = {'Accept': 'text/html,*/*;q=0.8', 'User-Agent': 'Mozilla/5.0'}
    with urlopen(Request(url, headers=headers), timeout=30) as response:
        if response.headers.get_content_type() != 'text/html':
            raise ValueError(f'Unexpected response from {url}')
        return response.read()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    index = fetch(INDEX)
    args.cache.mkdir(parents=True, exist_ok=True)
    (args.cache / 'audit-index.html').write_bytes(index)
    paths = {2000 + int(year): path.decode('ascii') for path, year in MATCH.findall(index)}
    if not paths:
        raise ValueError('No covered entity audit pages found in the index')
    for year, path in sorted(paths.items()):
        body = fetch(f'https://www.hrsa.gov{path}')
        if b'<table' not in body:
            raise ValueError(f'HRSA FY{year} returned no table')
        name = f'audit-{year}.html'
        (args.cache / name).write_bytes(body)
        print(name)


if __name__ == '__main__':
    main()
