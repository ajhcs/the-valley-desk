import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import archive
import group_prices
import pack_release


def projection_digest(folder):
    digest = hashlib.sha256()
    for name in sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*.json.gz")):
        path = folder / name
        digest.update(archive.compact([name, path.stat().st_size, archive.sha_file(path)]) + b"\n")
    return digest.hexdigest()


class GroupPricesTests(unittest.TestCase):
    def test_configured_group_index_matches_both_price_releases(self):
        here = group_prices.HERE
        settings = json.loads((here.parents[2] / "wrangler.jsonc").read_bytes())
        configured = settings["vars"].get("VALLEY_PRICE_GROUP_RELEASE")
        if not configured:
            return  # Primary-only reads are supported.
        pins = json.loads((here / "group-inputs.json").read_bytes())
        release = json.loads((here / "groups-release.json").read_bytes())
        self.assertEqual(release["sources"], group_prices.source_tags(pins))
        self.assertIs(release["r2Only"], True)
        self.assertEqual(release["tag"], configured)
        self.assertEqual(configured, "hospital-prices-" + pack_release.sha(
            pack_release.compact(release["bucketHashes"]))[:24])

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "fields" / archive.PREFIX
        self.dest = self.root / "generated"
        self.digest = "a" * 64
        self.folder = self.source / "files" / self.digest
        self.output = self.dest / "files" / self.digest / "groups"
        self.bucket = archive.hex_digest(b"0450")[:2]
        self.projection = "hospital-price-fields-v1"
        writer = archive.RowShards(self.folder)
        writer.meta.update(projection=self.projection, sha256=self.digest)
        writer.row(4, [["0450", "RC"], ["0450", "local"]], ["$12.0345"], True)
        writer.flush()
        writer.row(5, [], ["Uncoded"], False)
        writer.flush()
        writer.row(6, [["0450", "RC"]], ["0.0000"], True)
        writer.finish()
        self.entry = dict(sha256=self.digest, full_price_status="indexed",
                          public_sha256=projection_digest(self.folder))

    def group(self):
        return group_prices.group_file((self.source, self.dest, self.entry, self.projection))

    def test_duplicate_code_is_counted_once_and_rows_keep_exact_source_coordinates(self):
        self.assertEqual(self.group(), dict(sha256=self.digest, codes=1, matches=2))
        self.assertEqual(archive.read_gz(self.output / (self.bucket + ".json.gz")), {"0450": 0})
        block = archive.read_gz(self.output / self.bucket / "000000.json.gz")
        self.assertEqual(block["0450"], [
            [i, archive.read_gz(self.folder / "rows" / f"{i:06d}.json.gz")["rows"][0]]
            for i in (0, 2)
        ])

    def test_wide_posting_is_left_whole_on_the_primary_path(self):
        with patch.object(group_prices, "MAX_GROUP", 100):
            self.assertEqual(self.group(), dict(sha256=self.digest, codes=0, matches=0))
        self.assertEqual(archive.read_gz(self.output / (self.bucket + ".json.gz")), {})
        self.assertFalse((self.output / self.bucket).exists())

    def test_even_a_pinned_posting_must_match_the_source_count(self):
        path = self.folder / "codes" / (self.bucket + ".json.gz")
        listing = archive.read_gz(path)
        listing["codes"]["0450"]["count"] += 1
        archive.gz_json(path, listing)
        self.entry["public_sha256"] = projection_digest(self.folder)
        with self.assertRaisesRegex(ValueError, "posting does not match"):
            self.group()

    def test_reject_changed_price_before_emitting_any_group(self):
        path = self.folder / "rows/000002.json.gz"
        data = archive.read_gz(path)
        data["rows"][0]["v"] = ["1.00"]
        archive.gz_json(path, data)
        with self.assertRaisesRegex(ValueError, "Unpinned"):
            self.group()
        self.assertFalse(self.output.exists())

    def test_invalid_names_and_linked_directories_are_rejected_before_use(self):
        with patch.dict(self.entry, sha256="../other"), self.assertRaisesRegex(ValueError, "digest"):
            self.group()
        path = self.folder / "meta.json.gz"
        meta = archive.read_gz(path)
        archive.gz_json(path, dict(meta, index_buckets=["../../escape"]))
        with self.assertRaisesRegex(ValueError, "bucket"):
            self.group()
        archive.gz_json(path, meta)
        rows = self.folder / "rows"
        moved = rows.rename(self.root / "moved")
        rows.symlink_to(moved, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "link"):
            self.group()

    def test_packed_output_uses_both_pinned_releases_and_rejects_drift(self):
        here = self.root / "hospital-full-prices"
        here.mkdir()
        pins = {}
        tags = []
        for kind, entries, manifest, key in (
            ("fields", [self.entry], "price-release.json", "catalog_sha256"),
            ("facts", [], "facts-release.json", "facts_catalog_sha256"),
        ):
            projection = f"hospital-price-{kind}-v1"
            catalog = self.root / kind / archive.PREFIX / "catalog.json"
            catalog.parent.mkdir(parents=True, exist_ok=True)
            catalog.write_bytes(archive.compact(dict(projection=projection, files=entries)))
            pins[key] = archive.sha_file(catalog)
            release, _ = pack_release.build(self.root / kind, self.root / (kind + "-packed"),
                                            projection=projection)
            tags.append(release["tag"])
            if kind == "facts":
                release.update(r2Only=True, catalogSha256=pins[key])
            (here / manifest).write_bytes(archive.compact(release))
        pins["legacy_release"] = tags[0]
        pins["facts_release"] = tags[1]
        corpus = here / "group-inputs.json"
        corpus.write_bytes(archive.compact(pins))
        with patch.object(group_prices, "HERE", here):
            receipt = group_prices.build(self.root / "fields", self.root / "facts", self.dest, 1)
            self.assertEqual(receipt["files"], [dict(sha256=self.digest, codes=1, matches=2)])
            result = json.loads((self.dest / "groups-release.json").read_bytes())
            self.assertEqual(result["sources"], tags)
            self.assertIs(result["r2Only"], True)
            for key in ("legacy_release", "facts_release", "facts_catalog_sha256"):
                with self.subTest(key=key), self.assertRaisesRegex(ValueError, "release"):
                    group_prices.source_tags({**pins, key: "0" * 64})
