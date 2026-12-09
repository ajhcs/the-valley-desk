import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from payer_network_membership import build_roster, compare_frozen, join_membership, membership_cohort


EIN = '012345678'
NPI = '1234567890'
OTHER_NPI = '1234567891'
ONE = 'https://payer.example/tier-one.json.gz'
TWO = 'https://payer.example/tier-two.json.gz'


def site(site_id, current=True):
    return {'site_id': site_id, 'name': site_id, 'state': 'PA', 'in_hospital_denominator': current}


def identity(site_id, namespace, identifier):
    return {'site_id': site_id, 'namespace': namespace, 'identifier': identifier}


def group(npi=NPI, institutional='unverified'):
    result = {
        'ein': EIN, 'npi': npi, 'group_id': 1,
        'provider_pointer': '/provider_references/0/provider_groups/0',
        'institutional_status': institutional,
    }
    if institutional == 'confirmed':
        result['institutional_pointer'] = '/in_network/0/negotiated_rates/1'
    return result


def receipt(url, matched, *, complete=True, full=False):
    return {
        'acquisition_url': url, 'provider_references_complete': complete,
        'read_complete': full, 'institutional_section_complete': full, 'unresolved_external_provider_references': 0,
        'ein_hits': [EIN], 'matched_groups': matched,
    }


def file(url, report_group):
    return {'file_url': url, 'report_group': report_group}


class MembershipTests(unittest.TestCase):
    def setUp(self):
        self.roster = build_roster(
            [site('a'), site('b'), site('c'), site('d'), site('retired', False)],
            [identity(s, 'ein', EIN) for s in ('a', 'b', 'c', 'retired')]
            + [identity(s, 'npi', NPI) for s in ('a', 'c', 'retired')]
            + [identity('b', 'npi', OTHER_NPI), identity('d', 'npi', OTHER_NPI)],
        )

    def join(self, receipts):
        return join_membership(self.roster, [file(TWO, 'omnia_tier_2'), file(ONE, 'omnia_tier_1')], receipts)

    def test_same_group_pair_only_with_shared_site_evidence_and_unknown_tier(self):
        report = self.join([receipt(ONE, [group()])])
        rows = {(row['file_url'], row['site_id']): row for row in report['site_file_membership']}
        self.assertEqual(rows[ONE, 'a']['strict_status'], 'present')
        self.assertEqual(rows[ONE, 'a']['institutional_status'], 'unverified')
        self.assertEqual(rows[ONE, 'b']['ein_only_status'], 'present')
        self.assertEqual(rows[ONE, 'b']['strict_status'], 'absent')
        self.assertEqual(rows[TWO, 'a']['strict_status'], 'unverified')
        self.assertEqual(rows[ONE, 'd']['strict_status'], 'no_admitted_pair')
        self.assertEqual(report['matched_memberships'][0]['site_ids'], ['a', 'c', 'retired'])
        self.assertEqual(report['accounting']['site_file_membership']['input'], 8)
        self.assertEqual(report['accounting']['roster_sites']['set_aside'], {'outside_inpatient_denominator': 1})
        values = {row['site_id']: row for row in report['omnia_tiers']}
        self.assertEqual(values['a']['strict'], 'unverified')

    def test_same_scope_tier_loss_includes_ein_only_and_strict(self):
        report = self.join([receipt(ONE, [group(institutional='confirmed')]), receipt(TWO, [group(OTHER_NPI)])])
        sites = {row['site_id']: row for row in report['omnia_tiers']}
        self.assertEqual((sites['a']['ein_only'], sites['a']['strict']), ('both', 'tier_1_only'))
        self.assertEqual((sites['b']['ein_only'], sites['b']['strict']), ('both', 'tier_2_only'))
        rows = {(row['file_url'], row['site_id']): row for row in report['site_file_membership']}
        self.assertEqual(rows[ONE, 'c']['institutional_status'], 'confirmed')
        self.assertEqual(report['accounting']['files']['emitted'], 2)

    def test_earns_positive_in_partial_provider_section_but_other_site_is_unknown(self):
        report = self.join([receipt(ONE, [group()], complete=False)])
        rows = {(row['file_url'], row['site_id']): row for row in report['site_file_membership']}
        self.assertEqual(rows[ONE, 'a']['strict_status'], 'present')
        self.assertEqual(rows[ONE, 'b']['strict_status'], 'unverified')

    def test_reject_duplicate_and_wrongly_admitted_pair(self):
        for groups in ([group(), group()], [group('7777777777')]):
            with self.subTest(groups=groups), self.assertRaises(ValueError):
                self.join([receipt(ONE, groups)])

    def test_reject_negative_institutional_verdict_for_partial_source(self):
        with self.assertRaises(ValueError):
            self.join([receipt(ONE, [group(institutional='not_observed')])])
        report = self.join([receipt(ONE, [group(institutional='not_observed')], full=True)])
        rows = {(row['file_url'], row['site_id']): row for row in report['site_file_membership']}
        self.assertEqual(rows[ONE, 'a']['institutional_status'], 'not_observed')

    def test_institutional_receipt_needs_section_or_exact_witness(self):
        incomplete = {**receipt(ONE, [group(institutional='not_observed')], full=True),
                      'institutional_section_complete': False}
        bad_pointer = receipt(ONE, [{**group(institutional='confirmed'), 'institutional_pointer': '/outside'}])
        for scan in (incomplete, bad_pointer):
            with self.subTest(scan=scan), self.assertRaises(ValueError):
                self.join([scan])

    def test_missing_final_url_only_for_rejected_acquisition(self):
        unresolved = {'source_url': ONE, 'acquisition_status': 'set_aside'}
        report = self.join([unresolved])
        self.assertEqual(report['accounting']['receipts']['set_aside'], {'acquisition_set_aside': 1})
        redirected = {**receipt(TWO, []), 'source_url': ONE, 'acquisition_status': 'accepted'}
        with self.assertRaises(ValueError):
            self.join([redirected])

    def test_rejected_receipt_does_not_count_as_evidence(self):
        rejected = {**receipt(ONE, [group()]), 'acquisition_status': 'set_aside'}
        outside = {**receipt('https://payer.example/other.json.gz', []), 'acquisition_status': 'accepted'}
        report = self.join([rejected, outside])
        rows = {(row['file_url'], row['site_id']): row for row in report['site_file_membership']}
        self.assertEqual(rows[ONE, 'a']['strict_status'], 'unverified')
        self.assertEqual(report['accounting']['receipts']['emitted'], 0)
        self.assertEqual(report['accounting']['receipts']['set_aside'], {
            'acquisition_set_aside': 1, 'outside_exact_file_cohort': 1,
        })

    def test_unresolved_external_provider_groups_keep_absence_unknown(self):
        scan = {**receipt(ONE, [group()]), 'unresolved_external_provider_references': 1}
        report = self.join([scan])
        rows = {(row['file_url'], row['site_id']): row for row in report['site_file_membership']}
        self.assertEqual(rows[ONE, 'a']['strict_status'], 'present')
        self.assertEqual(rows[ONE, 'b']['strict_status'], 'unverified')

    def test_current_inventory_deduplicates_highmark_and_separates_combined_tiers(self):
        highmark = 'https://payer.example/highmark.json.gz'
        files = [{'unsigned_url': highmark, 'file_code': '000000001', 'label_status': 'unread'}]
        plan_rows = [{'payer': 'highmark', 'files': files}, {'payer': 'highmark', 'files': files}]
        horizon = [
            {'unsigned_url': ONE, 'current': True, 'file_code': 'OMT1-2', 'file_set_key': 'OMT1+OMT2'},
            {'unsigned_url': TWO, 'current': False, 'file_code': 'OMT2', 'file_set_key': 'OMT2'},
        ]
        with TemporaryDirectory() as directory:
            path = Path(directory)
            for name, records in [('network-joins', plan_rows), ('horizon-files', horizon)]:
                (path / f'{name}.jsonl').write_text(''.join(json.dumps(row) + '\n' for row in records))
            rows = membership_cohort(path)
        self.assertEqual({row['file_url']: row['report_group'] for row in rows}, {
            ONE: 'horizon:OMT1+OMT2', highmark: 'highmark:000000001',
        })

    def test_frozen_comparison_reports_strict_change_separately_from_baseline_and_unknown(self):
        expected = {'omnia_tiers': {'both': ['a', 'b', 'c'], 'tier_1_only': ['d']},
                    'pa_ein_only': {'omnia_tier_1': 3}}
        full = self.join([receipt(ONE, [group()]), receipt(TWO, [group(OTHER_NPI)])])
        comparison = compare_frozen(full, expected)
        counts = comparison['accounting']
        self.assertEqual(counts, {'input': 4, 'emitted': 3, 'set_aside': {'unverified_or_no_pair': 1}})
        self.assertEqual(comparison['same_file_strict_changes'], 3)
        self.assertEqual(comparison['ein_only_claim_disagreements'], 0)
        partial = compare_frozen(self.join([receipt(ONE, [group()])]), expected)
        self.assertEqual(partial['same_file_strict_changes'], 0)
        self.assertEqual(partial['accounting']['set_aside'], {'unverified_or_no_pair': 4})

    def test_order_permutations_are_identical(self):
        left = receipt(ONE, [group()])
        right = receipt(TWO, [group(OTHER_NPI)])
        self.assertEqual(self.join([left, right]), self.join([right, left]))
