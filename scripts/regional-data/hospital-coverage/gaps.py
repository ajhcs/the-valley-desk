"""Compare a saved public site export with a prior export. Never impute a gap."""
import argparse
import csv
from collections import Counter
import json
from pathlib import Path

FIELDS = ('prices', 'quality', 'finance', 'capacity')
STATES = {'matched', 'no_match', 'lookup_only', 'held', 'not_applicable'}


def load(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.DictReader(stream))
    sites = {s['site_id']: s for s in rows}
    if not sites or len(sites) != len(rows) or not all(sites):
        raise ValueError('Expected distinct, nonempty inpatient site identifiers')
    for key, row in sites.items():
        if any(row.get(field) not in STATES for field in FIELDS):
            raise ValueError(f'Unknown or missing category status at {key}')
    return sites


def missing(row):
    return [field for field in FIELDS if row[field] != 'matched']


def audit(current, previous=None):
    queue = []
    changes = []
    for key, row in current.items():
        needs = missing(row)
        if needs:
            queue.append(dict(site_id=key, site_name=row['site_name'], county=row['county'],
                              missing_count=len(needs), missing=', '.join(needs),
                              **{field: row[field] for field in FIELDS}, price_coverage=row['price_coverage'],
                              site_url=row['site_url'], roster_url=row['roster_url']))
        if previous and key in previous:
            for field in FIELDS:
                if previous[key][field] != row[field]:
                    changes.append(dict(site_id=key, domain=field, before=previous[key][field], after=row[field]))
    queue.sort(key=lambda x: (x['missing_count'], x['county'], x['site_name'], x['site_id']))
    result = dict(sites=len(current), complete=len(current) - len(queue),
                  missing_one=sum(r['missing_count'] == 1 for r in queue),
                  missing_by_domain={f: sum(s[f] != 'matched' for s in current.values()) for f in FIELDS},
                  price_scope=dict(Counter(s['price_coverage'] for s in current.values())))
    if previous:
        result.update(added_sites=sorted(current.keys() - previous.keys()),
                      removed_sites=sorted(previous.keys() - current.keys()), changes=changes)
    return result, queue


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('sites', type=Path)
    cli.add_argument('output', type=Path)
    cli.add_argument('--previous', type=Path)
    args = cli.parse_args()
    result, queue = audit(load(args.sites), load(args.previous) if args.previous else None)
    with args.output.open('w', encoding='utf-8', newline='') as out:
        writer = csv.DictWriter(out, fieldnames=['site_id','site_name','county','missing_count','missing',
                                                 *FIELDS,'price_coverage','site_url','roster_url'])
        writer.writeheader()
        writer.writerows(queue)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
