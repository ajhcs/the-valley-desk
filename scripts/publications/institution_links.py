"""Add kinds, former names and identifier links to the public institution reference.

Reads the owner-reviewed names file (argument 1; its entities have a kind, identifiers and dated links) and the
institution reference, then writes:

* `level` on every institution: the kind from the names file (university, school, campus, health system ...);
* `former` (names it went by, with the date each was last used) and `joined` (merged into another institution);
* `src/content/public-directory-institution-links.json`: one row per identifier that ties an institution to a
  hospital page or filing: Medicare number (ccn), state licence (site), price file, tax number (ein), and the same
  identifiers of hospitals and campuses that belong to it.

Run:  python3 institution_links.py NAMES_JSON [--write]
Without --write it prints what would change. Standard library only.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REFERENCE = ROOT / 'src/content/public-directory-institutions.json'
LINKS = ROOT / 'src/content/public-directory-institution-links.json'
SCHEMES = ('ccn', 'site', 'price-file', 'ein')
MEMBER_KINDS = {'hospital', 'campus'}
MEMBER_LINKS = {'part of', 'campus of', 'unit of'}
# In the reference but not in the names file; the kind comes from the institution's own site.
KINDS_NOT_IN_NAMES = {'saint-mary-langhorne': 'hospital'}
FULL_NAMES = {
    'rowan-virtua-college': 'Virtua Health College of Medicine & Life Sciences of Rowan University',
}


def dump(rows):
    return '[\n' + ',\n'.join(json.dumps(row, separators=(',', ':'), ensure_ascii=False) for row in rows) + '\n]\n'


def main(names_path, write):
    names = {e['id']: e for e in json.loads(Path(names_path).read_text(encoding='utf-8'))['entities']}
    rows = json.loads(REFERENCE.read_text(encoding='utf-8'))
    ours = {row['id'] for row in rows}

    def owner(entity_id, seen=()):
        """The institution in the reference that this entity belongs to, if any."""
        if entity_id in ours:
            return entity_id
        for link in names.get(entity_id, {}).get('relations', []):
            if link['relation'] in MEMBER_LINKS and link['to'] not in seen:
                found = owner(link['to'], (*seen, entity_id))
                if found:
                    return found
        return None

    links = {}

    def add(institution, scheme, value, name, relation):
        links.setdefault((institution, scheme, value), {
            'institution': institution, 'scheme': scheme, 'value': value, 'name': name, 'relation': relation})

    for entity in names.values():
        for identifier in entity['ids']:
            scheme, _, value = identifier.partition(':')
            if scheme not in SCHEMES:
                continue
            if entity['id'] in ours:
                add(entity['id'], scheme, value, entity['name'], 'self')
            elif entity['kind'] in MEMBER_KINDS and owner(entity['id']):
                add(owner(entity['id']), scheme, value, entity['name'], 'member')
            elif entity['kind'] == 'filer':
                target = entity.get('stands_for') or next(
                    (l['to'] for l in entity.get('relations', []) if l['relation'] == 'files for'), None)
                institution = owner(target) if target else None
                if institution:
                    add(institution, scheme, value, entity['name'], 'filer')

    changed = 0
    for row in rows:
        entity = names.get(row['id'])
        level = entity['kind'] if entity else KINDS_NOT_IN_NAMES[row['id']]
        extra = {'level': level}
        if entity:
            former = [{'name': f['name'], 'until': f['until']} for f in entity.get('former', [])]
            if former:
                extra['former'] = former
            joined = next((l for l in entity.get('relations', []) if l['relation'] == 'joined'), None)
            if joined:
                extra['joined'] = {'to': joined['to'], 'date': joined['from']}
        if row['id'] in FULL_NAMES and row['name'] != FULL_NAMES[row['id']]:
            row['aliases'] = [row['name'], *row['aliases']]
            row['name'] = FULL_NAMES[row['id']]
        for key in ('level', 'former', 'joined'):
            row.pop(key, None)
        row.update(extra)
        changed += 1
    ordered = sorted(links.values(), key=lambda l: (l['institution'], l['scheme'], l['value']))
    print(f'{changed} institutions, {len(ordered)} links', file=sys.stderr)
    print({scheme: sum(l['scheme'] == scheme for l in ordered) for scheme in SCHEMES}, file=sys.stderr)
    if write:
        REFERENCE.write_text(dump(rows), encoding='utf-8')
        LINKS.write_text(dump(ordered), encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1], '--write' in sys.argv)
