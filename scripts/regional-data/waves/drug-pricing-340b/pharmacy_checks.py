"""Store status for the active 340B contracts that name Rite Aid, Eckerd or Thrift Drug (D216).

usage: python3 -B pharmacy_checks.py NPPES_JSON    (raw/nppes-riteaid.json: NPPES registry API answers per address, retrieved 2026-12-23)
A contract stays 'active' in OPAIS until the covered entity ends it. Two press reports saved in WORK/raw (2025-10-06 and 2025-10-07) say Rite Aid closed its last 89 stores that week, so every contract that names it is with a chain that no longer dispenses. NPPES still lists active NPIs
at most of these addresses; NPPES records enumeration, not store closure, so it is shown but not used as proof of an open store.
Other chains are not checked: no public file lists individual store closures.
"""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = 'hrsa-340b-pharmacy-status'
NEWS = [{'publisher': 'Bisnow', 'published': '2025-10-06', 'quote': 'Last week, the Philadelphia-based pharmacy chain closed the last of its 89 remaining stores.', 'url': 'https://www.bisnow.com/national/news/retail/pharmacy-chain-rite-aid-closes-89-remaining-stores-131245'},
        {'publisher': 'Total Retail', 'published': '2025-10-07', 'quote': 'Rite Aid shuttered its remaining 89 stores this week', 'url': 'https://www.mytotalretail.com/article/rite-aid-closes-all-remaining-stores-goes-out-of-business/'}]
CHAIN = re.compile(r'RITE AID|ECKERD|THRIFT')


def main(nppes_path):
    nppes = json.loads(Path(nppes_path).read_text())['rows']
    recs = []
    for path in sorted(HERE.glob('records-hrsa-340b-*.jsonl')):
        if 'export-history' in path.name or 'prior-participation' in path.name:
            continue
        for line in path.open(encoding='utf-8'):
            r = json.loads(line)
            f = r['fields']
            if r['record_type'] != '340b-contract-pharmacy' or f['contract_status'] != 'active':
                continue
            name = f"{f['pharmacy_name_as_reported'] or ''} {f['pharmacy_address_other_line_as_reported'] or ''}".upper()
            if not CHAIN.search(name):
                continue
            key = f"{f['pharmacy_street_as_reported']}|{f['pharmacy_zip']}"
            recs.append({
                'county_fips': r['county_fips'], 'id': f'drug-pricing-340b:pharmacy-status:{f["contract_id"]}', 'source_id': SOURCE,
                'subject_id': r['subject_id'], 'subject_type': r['subject_type'], 'record_type': '340b-contract-pharmacy-status',
                'period_start': f['begin_date'], 'period_end': None, 'status': 'reported', 'source_record_id': f['contract_id'],
                'source_url': NEWS[0]['url'], 'source_locator': f'Press reports of 2025-10-06 and 2025-10-07 on Rite Aid closing its last stores; NPPES registry API, retrieved 2026-12-23; contract {f["contract_id"]}',
                'fields': {'contract_id': f['contract_id'], 'id_340b': f['id_340b'], 'pharmacy_name_as_reported': f['pharmacy_name_as_reported'],
                           'pharmacy_address_other_line_as_reported': f['pharmacy_address_other_line_as_reported'],
                           'pharmacy_street_as_reported': f['pharmacy_street_as_reported'], 'pharmacy_city_as_reported': f['pharmacy_city_as_reported'],
                           'pharmacy_state': f['pharmacy_state'], 'pharmacy_zip': f['pharmacy_zip'], 'begin_date': f['begin_date'],
                           'register_status': 'active in the register',
                           'store_status': 'closed: press reports of 2025-10-06 and 2025-10-07 say the chain closed its last stores',
                           'store_status_checked': '2026-12-23',
                           'store_status_basis': NEWS, 'nppes_active_npis_at_address': nppes.get(key, []),
                           'nppes_note': 'NPPES lists enumerated providers, not open stores; an active NPI does not show that the store is open.'}})
    with open(HERE / f'records-{SOURCE}.jsonl', 'w', encoding='utf-8') as out:
        for r in sorted(recs, key=lambda r: r['id']):
            out.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    print(len(recs), 'contracts')


if __name__ == '__main__':
    main(sys.argv[1])
