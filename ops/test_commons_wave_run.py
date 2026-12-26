"""Source probe controls for the running Commons refresh."""

import unittest
from urllib.parse import urlencode
import tempfile
from pathlib import Path
from unittest.mock import Mock

from commons_wave_refresh import load_policies
from commons_wave_run import nih_public_download_redirect, probe_source, check, review_calendar


class PublisherProbes(unittest.TestCase):
    def test_cms_facilities_use_small_review_only_dataset_metadata(self):
        waves = Path(__file__).resolve().parents[1] / 'scripts/regional-data/waves'
        policies, invalid = load_policies(waves)
        resources = 'https://data.cms.gov/data-api/v1/dataset-resources/'
        signals = {
            'cms-hospitals-near-region': {resources + '8ba0f9b4-9493-4aa0-9f82-44ea9468d1b5'},  # QIES
            'hospital-closures': {resources + '8ba0f9b4-9493-4aa0-9f82-44ea9468d1b5'},
            'cms-nursing-home-staffing-ownership': {
                resources + '7e0d53ba-8f02-4c66-98a5-14a1c997c50d',  # Payroll Based Journal
                resources + 'afe44b85-cc6d-40d7-b5df-00ae8910d1d2',  # All Owners
                resources + '129a6503-c0f1-4132-b186-4c0232c2d894',  # Form 671
                'https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/4pq5-n9py',
            },
        }
        for source, expected in signals.items():
            with self.subTest(source=source):
                self.assertNotIn(source, invalid)
                policy, _ = policies[source]
                interval = 90 if source == 'hospital-closures' else 30
                self.assertEqual((policy['mode'], policy['interval_days']), ('review', interval))
                urls = set(policy['probes'])
                self.assertSetEqual(urls, expected)
                for url in urls:
                    fetch = Mock(side_effect=[b'current edition', b'revised edition'])
                    self.assertNotEqual(probe_source(url, urls, fetch), probe_source(url, urls, fetch))
                    self.assertTrue(fetch.call_args.kwargs['raw'] and fetch.call_args.kwargs['metadata'])
                    self.assertEqual(fetch.call_args.kwargs['limit'], 2_000_000)

    def test_fbi_monitor_has_no_file_revision(self):
        from commons_wave_run import FBI_OBJECTS
        source = 'fbi-return-a-county-index-crime'
        calls = []

        def metadata(url, **options):
            self.assertEqual(options, dict(metadata=True, limit=16_384, extra_urls={url}, timeout=8, attempts=1))
            calls.append(url)
            key = FBI_OBJECTS[url]
            return {key: self.fbi_fixture(key, str(len(calls)))}

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            for day in ('2026-12-26', '2027-01-25'):
                result, collected = check(path, path, day, source_ids=[source], fetch=metadata, scheduled=True)
                outcome = result['sources'][source]
                self.assertEqual(outcome['mode'], 'monitor')
                self.assertEqual(outcome['status'], 'no_revision_signal')
                self.assertEqual(outcome['revision_signals'], 0)
                self.assertFalse(outcome['changed'])
                self.assertEqual(collected, {})
                for file in path.glob('*.json'):
                    self.assertNotIn('X-Amz-', file.read_text())
            self.assertEqual(calls, list(FBI_OBJECTS) * 2)
            with self.assertRaises(ValueError):
                check(path, path, '2027-02-24', source_ids=[source], auto_source_ids=[source], fetch=metadata)
            first = next(iter(FBI_OBJECTS))
            result, _ = check(path, path, '2027-02-24', source_ids=[source], scheduled=True,
                              fetch=lambda url, **kw: {} if url == first else metadata(url, **kw))
            self.assertEqual(result['sources'][source]['status'], 'failed')
            self.assertEqual(result['sources'][source]['failed_probes'], [1])

    @staticmethod
    def fbi_fixture(key, sequence):
        return ('https://fixture.s3.us-east-1.amazonaws.com/' + key +
                '?X-Amz-Content-Sha256=test&X-Amz-Security-Token=test&X-Amz-SignedHeaders=test'
                '&x-amz-checksum-mode=test&x-id=test&X-Amz-Algorithm=test&X-Amz-Credential=test&X-Amz-Date=test&X-Amz-Expires=test&X-Amz-Signature='
                + sequence)

    def test_fbi_redirect_never_followed(self):
        from unittest.mock import patch
        from urllib.error import HTTPError
        from commons_wave_run import FBI_OBJECTS
        from regional_data_freshness import request
        first, second = FBI_OBJECTS
        for target in (first, second, 'https://fixture.s3.amazonaws.com/object'):
            with patch('socket.getaddrinfo', return_value=[(2, 1, 6, '', ('8.8.8.8', 443))]), \
                    patch('regional_data_freshness.build_opener') as opener:
                call = opener.return_value.open
                call.side_effect = HTTPError(first, 302, '', {'Location': target}, None)
                with self.assertRaisesRegex(ValueError, 'unsafe redirect'):
                    probe_source(first, set(FBI_OBJECTS), request)
                call.assert_called_once()
                self.assertEqual(call.call_args.args[0].get_method(), 'GET')

    def test_fbi_rejects_bad_metadata_and_unapproved_probes(self):
        from commons_wave_run import FBI_OBJECTS
        for url, key in FBI_OBJECTS.items():
            fixture = self.fbi_fixture(key, 'fixture')
            for bad in (None, [], {}, {key: None}, {'wrong': fixture}, {key: fixture, 'extra': 0},
                        {key: fixture.replace(key, 'other')}, {key: fixture.split('?')[0]},
                        {key: fixture.replace('https:', 'http:')}, {key: fixture.replace('.com', '.com.invalid')},
                        {key: fixture + '&versionId=fixture'}, {key: fixture + '#fixture'}):
                with self.assertRaisesRegex(ValueError, 'FBI metadata'):
                    probe_source(url, set(FBI_OBJECTS), Mock(return_value=bad))
            fetch = Mock()
            with self.assertRaises(ValueError):
                probe_source(url, set(), fetch)
            fetch.assert_not_called()
            with self.assertRaisesRegex(ValueError, 'oversize'):
                probe_source(url, set(FBI_OBJECTS), Mock(side_effect=ValueError('oversize')))

    def test_headerless_catalog_has_body_revision(self):
        url = 'https://publisher.example/releases'
        calls = []

        def read(source, **options):
            calls.append((source, options))
            return b'<html>Current releases</html>' if options.get('metadata') else {'Content-Type': 'text/html; charset=utf-8'}

        first = probe_source(url, {url}, read)
        self.assertEqual(len(first), 64)
        self.assertEqual([options.get('metadata', False) for _, options in calls], [False, True])
        self.assertEqual(calls[1][1]['limit'], 2_000_000)
        with self.assertRaises(ValueError):
            probe_source(url, set(), read)

    def test_nih_public_document_redirect_is_pinned(self):
        origin = 'https://reporter.nih.gov/exporter/projects/download/2025'
        path = '/docservice/public/DocService/ServeDocumentRedirect'
        target = 'https://public.era.nih.gov' + path + '?token=fixture'
        self.assertTrue(nih_public_download_redirect(origin, target))
        self.assertFalse(nih_public_download_redirect(origin, target.replace('public.era.nih.gov', 'publisher.example')))
        self.assertFalse(nih_public_download_redirect(origin, target.replace(path, '/different')))
        self.assertFalse(nih_public_download_redirect(origin.replace('2025', '2026'), target))
        self.assertFalse(nih_public_download_redirect(origin, target.replace('https:', 'http:')))

    def test_shared_opais_probe_and_independent_file_age(self):
        with tempfile.TemporaryDirectory() as folder:
            fetch = Mock(return_value={'ETag': 'unchanged help page'})
            sources = ['hrsa-340b-hospitals', 'hrsa-340b-other-entities', 'hrsa-340b-outside-entities']
            result, collected = check(Path(folder), Path(folder), '2026-12-17', fetch=fetch,
                                      source_ids=sources, scheduled=True)
            self.assertEqual(result['attempted'], 3)
            fetch.assert_called_once()
            self.assertFalse(collected)
        calendar = review_calendar('2026-12-30')
        self.assertEqual([row['group'] for row in calendar if row['due']], ['340B'])
        files = [row for row in calendar if row['group'] == 'MRF']
        self.assertEqual(len({row['id'] for row in files}), 91)
        self.assertEqual(sum(row['manual_only'] for row in files), 8)
        self.assertEqual(min(row['due_on'] for row in files), '2027-01-01')

    def test_archive_is_metadata_only_and_requires_the_exact_chargemaster(self):
        source = 'https://example.org/marlton.csv'
        url = 'https://archive.org/wayback/available?' + urlencode({'url': source})
        stamp = '20240819195204'
        capture = {'status': '200', 'available': True, 'timestamp': stamp,
                   'url': f'http://web.archive.org/web/{stamp}/{source}'}
        fetch = Mock(return_value={'url': source, 'archived_snapshots': {'closest': capture}})
        self.assertEqual(probe_source(url, {url}, fetch), '2024-08-19T19:52:04Z')
        fetch.assert_called_once()
        self.assertEqual(fetch.call_args.kwargs['limit'], 16_384)
        for change in ({'available': False}, {'url': capture['url'].replace('marlton', 'other')},
                       {'status': '404'}, {'timestamp': None}):
            fetch.return_value['archived_snapshots']['closest'] = {**capture, **change}
            with self.assertRaises(ValueError):
                probe_source(url, {url}, fetch)
