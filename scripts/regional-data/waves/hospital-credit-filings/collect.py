"""Extract Schedule K facts from the verified Commons hospital return ledger.

python3 collect.py /workspace/path/to/xml-cache --out records.jsonl
The existing IRS history collector's xml/ cache is supported. Raw XML stays private.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent
FILINGS = ROOT.parents[1] / 'irs-990' / 'filings.json'
# records.jsonl holds the returns of the first review; later returns are read by bond_register.py into their own partition.
FIRST_REVIEW = ROOT.parents[1] / 'irs-990' / 'reviewed-amounts-digest.json'
SOURCE = 'irs-hospital-tax-exempt-bonds'
TRACK = 'hospital-credit-filings'
NS = '{http://www.irs.gov/efile}'


def load_xml(filing, cache):
    oid = filing['object_id']
    path = cache / (oid + '.xml')
    if path.exists():
        data = path.read_bytes()
    else:
        member = filing['member']
        mirrors = [
            'https://gt990datalake-rawdata.s3.amazonaws.com/EfileData/XmlFiles/' + member,
            'https://nccs-efile.s3.us-east-1.amazonaws.com/xml2/v2_3_patch/' + member,
        ]
        urls = ([filing['archive']] if filing['archive'].endswith('.xml') else []) + mirrors
        for url in dict.fromkeys(urls):
            try:
                with urlopen(url, timeout=45) as response:
                    data = response.read(25_000_001)
            except (HTTPError, URLError, TimeoutError):
                continue
            if len(data) <= 25_000_000 and hashlib.sha256(data).hexdigest() == filing['sha256']:
                with NamedTemporaryFile(dir=cache, delete=False) as handle:
                    handle.write(data)
                Path(handle.name).replace(path)
                break
        else:
            raise ValueError(f'Unable to retrieve the verified XML for {oid}')
    if hashlib.sha256(data).hexdigest() != filing['sha256']:
        raise ValueError(f'SHA-256 mismatch for {oid}')
    return ET.fromstring(data)


def value(group, *names):
    for name in names:
        raw = group.findtext(NS + name)
        if raw is not None and raw.strip():
            return raw.strip()
    return None


def integer(group, *names):
    raw = value(group, *names)
    return int(raw) if raw is not None else None


def yes_no(group, *names):
    raw = value(group, *names)
    if raw in ('true', '1', 'X'):
        return True
    if raw in ('false', '0'):
        return False
    if raw is not None:
        raise ValueError(f'Unexpected IRS indicator {raw}')
    return None


def business(node):
    return ' '.join(t.strip() for t in node.itertext() if t.strip()) if node is not None else None


PROCEEDS = {
    'total_proceeds_usd': ('TotalProceedsAmt', 'TotalProceeds'),
    'retired_usd': ('RetiredAmt', 'AmountRetired'),
    'defeased_usd': ('BondDefeasedAmt', 'AmountBondDefeased', 'AmountDefeased'),
    'unspent_usd': ('UnspentAmt', 'AmountUnspent'),
    'capital_expenditures_usd': ('CapitalExpendituresAmt', 'CapitalExpenditures'),
    'issuance_costs_usd': ('IssuanceCostsFromProceedsAmt', 'IssuanceCostsFromProceeds'),
    'working_capital_expenditures_usd': ('WorkingCapitalExpendituresAmt', 'WorkingCapitalExpenditures'),
    'capitalized_interest_usd': ('CapitalizedInterestAmt', 'CapitalizedInterest'),
    'in_reserve_fund_usd': ('InReserveFundAmt', 'AmountInReserveFund'),
    'in_refunding_escrow_usd': ('RefundingEscrowAmt', 'RefundingEscrow'),
}


def bond_rows(filing, root):
    oid = filing['object_id']
    for schedule_no, schedule in enumerate(root.iter(NS + 'IRS990ScheduleK'), 1):
        issues = [x for x in schedule if x.tag in (NS + 'TaxExemptBondsIssuesGrp', NS + 'Form990ScheduleKPartI')]
        proceeds = [x for x in schedule if x.tag in (NS + 'TaxExemptBondsProceedsGrp', NS + 'Form990ScheduleKPartII')]
        by_ref = {value(x, 'BondReferenceCd'): x for x in proceeds if value(x, 'BondReferenceCd')}
        if len(by_ref) != sum(bool(value(x, 'BondReferenceCd')) for x in proceeds):
            raise ValueError(f'Duplicate proceeds reference in {oid} Schedule K {schedule_no}')
        for position, issue in enumerate(issues, 1):
            ref = value(issue, 'BondReferenceCd')
            details = by_ref.get(ref)
            # Older returns have multiple unlabelled proceeds columns. Their
            # source position alone does not identify a particular Part I issue.
            if ref is None and len(issues) == len(proceeds) == 1:
                details = proceeds[0]
            record_id = f'{oid}:k{schedule_no}:i{position}'
            node = issue.tag.removeprefix(NS)
            fields = {
                'name_as_reported': filing['name'], 'filer_ein': filing['ein'], 'irs_object_id': oid,
                'return_sha256': filing['sha256'], 'amended_return_marked': filing['amended_return_marked'],
                'reporting_scope': 'specific_issue_disclosed_on_filing_organization_return',
                'issuer_name_as_filed': business(issue.find(NS + 'IssuerName')),
                'bond_issuer_ein': value(issue, 'BondIssuerEIN', 'IssuerEIN'),
                'issue_date': value(issue, 'BondIssuedDt', 'DateIssued'),
                'issue_price_usd': integer(issue, 'IssuePriceAmt', 'IssuePrice'),
                'issue_reference_as_filed': ref, 'defeased_as_filed': yes_no(issue, 'DefeasedInd', 'Defeased'),
                'pooled_financing_as_filed': yes_no(issue, 'PoolFinancingInd', 'PoolFinancing'),
                'on_behalf_of_issuer_as_filed': yes_no(issue, 'OnBehalfOfIssuerInd', 'OnBehalfOfIssuer'),
                'part_ii_proceeds': ({k: integer(details, *names) for k, names in PROCEEDS.items()}
                                     if details is not None else None),
                'part_ii_locator': (f'{details.tag.removeprefix(NS)}[{proceeds.index(details) + 1}]'
                                    if details is not None else None),
            }
            yield {
                'id': f'{TRACK}:{record_id}', 'source_id': SOURCE,
                'subject_id': 'irs-return:' + oid, 'subject_type': 'organization-return',
                'record_type': 'tax-exempt-bond-filing', 'period_start': filing['period_start'],
                'period_end': filing['period_end'], 'county_fips': None, 'status': 'reported',
                'source_record_id': record_id, 'source_url': filing['archive'],
                'source_locator': f"{filing['member']} / IRS990ScheduleK[{schedule_no}] / {node}[{position}]",
                'fields': fields,
            }


def verified_filing(filing, cache):
    return list(bond_rows(filing, load_xml(filing, cache)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    first = set(json.loads(FIRST_REVIEW.read_text()))
    ledger = [f for f in json.loads(FILINGS.read_text()) if f['source_format'] == 'xml' and f['return_id'] in first]
    rows = []
    with ThreadPoolExecutor(max_workers=4) as workers:
        for batch in workers.map(lambda f: verified_filing(f, args.cache), ledger):
            rows.extend(batch)
    if not rows or len({r['id'] for r in rows}) != len(rows):
        raise ValueError('Missing or duplicate bond records')
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=args.out.parent, delete=False) as out:
        for r in sorted(rows, key=lambda row: row['id']):
            out.write(json.dumps(r, ensure_ascii=False, allow_nan=False) + '\n')
    Path(out.name).replace(args.out)
    print(f'{len(rows)} issue observations from {len({r["subject_id"] for r in rows})} returns.')


if __name__ == '__main__':
    main()
