"""Reviewed parent company for each pharmacy company name on the regional 340B contracts (D051). The filed name is kept.

usage: python3 -B pharmacy_parents.py        (reads records-hrsa-340b-hospitals.jsonl and records-hrsa-340b-other-entities.jsonl)
A name is the text before the first comma or ' DBA' of the pharmacy name as filed, as the design groups them.
A rule gives the parent only where a public document names the subsidiary: the parent's own SEC Exhibit 21 list of subsidiaries,
or a filing or press report of the sale. Names that match no rule are listed as 'no parent found' (independent or unknown), after being
checked against the eight Exhibit 21 lists in SOURCES; they are not guessed.
"""
import json, re
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = 'hrsa-340b-pharmacy-parents'
SEC = 'https://www.sec.gov/Archives/edgar/data/'
SOURCES = {
    'cvs': ('CVS Health Corporation', SEC + '64803/000006480326000010/exhibit211-2025.htm', 'CVS Health 10-K for 2025, Exhibit 21.1 (subsidiaries as of 2025-12-31)'),
    'wba': ('Walgreens Boots Alliance, Inc.', SEC + '1618921/000161892124000084/a4q24exhibit21.htm', 'Walgreens Boots Alliance 10-K for fiscal 2024, Exhibit 21'),
    'cigna': ('The Cigna Group', SEC + '1739940/000173994026000006/exh_21x10-k25q4.htm', 'Cigna Group 10-K for 2025, Exhibit 21'),
    'unh': ('UnitedHealth Group Incorporated', SEC + '731766/000073176626000062/unhex21112312025.htm', 'UnitedHealth Group 10-K for 2025, Exhibit 21.1'),
    'elv': ('Elevance Health, Inc.', SEC + '1156039/000115603926000013/exhibit21-20251231forform1.htm', 'Elevance Health 10-K for 2025, Exhibit 21 (subsidiaries as of 2026-02-01)'),
    'rad': ('Rite Aid Corporation (New Rite Aid, LLC)', SEC + '84129/000155837023007488/rad-20230304xex21.htm', 'Rite Aid 10-K for fiscal 2023, Exhibit 21'),
    'wmt': ('Walmart Inc.', SEC + '104169/000010416926000055/wmtexhibit21fy26.htm', 'Walmart 10-K for fiscal 2026, Exhibit 21'),
    'oc': ('Option Care Health, Inc.', SEC + '1014739/000101473926000008/ex211-2025listofsubsidiari.htm', 'Option Care Health 10-K for 2025, Exhibit 21.1'),
}
HISTORY = {
    'wba': [{'owner': 'Walgreens Boots Alliance, Inc.', 'to': '2025-08-28', 'source': SEC + '1618921/000119312525190603/d87240d8k.htm'},
            {'owner': 'Sycamore Partners (Walgreens Boots Alliance taken private)', 'from': '2025-08-28', 'source': SEC + '1618921/000119312525190603/d87240d8k.htm', 'basis': 'WBA Form 8-K of 2025-08-28 reporting completion of the merger'}],
    'cigna': [{'owner': 'The Cigna Group', 'from': '2018-12-20', 'source': SEC + '1739940/000095015918000533/cigna8k.htm', 'basis': 'Cigna Form 8-K of 2018-12-26 on the Express Scripts acquisition (Express Scripts and Accredo only)'}],
    'rad': [{'owner': 'Rite Aid Corporation', 'to': '2025-10-06', 'source': 'https://www.bisnow.com/national/news/retail/pharmacy-chain-rite-aid-closes-89-remaining-stores-131245', 'basis': 'Bisnow article of 2025-10-06: the chain closed the last of its 89 remaining stores (an end date is not given; the article date is the latest possible)'}],
}
# (pattern on the upper-case company name, source key, parent family label)
RULES = [
    (r'RITE AID|ECKERD|THRIFT DRUG', 'rad'),
    (r'WALGREEN', 'wba'),
    (r'PENNSYLVANIA CVS|NEW JERSEY CVS|DELAWARE CVS|\bCVS\b|CAREMARK|LONGS DRUG|PROCARE', 'cvs'),
    (r'ACCREDO|EXPRESS SCRIPTS|ESI MAIL', 'cigna'),
    (r'OPTUM|GENOA HEALTHCARE|DIPLOMAT', 'unh'),
    (r'CARELONRX|BIOPLUS', 'elv'),
    (r'WAL-MART|WALMART', 'wmt'),
    (r'OPTION CARE', 'oc'),
]
# Parent known to the owner of the family but not listed in its Exhibit 21; kept apart as weaker evidence.
WEAK = {'GENOA HEALTHCARE', 'DIPLOMAT'}


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')[:80] or 'unnamed'


def main():
    contracts = defaultdict(lambda: {'names': Counter(), 'status': Counter()})
    for name in ('records-hrsa-340b-hospitals.jsonl', 'records-hrsa-340b-other-entities.jsonl'):
        for line in (HERE / name).open(encoding='utf-8'):
            r = json.loads(line)
            if r['record_type'] != '340b-contract-pharmacy':
                continue
            filed = r['fields']['pharmacy_name_as_reported'] or ''
            chain = re.sub(r'\s+', ' ', filed.split(',')[0].split(' DBA')[0].strip().upper().rstrip('.'))
            chain = re.sub(r'[^A-Z0-9 ]', '', chain).strip() or chain
            c = contracts[chain]
            c['names'][filed] += 1
            c['status'][r['fields']['contract_status']] += 1
    recs, used = [], Counter()
    for chain in sorted(contracts):
        c = contracts[chain]
        up = chain.upper()
        key = next((k for pat, k in RULES if re.search(pat, up)), None)
        n = sum(c['status'].values())
        fields = {'company_name_as_filed': chain, 'filed_names': sorted(c['names'])[:12], 'filed_name_count': len(c['names']),
                  'contracts': n, 'contracts_active': c['status']['active'], 'contracts_ended': c['status']['ended'], 'contracts_future': c['status']['future']}
        if key:
            owner, url, label = SOURCES[key]
            weak = any(w in up for w in WEAK)
            fields.update({'parent_company': owner, 'parent_evidence': [{'document': label, 'url': url}],
                           'parent_review': 'name matches a subsidiary or brand of the parent; the parent list does not name this subsidiary' if weak else "company name matches a brand or subsidiary in the parent's own SEC Exhibit 21; the exact legal entity of each store was not verified",
                           'ownership_history': HISTORY.get(key)})
            if weak:
                fields['parent_evidence'] = []
                fields['parent_company'] = None
                fields['parent_candidate'] = owner
                fields['parent_review'] = "not named in the candidate parent's Exhibit 21; left unassigned"
            used[key] += n
        else:
            fields.update({'parent_company': None, 'parent_review': 'no parent found: not in the eight Exhibit 21 lists checked; treated as independent or unknown, not guessed'})
        fields = {k: v for k, v in fields.items() if v is not None}
        recs.append({'county_fips': None, 'id': f'drug-pricing-340b:pharmacy-parent:{slug(chain)}', 'source_id': SOURCE, 'subject_id': f'pharmacy-company:{slug(chain)}',
                     'subject_type': 'pharmacy-company-name', 'record_type': '340b-pharmacy-parent', 'period_start': None, 'period_end': None, 'status': 'reported',
                     'source_record_id': slug(chain), 'source_url': 'https://340bopais.hrsa.gov/Reports',
                     'source_locator': f'Pharmacy company name {chain} on 340B contracts, OPAIS daily export of 2026-12-23, checked against SEC Exhibit 21 lists', 'fields': fields})
    ids = Counter(r['id'] for r in recs)
    dup = [i for i, v in ids.items() if v > 1]
    if dup:
        raise ValueError(f'slug collision {dup}')
    with open(HERE / f'records-{SOURCE}.jsonl', 'w', encoding='utf-8') as out:
        for r in recs:
            out.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    big = [r for r in recs if r['fields']['contracts'] >= 10]
    print(len(recs), 'names;', sum(r['fields']['contracts'] for r in recs), 'contracts;', len(big), 'names with 10+ contracts;',
          sum(1 for r in big if 'parent_company' in r['fields']), 'of them with a parent;', dict(used))


if __name__ == '__main__':
    main()
