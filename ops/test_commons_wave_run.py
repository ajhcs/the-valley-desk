"""Source probe controls for the running Commons refresh."""

import unittest
from urllib.parse import urlencode
import tempfile
from pathlib import Path
from unittest.mock import Mock

from commons_wave_run import nih_public_download_redirect, probe_source, check, review_calendar


class PublisherProbes(unittest.TestCase):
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
        calendar = review_calendar('2026-12-17')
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
