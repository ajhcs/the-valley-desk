"""Join exact payer file evidence to the admitted hospital roster without reading amounts."""

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


ROSTER_DIR = Path(__file__).resolve().parent.parent / 'hospital-coverage' / 'roster'
IDENTIFIER = {'ein': re.compile(r'[0-9]{9}'), 'npi': re.compile(r'[0-9]{10}')}
INSTITUTIONAL = {'confirmed', 'not_observed', 'unverified'}
RATE_POINTER = re.compile(r'/in_network/[0-9]+/negotiated_rates/[0-9]+(?:/negotiated_prices/[0-9]+)?')
HORIZON_SCOPE = {'OMT1': 'omnia_tier_1', 'OMT2': 'omnia_tier_2'}


def partition(total, emitted, set_aside=None):
    reasons = {reason: n for reason, n in sorted((set_aside or {}).items()) if n}
    if min(total, emitted, *reasons.values()) < 0 or total != emitted + sum(reasons.values()):
        raise ValueError('Membership accounting failed to close')
    return {'input': total, 'emitted': emitted, 'set_aside': reasons}


@dataclass(frozen=True)
class Roster:
    sites: dict
    ein_sites: dict
    pair_sites: dict
    identities: dict
    accounting: dict

    def targets(self):
        return {'eins': sorted(self.ein_sites), 'pairs': [list(pair) for pair in sorted(self.pair_sites)]}


def build_roster(site_rows, identity_rows):
    sites = {row['site_id']: row for row in site_rows}
    if len(sites) != len(site_rows):
        raise ValueError('Duplicate roster site key')
    admitted = set()
    aside = Counter()
    identities = {site: {'ein': set(), 'npi': set()} for site in sites}
    for row in identity_rows:
        site, namespace, identifier = (row[key] for key in ('site_id', 'namespace', 'identifier'))
        if site not in sites:
            raise ValueError('Identity references an unknown roster site')
        if namespace not in IDENTIFIER:
            aside['unused_identifier_namespace'] += 1
            continue
        if not isinstance(identifier, str) or not IDENTIFIER[namespace].fullmatch(identifier):
            raise ValueError(f'Invalid admitted {namespace} for {site}')
        key = (site, namespace, identifier)
        if key in admitted:
            aside['duplicate_identity_link'] += 1
            continue
        admitted.add(key)
        identities[site][namespace].add(identifier)
    ein_sites, pair_sites = defaultdict(list), defaultdict(list)
    for site, keys in sorted(identities.items()):
        for ein in keys['ein']:
            ein_sites[ein].append(site)
            for npi in keys['npi']:
                pair_sites[ein, npi].append(site)
    return Roster(sites, dict(ein_sites), dict(pair_sites), identities,
                  partition(len(identity_rows), len(admitted), aside))


def load_roster(sites_path, identities_path):
    return build_roster(read_jsonl(sites_path), read_jsonl(identities_path))


def read_jsonl(path):
    with path.open(encoding='utf-8') as stream:
        return [json.loads(line) for line in stream]


def membership_cohort(index_join_dir):
    """Build the union of current Horizon and all listed Highmark-local files."""
    files = {}
    for file in read_jsonl(index_join_dir / 'horizon-files.jsonl'):
        if not file['current']:
            continue
        url = file['unsigned_url']
        if url in files:
            raise ValueError('Duplicate current Horizon file')
        group = HORIZON_SCOPE.get(file['file_code'], f"horizon:{file['file_set_key'] or 'unknown_code'}")
        files[url] = {'file_url': url, 'report_group': group, 'source_payer': 'horizon',
                      'file_code': file['file_code'], 'embedded_labels': file.get('embedded_labels', {})}
    for plan in read_jsonl(index_join_dir / 'network-joins.jsonl'):
        if plan['payer'] != 'highmark':
            continue
        for file in plan['files']:
            url, code = file['unsigned_url'], file['file_code']
            if not url or not code:
                continue  # The upstream index ledger records unparsed local URLs and codes.
            row = {'file_url': url, 'report_group': f'highmark:{code}', 'source_payer': 'highmark',
                   'file_code': code, 'embedded_labels': file.get('embedded_labels', {})}
            if url in files and files[url] != row:
                raise ValueError('Conflicting membership descriptors for one exact file')
            files[url] = row
    return [files[url] for url in sorted(files)]


def read_file_memberships(roster, source, receipt):
    if receipt is None:
        return set(), {}, [], 'not_acquired'
    provider_complete = receipt['provider_references_complete']
    unresolved = receipt['unresolved_external_provider_references']
    fully_read = receipt['read_complete']
    if type(provider_complete) is not bool or type(fully_read) is not bool or type(unresolved) is not int or unresolved < 0:
        raise ValueError('Invalid membership coverage receipt')
    ein_hits = set(receipt['ein_hits'])
    if len(ein_hits) != len(receipt['ein_hits']) or not ein_hits <= roster.ein_sites.keys():
        raise ValueError('Duplicate or non-roster EIN in membership receipt')
    members = defaultdict(set)
    records = []
    group_occurrences = set()
    for match in receipt['matched_groups']:
        pair = (match['ein'], match['npi'])
        pointer = match['provider_pointer']
        group_id = match['group_id']
        key = (*pair, pointer)
        if pair not in roster.pair_sites or match['ein'] not in ein_hits or key in group_occurrences:
            raise ValueError('Duplicate or unadmitted payer provider-group pair')
        if not re.fullmatch(r'/provider_references/[0-9]+/provider_groups/[0-9]+', pointer):
            raise ValueError('Missing exact provider group pointer')
        status = match['institutional_status']
        evidence = match.get('institutional_pointer')
        if (status not in INSTITUTIONAL or (status == 'confirmed') != bool(evidence)
                or evidence and (not isinstance(evidence, str) or not RATE_POINTER.fullmatch(evidence))):
            raise ValueError('Invalid institutional evidence receipt')
        if status == 'not_observed' and (not fully_read or not provider_complete or unresolved
                                         or receipt.get('institutional_section_complete') is not True):
            raise ValueError('Institutional absence requires complete bounded coverage')
        group_occurrences.add(key)
        site_ids = roster.pair_sites[pair]
        records.append({'file_url': source, 'ein': pair[0], 'npi': pair[1], 'group_id': group_id,
                        'provider_pointer': pointer, 'institutional_status': status,
                        'institutional_pointer': evidence, 'site_ids': site_ids,
                        'ambiguous_site_attribution': len(site_ids) > 1})
        for site in site_ids:
            members[site].add(status)
    scope = 'complete_provider_groups' if provider_complete and not unresolved else 'incomplete_provider_groups'
    return ein_hits, members, sorted(records, key=lambda row: (row['provider_pointer'], row['ein'], row['npi'])), scope


def membership_status(observed, has_identifier, complete, missing_reason):
    if observed:
        return 'present'
    if not has_identifier:
        return missing_reason
    return 'absent' if complete else 'unverified'


def institutional_status(statuses):
    if not statuses:
        return 'unverified'
    if 'confirmed' in statuses:
        return 'confirmed'
    return 'unverified' if 'unverified' in statuses else 'not_observed'


def aggregate_status(statuses, missing_reason):
    if 'present' in statuses:
        return 'present'
    if statuses == {'absent'}:
        return 'absent'
    if statuses == {missing_reason}:
        return missing_reason
    return 'unverified'


def tier_outcome(one, two):
    if one == two == 'present':
        return 'both'
    if (one, two) == ('present', 'absent'):
        return 'tier_1_only'
    if (one, two) == ('absent', 'present'):
        return 'tier_2_only'
    if one == two == 'absent':
        return 'neither'
    if one == two and one.startswith('no_admitted_'):
        return one
    return 'unverified'


def join_membership(roster, files, receipts):
    by_url = {row['file_url']: row for row in files}
    by_receipt = {row.get('source_url', row.get('acquisition_url')): row for row in receipts}
    if len(by_url) != len(files) or len(by_receipt) != len(receipts):
        raise ValueError('Duplicate exact URL in membership inputs')
    accepted = {}
    receipt_aside = Counter()
    for url, receipt in by_receipt.items():
        status = receipt.get('acquisition_status', 'accepted')
        if not url or status not in {'accepted', 'set_aside'}:
            raise ValueError('Unexpected membership acquisition receipt status')
        if url not in by_url:
            receipt_aside['outside_exact_file_cohort'] += 1
        elif status == 'set_aside':
            receipt_aside['acquisition_set_aside'] += 1
        else:
            if receipt.get('acquisition_url') != url:
                raise ValueError('Accepted receipt does not identify the exact acquired file')
            accepted[url] = receipt
    current = {site: row for site, row in sorted(roster.sites.items()) if row['in_hospital_denominator']}
    matches, site_rows, file_rows = [], [], []
    cohorts = defaultdict(lambda: defaultdict(lambda: {'ein_only': set(), 'strict': set()}))
    file_aside = Counter()
    for url, file in sorted(by_url.items()):
        parts = urlsplit(url)
        if parts.scheme != 'https' or not parts.hostname or parts.username or parts.fragment:
            raise ValueError('Invalid exact membership source URL')
        ein_hits, members, evidence, scope = read_file_memberships(roster, url, accepted.get(url))
        matches.extend(evidence)
        if url in by_receipt and url not in accepted:
            scope = 'acquisition_set_aside'
        complete = scope == 'complete_provider_groups'
        if not complete:
            file_aside[scope] += 1
        group = file['report_group']
        file_rows.append({**file, 'provider_coverage': scope, 'matched_group_pairs': len(evidence),
                          'shared_group_pairs': sum(row['ambiguous_site_attribution'] for row in evidence)})
        for site_id, site in current.items():
            identities = roster.identities[site_id]
            eins, npis = identities['ein'], identities['npi']
            ein_only = membership_status(bool(eins & ein_hits), bool(eins), complete, 'no_admitted_ein')
            strict = membership_status(site_id in members, bool(eins and npis), complete, 'no_admitted_pair')
            site_rows.append({'site_id': site_id, 'state': site['state'], 'file_url': url,
                              'ein_only_status': ein_only, 'strict_status': strict,
                              'institutional_status': institutional_status(members.get(site_id))})
            cohorts[group][site_id]['ein_only'].add(ein_only)
            cohorts[group][site_id]['strict'].add(strict)
    group_membership = {}
    summaries = []
    for group, sites in sorted(cohorts.items()):
        rows = {site: {kind: aggregate_status(states, f'no_admitted_{"ein" if kind == "ein_only" else "pair"}')
                       for kind, states in kinds.items()} for site, kinds in sites.items()}
        group_membership[group] = rows
        for state in sorted({row['state'] for row in current.values()}):
            cohort = [row for site, row in rows.items() if current[site]['state'] == state]
            status_counts = {kind: dict(sorted(Counter(row[kind] for row in cohort).items()))
                             for kind in ('ein_only', 'strict')}
            if any(sum(counts.values()) != len(cohort) for counts in status_counts.values()):
                raise ValueError('Membership site counts do not close')
            summaries.append({'report_group': group, 'state': state, 'input': len(cohort), **status_counts})
    tiers = []
    if {'omnia_tier_1', 'omnia_tier_2'} <= group_membership.keys():
        for site, row in current.items():
            first = group_membership['omnia_tier_1'][site]
            second = group_membership['omnia_tier_2'][site]
            tiers.append({'site_id': site, 'site_name': row['name'], 'state': row['state'],
                          **{kind: tier_outcome(first[kind], second[kind]) for kind in first},
                          'tier_1': first, 'tier_2': second})
    matched_group_rows = sum(len(row['matched_groups']) for row in accepted.values())
    return {
        'files': file_rows, 'site_file_membership': site_rows, 'matched_memberships': matches,
        'scope_summaries': summaries, 'omnia_tiers': tiers,
        'accounting': {
            'roster_sites': partition(len(roster.sites), len(current), {
                'outside_inpatient_denominator': len(roster.sites) - len(current),
            }),
            'roster_identity_rows': roster.accounting,
            'files': partition(len(files), len(files) - sum(file_aside.values()), file_aside),
            'receipts': partition(len(receipts), len(accepted), receipt_aside),
            'site_file_membership': partition(len(current) * len(files), len(site_rows)),
            'matched_provider_group_pairs': partition(matched_group_rows, len(matches)),
        },
    }


def compare_frozen(report, expectations):
    """Report strict changes only when both tiers are resolved in the same file cohort."""
    tier_rows = {row['site_id']: row for row in report['omnia_tiers']}
    expected = {}
    resolved_tiers = {'both', 'neither', 'tier_1_only', 'tier_2_only'}
    for tier, sites in expectations['omnia_tiers'].items():
        if tier not in resolved_tiers:
            raise ValueError('Invalid frozen tier expectation')
        for site in sites:
            if site in expected or site not in tier_rows:
                raise ValueError('Duplicate or missing frozen OMNIA site')
            expected[site] = tier
    rows, counts = [], Counter()
    for site, tier in sorted(expected.items()):
        observation = tier_rows[site]
        ein_only, strict = observation['ein_only'], observation['strict']
        if ein_only in resolved_tiers and strict in resolved_tiers:
            status = 'same' if ein_only == strict else 'changed'
        else:
            status = 'unverified_or_no_pair'
        counts[status] += 1
        rows.append({**observation, 'expected_ein_only': tier,
                     'same_file_strict_comparison': status,
                     'ein_only_matches_expectation': ein_only == tier if ein_only in resolved_tiers else None})
    pa = []
    summaries = {row['report_group']: row for row in report['scope_summaries'] if row['state'] == 'PA'}
    for group, numerator in sorted(expectations.get('pa_ein_only', {}).items()):
        row = summaries[group]
        verified = not row['ein_only'].get('unverified')
        pa.append({**row, 'expected_ein_only_present': numerator,
                   'ein_only_matches_expectation': row['ein_only'].get('present', 0) == numerator if verified else None})
    return {
        'named_omnia_sites': rows, 'pennsylvania': pa,
        'same_file_strict_changes': counts['changed'],
        'ein_only_claim_disagreements': sum(row['ein_only_matches_expectation'] is False for row in rows),
        'accounting': partition(len(expected), counts['same'] + counts['changed'], {
            'unverified_or_no_pair': counts['unverified_or_no_pair'],
        }),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--roster-dir', type=Path, default=ROSTER_DIR)
    parser.add_argument('--emit-roster-targets', action='store_true')
    cohort = parser.add_mutually_exclusive_group()
    cohort.add_argument('--files', type=Path, help='Exact file cohort, including unread files')
    cohort.add_argument('--index-join-dir', type=Path, help='Use current files from the index join outputs')
    parser.add_argument('--receipts', type=Path, nargs='*', default=[])
    parser.add_argument('--receipts-jsonl', type=Path, nargs='*', default=[])
    parser.add_argument('--frozen-expectations', type=Path, help='Named OMNIA tiers and PA baseline counts')
    args = parser.parse_args()
    roster = load_roster(args.roster_dir / 'sites.jsonl', args.roster_dir / 'identities.jsonl')
    if args.emit_roster_targets:
        result = roster.targets()
    else:
        if args.files is None and args.index_join_dir is None:
            parser.error('--files or --index-join-dir is required when joining membership')
        files = membership_cohort(args.index_join_dir) if args.index_join_dir else json.loads(args.files.read_bytes())
        receipts = [json.loads(path.read_bytes()) for path in args.receipts]
        for path in args.receipts_jsonl:
            receipts.extend(read_jsonl(path))
        result = join_membership(roster, files, receipts)
        if args.frozen_expectations:
            expectations = json.loads(args.frozen_expectations.read_bytes())
            result['frozen_comparison'] = compare_frozen(result, expectations)
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))


if __name__ == '__main__':
    main()
