#!/usr/bin/env python3
"""Bond register for the Schedule K lines (D045, D144).

    python3 -I bond_register.py RAW OUT_DIR
        RAW     folder with xml/<object id>.xml for every return (the irs-990 added_returns.py raw folder)
        OUT_DIR where records-irs-hospital-tax-exempt-bonds-parent-filers.jsonl and bond-register.json are written

What it does
 1. Reads the 614 existing "yearly filing" lines (records.jsonl) and extracts Schedule K lines from the returns added in
    irs-990/filings.json (every return not in reviewed-amounts-digest.json) with collect.bond_rows (same extractor, same fields).
 2. Keeps all lines of the added filers except the national system Trinity Health Corporation, whose return lists bonds of
    every state: only the lines whose issuer is one of the nine-county authorities in KEEP_ISSUERS are kept.
 3. Gives every bond a stable id from filer, issue date and issue price.  The series label is NOT in the key: filers
    relabel the same bond from year to year (None, A, B, D...), so a key that held the label would split one bond into several.
    The labels seen are listed on the bond instead.  Date conflicts are settled in DATE_DECISIONS below, in writing.
 4. Keeps the newest return per bond and calls the lines "yearly filings".
 5. Finds, for the four organizations that stopped reporting (St. Mary, Mercy, Temple, Jefferson), the filer that reports
    the same issues now.
 6. Adds recent issues from the audited statements already held in waves/hospital-credit (tju-audited-debt-2026), marked
    as another source and never added when the same issue is already on a return.
"""
import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
IRS = HERE.parents[1] / 'irs-990'
sys.path.insert(0, str(HERE))
import collect  # noqa: E402

NEW_SOURCE = 'irs-hospital-tax-exempt-bonds-parent-filers'

# Issuers of the nine-county issues that Trinity Health Corporation now reports (everything else on its return is another state).
KEEP_ISSUERS = {'351443425': re.compile(r'ST\.? MARY HOSPITAL AUTHORITY|SAINT MARY HOSPITAL AUTHORITY|MONTGOMERY COUNTY HIGHER EDU', re.I)}

# Pairs of dates for one filer and one issue price (D045).  Reviewed by reading the lines of every year (years do not overlap, same issuer,
# same price) except the one pair that is two bonds.  canonical_date is the date on the newest return; the old date is kept as an alias.
DATE_DECISIONS = {
    ('231352152', 154203713): {'verdict': 'same_bond', 'canonical_date': '2009-11-04',
                               'why': 'FY2010 return says 2009-11-01; FY2011 to FY2016 say 2009-11-04; same issuer (Montgomery County Higher Education and Health Authority), same price, no year has both.'},
    ('231352174', 8000000): {'verdict': 'same_bond', 'canonical_date': '2009-11-12',
                             'why': 'Telford Industrial Development Authority, same price in FY2010 to FY2016, dates 2008-11-12 (FY2010-12), 2008-12-30 (FY2013), 2009-11-12 (FY2014-16); no year has two dates. The date changes between returns, so it is flagged date_conflict_between_returns; the newest return is kept.'},
    ('231352685', 100000000): {'verdict': 'two_bonds',
                               'why': 'UPHS Series A of 2014-06-12 (FY2014-FY2020) and a commercial paper program of 2024-11-19 (FY2025): different issuers, ten years apart, both $100,000,000.'},
    ('231352685', 398010258): {'verdict': 'same_bond', 'canonical_date': '2015-07-19',
                               'why': 'UPHS series of 2015; FY2015-FY2017 say 2015-05-19, FY2018-FY2025 say 2015-07-19; same issuer and price; no year has both.'},
    ('231352685', 443182248): {'verdict': 'same_bond', 'canonical_date': '2017-12-31',
                               'why': 'UPHS Series A of 2017; FY2018 says 2017-12-13, FY2019-FY2025 say 2017-12-31; same issuer and price; no year has both.'},
}

# The four organizations of D144 and the reporter that took over.
STOPPED = {
    '231913910': 'St. Mary Medical Center',
    '231352191': 'Mercy Catholic Medical Center of Southeastern Pennsylvania',
    '232825878': 'Temple University Hospital, Inc.',
    '232829095': 'Thomas Jefferson University Hospitals, Inc.',
}
SUCCESSOR_CANDIDATES = {'231913910': ['351443425', '232212638'], '231352191': ['351443425', '232212638'],
                        '232825878': ['232825881'], '232829095': ['231352651']}


PARENT_NAMES = {'351443425': ['trinity health corporation'], '232212638': ['trinity health of the mid-atlantic region'],
                '232825881': ['temple university health system', 'temple university health system inc'],
                '231352651': ['tju', 'thomas jefferson university']}


def controlling_entities(raw, filing):
    root = ET.parse(raw / 'xml' / f'{filing["object_id"]}.xml').getroot()
    return {(' '.join(t.strip() for t in e.itertext() if t.strip())).lower()
            for e in root.iter('{http://www.irs.gov/efile}DirectControllingEntityName')}


def norm_issuer(name):
    return re.sub(r'[^a-z]', '', (name or '').lower().replace('saint', 'st'))[:18]


def bond_key(filer, date, price):
    return filer, date, price


def make_id(filer, date, price):
    return f'bond:{filer}:{date.replace("-", "")}:{price}'


def main():
    raw, out = Path(sys.argv[1]), Path(sys.argv[2])
    filings = json.loads((IRS / 'filings.json').read_text())
    first_review = set(json.loads((IRS / 'reviewed-amounts-digest.json').read_text()))
    added_ids = {f['object_id'] for f in filings if f['return_id'] not in first_review}
    names = {f['ein']: f['name'] for f in filings}
    existing = [json.loads(line) for line in (HERE / 'records.jsonl').open(encoding='utf-8')]

    new_lines, dropped = [], defaultdict(int)
    for f in filings:
        if f['source_format'] != 'xml' or f['object_id'] not in added_ids:
            continue
        root = ET.parse(raw / 'xml' / f'{f["object_id"]}.xml').getroot()
        for rec in collect.bond_rows(f, root):
            rx = KEEP_ISSUERS.get(f['ein'])
            if rx and not rx.search(rec['fields']['issuer_name_as_filed'] or ''):
                dropped[f['ein']] += 1
                continue
            new_lines.append(rec)

    # ---- bond ids ----------------------------------------------------------------------------------------
    pair_dates = defaultdict(set)
    for r in existing + new_lines:
        f = r['fields']
        pair_dates[(f['filer_ein'], f['issue_price_usd'])].add(f['issue_date'])
    decisions_used = {}
    bonds = {}

    def assign(r, scope):
        f = r['fields']
        key = (f['filer_ein'], f['issue_price_usd'])
        date = f['issue_date']
        verdict = DATE_DECISIONS.get(key)
        if verdict and verdict['verdict'] == 'same_bond':
            decisions_used[key] = verdict
            canonical = verdict['canonical_date']
        else:
            if verdict:
                decisions_used[key] = verdict
            canonical = date
        if date is None or f['issue_price_usd'] is None:
            bid = f'bond:{f["filer_ein"]}:unkeyed:{hashlib.sha1(r["id"].encode()).hexdigest()[:10]}'
        else:
            bid = make_id(f['filer_ein'], canonical, f['issue_price_usd'])
        b = bonds.setdefault(bid, {'bond_id': bid, 'filer_ein': f['filer_ein'], 'filer_name': names.get(f['filer_ein']),
                                   'issue_date': canonical, 'issue_price_usd': f['issue_price_usd'], 'alias_issue_dates': set(),
                                   'series_labels_seen': set(), 'issuer_names_seen': set(), 'bond_issuer_eins': set(), 'lines': [],
                                   'line_set': scope})
        if date != canonical:
            b['alias_issue_dates'].add(date)
        if f['issue_reference_as_filed']:
            b['series_labels_seen'].add(f['issue_reference_as_filed'])
        if f['issuer_name_as_filed']:
            b['issuer_names_seen'].add(f['issuer_name_as_filed'])
        if f['bond_issuer_ein']:
            b['bond_issuer_eins'].add(f['bond_issuer_ein'])
        b['lines'].append(r)
        return bid

    line_to_bond = {}
    for r in existing:
        line_to_bond[r['id']] = assign(r, 'existing-23-filers')
    for r in new_lines:
        line_to_bond[r['id']] = assign(r, 'added-filers')
        r['fields']['bond_id'] = line_to_bond[r['id']]
        r['source_id'] = NEW_SOURCE

    register = []
    for bid, b in sorted(bonds.items()):
        lines = sorted(b['lines'], key=lambda r: (r['period_end'], r['fields']['amended_return_marked'], r['id']))
        newest = lines[-1]
        years = sorted({r['period_end'] for r in lines})
        register.append({
            'bond_id': bid, 'filer_ein': b['filer_ein'], 'filer_name': b['filer_name'], 'line_set': b['line_set'],
            'issue_date': b['issue_date'], 'alias_issue_dates': sorted(d for d in b['alias_issue_dates'] if d),
            'date_conflict_between_returns': bool(b['alias_issue_dates']),
            'issue_price_usd': b['issue_price_usd'], 'bond_issuer_eins': sorted(b['bond_issuer_eins']),
            'issuer_name_on_newest_return': newest['fields']['issuer_name_as_filed'],
            'series_labels_seen': sorted(b['series_labels_seen']),
            'first_year_end': years[0], 'last_year_end': years[-1],
            'yearly_filings': len(lines), 'distinct_return_year_ends': len(years),
            'newest_line_id': newest['id'], 'newest_return_object_id': newest['fields']['irs_object_id'],
            'line_ids': [r['id'] for r in lines],
            'record_kind': 'irs_return_schedule_k',
        })

    # ---- who reports for the organizations that stopped ---------------------------------------------------------
    by_filer_year = defaultdict(set)
    for f in filings:
        by_filer_year[f['ein']].add(f['period_end'])
    succ = []
    reg_by_filer = defaultdict(list)
    for b in register:
        reg_by_filer[b['filer_ein']].append(b)
    for ein, label in STOPPED.items():
        old = reg_by_filer.get(ein, [])
        last_k = max((b['last_year_end'] for b in old), default=None)
        entry = {'organization_ein': ein, 'organization': names.get(ein), 'organization_label': label,
                 'bonds_it_reported': len(old), 'last_year_it_reported_bonds': last_k,
                 'later_returns_without_schedule_k': sum(1 for y in by_filer_year[ein] if last_k and y > last_k), 'candidates': []}
        last_return = max((f for f in filings if f['ein'] == ein and f['source_format'] == 'xml'), key=lambda f: f['period_end'])
        controllers = controlling_entities(raw, last_return)
        entry['last_return_checked'] = {'object_id': last_return['object_id'], 'year_end': last_return['period_end']}
        for cand in SUCCESSOR_CANDIDATES[ein]:
            cand_bonds = reg_by_filer.get(cand, [])
            exact, same_issue = [], []
            for ob in old:
                for cb in cand_bonds:
                    if cb['issue_date'] == ob['issue_date'] or ob['issue_date'] in cb['alias_issue_dates']:
                        if cb['issue_price_usd'] == ob['issue_price_usd']:
                            exact.append((ob['bond_id'], cb['bond_id']))
                            break
                        if norm_issuer(cb['issuer_name_on_newest_return']) == norm_issuer(ob['issuer_name_on_newest_return']):
                            same_issue.append((ob['bond_id'], cb['bond_id']))
                            break
            first = min((b['first_year_end'] for b in cand_bonds if any(b['bond_id'] == c for _, c in exact + same_issue)), default=None)
            last = max((b['last_year_end'] for b in cand_bonds if any(b['bond_id'] == c for _, c in exact + same_issue)), default=None)
            entry['candidates'].append({'named_as_direct_controlling_entity_on_schedule_r_of_last_return': any(n in controllers for n in PARENT_NAMES[cand]),
                                        'filer_ein': cand, 'filer': names.get(cand), 'same_issue_and_price': exact,
                                        'same_issue_date_and_issuer_other_amount': same_issue,
                                        'first_year_end_on_that_filer': first, 'last_year_end_on_that_filer': last})
        best = max(entry['candidates'], key=lambda c: (len(c['same_issue_and_price']) + len(c['same_issue_date_and_issuer_other_amount']),
                                                         c['named_as_direct_controlling_entity_on_schedule_r_of_last_return'],
                                                         c['filer_ein'] in ('351443425', '232825881', '231352651')))
        found = len(best['same_issue_and_price']) + len(best['same_issue_date_and_issuer_other_amount'])
        entry['reporting_successor'] = {'filer_ein': best['filer_ein'], 'filer': best['filer'],
                                        'first_year_end': best['first_year_end_on_that_filer'], 'last_year_end': best['last_year_end_on_that_filer'],
                                        'basis': ('same issues found on the successor return' if found else
                                                  'parent named on Schedule R; this organization\'s own listed issue does not appear on the parent\'s returns in any year (retired or refunded before, or not itemized)')}
        succ.append(entry)

    # ---- recent issues from the audited statements already held (waves/hospital-credit) -------------------------
    other = []
    held = [json.loads(line) for line in (HERE.parent / 'hospital-credit' / 'records.jsonl').open(encoding='utf-8')
            if '"tju-audited-debt-2026"' in line and '"hospital-bond-proceeds"' in line]
    tju = reg_by_filer.get('231352651', [])
    for h in held:
        f = h['fields']
        month = h['period_start'][:7]
        approx = f['proceeds_usd_as_reported_rounded']
        match = [b for b in tju if b['issue_date'].startswith(month) or (month == h['period_start'][:7])]
        match = [b for b in tju if b['issue_date'][:7] == month and abs(b['issue_price_usd'] - approx) <= 0.05 * approx]
        other.append({'record_kind': 'audited_financial_statements', 'source_record_id': h['id'], 'source_id': h['source_id'],
                      'filer_ein': '231352651', 'organization': 'Thomas Jefferson University', 'issue_month': month,
                      'series_as_reported': f['series'], 'proceeds_usd_as_reported_rounded': approx,
                      'source_precision': f['source_precision'], 'source_url': h['source_url'],
                      'already_on_a_return': bool(match), 'same_bond_as': [b['bond_id'] for b in match],
                      'added_as_separate_bond': not match,
                      'note': ('Same issue as the bond on the IRS return, so it is not added a second time.' if match else
                               'Not on any return yet (the return for the year ending June 2026 is not filed); listed with the source named.')})
    register_doc = {
        'generated_from': 'Schedule K lines of the 23 reviewed filers (records.jsonl, 614 lines) and of the added filers',
        'method': 'bond_id = bond:<filer ein>:<issue date>:<issue price>; series label not in the key; newest return kept; lines are yearly filings',
        'counts': {'existing_lines': len(existing), 'existing_bonds': len(reg_by_filer_subset(register, 'existing-23-filers')),
                   'added_lines_kept': len(new_lines), 'added_lines_dropped_other_states': dict(dropped),
                   'added_bonds': len(reg_by_filer_subset(register, 'added-filers'))},
        'date_decisions': [{'filer_ein': k[0], 'issue_price_usd': k[1], 'dates_seen': sorted(d for d in pair_dates[k] if d), **v}
                           for k, v in sorted(decisions_used.items())],
        'reporting_successors': succ,
        'bond_totals_by_organization': [
            {'filer_ein': e, 'organization': names.get(e), 'bonds': len(v), 'yearly_filings': sum(b['yearly_filings'] for b in v),
             'first_year_end': min(b['first_year_end'] for b in v), 'last_year_end': max(b['last_year_end'] for b in v)}
            for e, v in sorted(reg_by_filer.items())],
        'other_source_issues': other,
        'bonds': register,
        'line_to_bond': {k: v for k, v in sorted(line_to_bond.items()) if k.split(':')[1] in {r['id'].split(':')[1] for r in existing}},
    }
    (out / 'bond-register.json').write_text(json.dumps(register_doc, indent=1, ensure_ascii=False) + '\n')
    new_lines.sort(key=lambda r: r['id'])
    with (out / f'records-{NEW_SOURCE}.jsonl').open('w', encoding='utf-8') as stream:
        for r in new_lines:
            stream.write(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n')
    print(json.dumps({**register_doc['counts'], 'bond_ids_in_total': len(register), 'date_decisions': len(decisions_used)}, indent=1))


def reg_by_filer_subset(register, line_set):
    return [b for b in register if b['line_set'] == line_set]


if __name__ == '__main__':
    main()
