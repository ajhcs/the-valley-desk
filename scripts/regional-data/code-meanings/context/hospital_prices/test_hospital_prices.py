"""Tests for build_hospital_prices.py. Run: python3 -B -m unittest test_hospital_prices"""
import gzip
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_hospital_prices as b  # noqa: E402

REQUIRED = {"id", "kind", "url", "path", "bytes", "sha256", "retrieved", "publisher",
            "effective_from", "license_basis"}


def fixture(root, payloads, meta_rows=None, served=None):
    """Write raw files and archive metas; return (raw_root, archive, sources, listing)."""
    raw, archive = root / "raw", root / "archive"
    sources, files = [], []
    for i, (fid, body) in enumerate(sorted(payloads.items())):
        url = f"https://example.org/{fid}.csv"
        fid = b.url_id(url)
        data = (served or {}).get(i, body)
        path = raw / "context" / "hospital_prices" / fid / (fid + ".raw")
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
        sha = hashlib.sha256(data).hexdigest()
        sources.append({"file_id": fid, "url": url, "path": str(path.relative_to(raw)),
                        "bytes": len(data), "sha256": sha})
        files.append({"id": fid, "name": f"H{i}", "publisher": "P", "updated": "2026-01-01",
                      "sha256": hashlib.sha256(body).hexdigest()})
        if meta_rows is not None:
            m = archive / "files" / sha / "meta.json.gz"
            m.parent.mkdir(parents=True)
            m.write_bytes(gzip.compress(json.dumps({
                "sha256": sha, "source_bytes": len(data), "row_count": meta_rows,
                "code_count": 2, "format": "csv"}).encode(), mtime=0))
    return raw, archive, sources, {"files": files}


class Rules(unittest.TestCase):
    def test_url_id_is_first_16_hex_of_url_sha256(self):
        url = "https://www.willseye.org/wp-content/uploads/2026/12/236000204_wills-eye-hospital_standardcharges.csv"
        self.assertEqual(b.url_id(url), "b38dd06063509a07")

    def test_status(self):
        self.assertEqual(b.status_for("a", "a", {"sha256": "a"}), "archived")
        self.assertEqual(b.status_for("a", "b", {"sha256": "b"}), "replaced")
        self.assertEqual(b.status_for("a", "a", None), "not_archived")
        self.assertEqual(b.status_for("a", "a", {"sha256": "c"}), "not_archived")

    def test_sha_and_size_streams_whole_file(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "x"
            p.write_bytes(b"x" * (3 << 20) + b"y")
            self.assertEqual(b.sha_and_size(p), (hashlib.sha256(p.read_bytes()).hexdigest(), (3 << 20) + 1))

    def test_render_is_sorted_and_stable(self):
        self.assertEqual(b.render({"b": 1, "a": [2]}), b'{\n  "a": [\n    2\n  ],\n  "b": 1\n}\n')


class Build(unittest.TestCase):
    def setUp(self):
        self.ids = b.MISSING_IDS
        b.MISSING_IDS = ()

    def tearDown(self):
        b.MISSING_IDS = self.ids

    def run_build(self, root, **kw):
        raw, archive, sources, listing = fixture(root, {"a": b"one", "b": b"two"}, **kw)
        b.MISSING_IDS = tuple(s["file_id"] for s in sources)
        return raw, archive, sources, listing

    def test_counts_and_status(self):
        with tempfile.TemporaryDirectory() as t:
            raw, archive, sources, listing = self.run_build(Path(t), meta_rows=5)
            out = b.build(raw, archive, sources, listing)
            self.assertEqual(out["status_counts"], {"archived": 2})
            self.assertEqual(out["total_rows"], 10)
            self.assertEqual([f["id"] for f in out["files"]], sorted(f["id"] for f in out["files"]))
            self.assertEqual(b.render(out), b.render(b.build(raw, archive, sources, listing)))

    def test_replaced_file_reports_both_hashes(self):
        with tempfile.TemporaryDirectory() as t:
            raw, archive, sources, listing = self.run_build(Path(t), meta_rows=1, served={0: b"new"})
            row = b.build(raw, archive, sources, listing)["files"]
            changed = [r for r in row if r["status"] == "replaced"]
            self.assertEqual(len(changed), 1)
            self.assertNotEqual(changed[0]["expected_sha256"], changed[0]["archived_sha256"])

    def test_missing_archive(self):
        with tempfile.TemporaryDirectory() as t:
            raw, archive, sources, listing = self.run_build(Path(t))
            out = b.build(raw, archive, sources, listing)
            self.assertEqual(out["status_counts"], {"not_archived": 2})
            self.assertIsNone(out["files"][0]["row_count"])

    def test_changed_raw_bytes_fail(self):
        with tempfile.TemporaryDirectory() as t:
            raw, archive, sources, listing = self.run_build(Path(t), meta_rows=1)
            (raw / sources[0]["path"]).write_bytes(b"tampered")
            with self.assertRaises(ValueError):
                b.build(raw, archive, sources, listing)

    def test_wrong_id_set_fails(self):
        with tempfile.TemporaryDirectory() as t:
            raw, archive, sources, listing = self.run_build(Path(t), meta_rows=1)
            with self.assertRaises(ValueError):
                b.build(raw, archive, sources[:1], listing)


class PinnedSources(unittest.TestCase):
    def test_sources_shape(self):
        sources = json.loads((HERE / "sources.json").read_text())
        self.assertEqual(sorted(s["file_id"] for s in sources), sorted(b.MISSING_IDS))
        for s in sources:
            self.assertLessEqual(REQUIRED, set(s))
            self.assertIn(s["retrieved"], ("2026-12-15", "2026-12-16"))
            self.assertEqual(b.url_id(s["url"]), s["file_id"])
            self.assertTrue(s["path"].startswith("context/hospital_prices/" + s["file_id"] + "/"))

    def test_published_output_has_no_rows(self):
        out = json.loads((HERE / "out" / "missing-files.json").read_text())
        allowed = {"id", "name", "publisher", "updated", "url", "expected_sha256", "archived_sha256",
                   "source_bytes", "row_count", "code_count", "format", "status", "url_withheld"}
        for f in out["files"]:
            self.assertEqual(set(f), allowed)
            # The Commons withholds lookup_only publishers' URLs, so this file must too.
            self.assertEqual(f["url"] is None, b.lookup_only(f["publisher"]))


if __name__ == "__main__":
    unittest.main()
