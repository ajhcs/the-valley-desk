"""List the MeSH descriptor UIs that appear on directory papers (input for enrich_mesh.py).

usage: enrich_inuse.py RAW_PUBMED_DIR OUT_JSON
"""
import glob
import gzip
import json
import os
import sys

import enrich_parse as P


def main(raw, out):
    seen = {}
    for path in sorted(glob.glob(os.path.join(raw, 'pubmed-*.xml.gz'))):
        for rec in P.parse_pubmed(gzip.open(path).read()).values():
            for h in rec['mesh']:
                seen[h['ui']] = seen.get(h['ui'], 0) + 1
    json.dump(sorted(seen), open(out, 'w'))
    print(len(seen), 'descriptors in use')


if __name__ == '__main__':
    main(*sys.argv[1:3])
