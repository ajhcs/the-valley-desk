"""Source probe controls for the running Commons refresh."""

import unittest

from commons_wave_run import nih_public_download_redirect, probe_source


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
