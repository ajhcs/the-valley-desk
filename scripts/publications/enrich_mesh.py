"""Reduce the National Library of Medicine MeSH descriptor file to the headings in use and their ancestors.

usage: enrich_mesh.py DESC_XML IN_USE_JSON OUT_JSON_GZ
IN_USE_JSON is a JSON list of descriptor UIs (D......) seen on papers. The output is one lookup:
  {"release": "2026", "descriptors": {UI: {"n": name, "t": [tree numbers], "e": [entry terms],
                                         "p": [parent UIs], "u": in_use}}}
A subject "includes everything beneath it" by tree-number prefix: descendants of tree number T are
the descriptors with a tree number starting "T.". Parent UIs are the descriptors owning the tree
number with the last segment removed. Entry terms are the other names of the descriptor's concepts.
"""
import gzip
import json
import sys
import xml.etree.ElementTree as ET


def main(desc, in_use_path, out):
    wanted = set(json.load(open(in_use_path)))
    info = {}
    owner = {}
    for _, el in ET.iterparse(desc):
        if el.tag != 'DescriptorRecord':
            continue
        ui = el.findtext('DescriptorUI')
        name = el.findtext('DescriptorName/String')
        trees = [t.text for t in el.findall('TreeNumberList/TreeNumber')]
        terms = []
        for term in el.findall('ConceptList/Concept/TermList/Term'):
            s = term.findtext('String')
            if s and s != name and s not in terms:
                terms.append(s)
        info[ui] = {'n': name, 't': trees, 'e': terms}
        for t in trees:
            owner[t] = ui
        el.clear()
    keep = set()
    for ui in wanted:
        if ui not in info:
            continue
        keep.add(ui)
        for tree in info[ui]['t']:
            parts = tree.split('.')
            for i in range(1, len(parts)):
                keep.add(owner['.'.join(parts[:i])])
    result = {}
    for ui in sorted(keep):
        d = info[ui]
        parents = sorted({owner['.'.join(t.split('.')[:-1])] for t in d['t'] if '.' in t})
        result[ui] = {'n': d['n'], 't': d['t'], 'e': d['e'], 'p': parents, 'u': ui in wanted}
    missing = sorted(wanted - set(info))
    with gzip.GzipFile(out, 'wb', mtime=0) as f:
        f.write(json.dumps({'release': '2026', 'source': 'https://nlmpubs.nlm.nih.gov/projects/mesh/2026/xmlmesh/desc2026.xml',
                            'descriptors': result, 'in_use_not_in_file': missing},
                           ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode())
    print(len(info), 'descriptors in file;', len(wanted), 'in use;', len(result), 'kept;', len(missing), 'in use but not in the 2026 file')


if __name__ == '__main__':
    main(*sys.argv[1:4])
