import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest

import archive
import finalize
import public_archive


class ReleaseRightsTests(unittest.TestCase):
    def test_only_explicitly_indexed_sources_are_in_release_tree(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            private, candidates, output = (root / name for name in ("native", "work", "release"))
            raw = root / "input.csv"
            raw.write_bytes(b"hospital_name,last_updated_on\nExample,2026-01-01\ndescription,code|1,code|1|type,setting,standard_charge|gross\nOmitted,001,internal,both,3.1400003\n")
            sha = archive.sha_file(raw)
            shared = {"publisher":"Example","index":"https://example.org/prices","locations":[{"location":"A","county_fips":"34007"}]}
            one = {**shared,"mrf_url":"https://example.org/a.csv","sha256":sha,
                   "locations":[{"location":"Campus A","county_fips":"42029"},
                                {"location":"Campus B","county_fips":"42045"}],
                   "file_county_fips":None}
            two = {**shared,"mrf_url":"https://example.org/b.csv","sha256":None,"unavailable_reason":"No public file"}
            fields = {"status":"lookup_only","terms_url":"https://example.org/policy","reason":"File unavailable",
                      "lookup_url":"https://example.org/"}
            rules = {"Example":fields,one["mrf_url"]:{"status":"indexed","terms_url":"https://example.org/prices","reason":None}}
            archive.build_rows(one,raw,private/archive.PREFIX/"files"/sha)
            public_archive.project(one,private,candidates,"test")
            status, manifest, rights = [root / n for n in ("status.json","source.json","rights.json")]
            public_archive.write_json(manifest,[one,two])
            public_archive.write_json(rights,rules)
            args=SimpleNamespace(private=private,candidates=candidates,output=output,status=status,rights=rights,manifest=[manifest],jobs=1)
            finalize.run(args)
            self.assertEqual({p.name for p in (output/archive.PREFIX/"files").iterdir()},{sha})
            final=json.loads((output/archive.PREFIX/"catalog.json").read_text())
            indexed=next(e for e in final["files"] if e["full_price_status"]=="indexed")
            self.assertEqual(indexed["locations"],one["locations"])
            self.assertIsNone(indexed["file_county_fips"])
            self.assertEqual(indexed["row_count"],1)
            self.assertEqual([e["full_price_status"] for e in sorted(final["files"],key=lambda e:e["mrf_url"])],["indexed","lookup_only"])
            self.assertEqual(json.loads(status.read_text())[two["mrf_url"]]["lookup_url"],"https://example.org/")
            with self.assertRaisesRegex(ValueError,"Missing reviewed publication"):
                finalize.decision(one,{})


if __name__=="__main__":
    unittest.main()
