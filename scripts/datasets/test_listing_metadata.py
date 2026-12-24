import unittest

from apply_listing_metadata import apply, metadata, size_text


class ListingMetadata(unittest.TestCase):
    def test_fills_only_what_is_missing(self):
        found = {("dataset", "a"): {"license": "CC0 1.0", "size_bytes": 136775680, "registered": "2024-01-02"},
                 ("project", "1"): {"license": "MIT", "license_note": "From the license file"},
                 ("project", "2"): {"license_note": "No license stated"}}
        base = {"id": "a", "license": None, "size": "12 samples", "released": None, "checked": "2026-12-01"}
        rows = [{"kind": "dataset", "record": base},
                {"kind": "project", "record": {"id": "1", "license": None}},
                {"kind": "project", "record": {"id": "2", "license": None}},
                {"kind": "study", "record": {"id": "a"}}]
        changed = apply(rows, found)
        self.assertEqual(changed["dataset"], [{**base, "license": "CC0 1.0", "size": "12 samples; 137 MB",
                                               "registered": "2024-01-02", "checked": "2026-12-23"}])
        self.assertEqual([(p.get("license"), p["license_note"]) for p in changed["project"]],
                         [("MIT", "From the license file"), (None, "No license stated")])
        kept = {"id": "a", "license": "ODbL", "size": "3 GB", "released": "2020", "checked": "2026-12-01"}
        self.assertEqual(apply([{"kind": "dataset", "record": kept}, {"kind": "project", "record": {"id": "1", "license": "GPL-3.0"}}], found),
                         {"dataset": [], "project": []})

    def test_a_second_run_changes_nothing(self):
        found = {("dataset", "a"): {"size_bytes": 5}}
        once = apply([{"kind": "dataset", "record": {"id": "a", "size": "1 sample", "license": "x", "released": "2020"}}], found)
        self.assertEqual(once["dataset"][0]["size"], "1 sample; 5 bytes")
        self.assertEqual(apply([{"kind": "dataset", "record": once["dataset"][0]}], found)["dataset"], [])

    def test_collected_file(self):
        found = metadata()
        self.assertEqual(len(found), 3525)
        self.assertTrue(all(r.get("license_note") or kind == "dataset" for (kind, _), r in found.items()))
        self.assertEqual(size_text(999), "999 bytes")


if __name__ == "__main__":
    unittest.main()
