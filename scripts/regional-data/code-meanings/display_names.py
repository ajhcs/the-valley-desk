#!/usr/bin/env python3
"""Build drugs/display-names.json: the drug names a page shows where Medicare's own name is wrong or cut.

usage: display_names.py [--check]

Medicare's spending file gives each billing code a brand and a generic name. It cuts generic names at 30
characters, shortens words and miscapitalizes some. The FDA names come from the reviewed
drug-pricing-drug-names records. A name changes only by these rules:

  brand     the code's public HCPCS Level II description names one brand in parentheses and Medicare's file
            names another; or the name carries "per square centimeter"; or its capitals are broken; or it is a
            generic name with shortened words
  generic   it is cut at 30 characters or shortened, and the FDA Directory has the name; or a vaccine or gel
            has no FDA name, and PLAIN spells out Medicare's own shortened words; or its capitals are broken

A blank generic name stays blank unless the FDA Directory has one. Standard library only.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SET, OUT = HERE / 'drugs/drug-set.json', HERE / 'drugs/display-names.json'
NAMES = HERE.parent / 'waves/drug-pricing-drug-names/records.jsonl'
SHORT = re.compile(r'/PF\b|\b(?:Sod|Succ|Phos|Gluc|Vacc?|Vaccin|Immun|Globg|Globul|Glob|Globuln)\b|Sod\.')
CAPS = (('COsmegen', 'Cosmegen'), ('PFizer', 'Pfizer'), ('IXempra', 'Ixempra'), ('NPlate', 'Nplate'), ('AmbIsome', 'AmBisome'))
# Medicare's shortened words written out, for products whose FDA name is missing or is a list of antigens.
PLAIN = {
    **dict.fromkeys(('90653', '90656', '90657', '90658', '90661', '90662', '90673'), 'Influenza vaccine'),
    **dict.fromkeys(('91304', '91319', '91321', '91322'), 'COVID-19 vaccine'),
    '90714': 'Tetanus and diphtheria toxoids, adult',
    '90715': 'Tetanus, diphtheria and acellular pertussis vaccine',
    'J7322': 'Hyaluronate, modified, non-crosslinked',
    'J2281': 'Moxifloxacin',
}


def plain(value):
    """Medicare's asterisk and any billing code in parentheses are not part of a name."""
    return re.sub(r'\s*\([A-Z]?\d{4,5}\)$', '', (value or '').rstrip('*').strip())


def capitals(name):
    for wrong, right in CAPS:
        name = name.replace(wrong, right)
    name = re.sub(r'\b([IT])([IS])(?=[a-z]{3})', lambda m: m[1] + m[2].lower() if m[0] in ('IS', 'TI') else m[0], name)
    name = re.sub(r'\bL(Is)(?=[a-z])|(?<=[a-z])Is(?=[a-z])', lambda m: ('L' if m[1] else '') + 'is', name)
    return re.sub(r'\bIXa(?=[a-z])', 'Ixa', name)


def fda_name(name):
    name = re.sub(r'\b(?!COVID)[A-Z]{5,}\b', lambda m: m[0].capitalize(), name)
    name = re.sub(r'\b(?:Iii|Ix)\b', lambda m: m[0].upper(), name).replace(' And ', ' and ')
    return name[:1].upper() + name[1:]


def corrections():
    fda = {}
    for line in NAMES.read_text(encoding='utf-8').splitlines():
        fields = json.loads(line)['fields']
        fda[fields['billing_code']] = json.loads(fields) if isinstance(fields, str) else fields
    out = {}
    for drug in json.loads(SET.read_text(encoding='utf-8'))['drugs']:
        code, found = drug['code'], fda.get(drug['code'], {})
        old = {'brand': plain(drug['brand']), 'generic': plain(drug['generic'])}
        new = {'brand': capitals(re.sub(r', per square centimeter$', '', old['brand'])), 'generic': capitals(old['generic'])}
        named = {b.casefold(): b for b in found.get('brand_names') or []}
        stated = [named[p.casefold()] for p in re.findall(r'\(([^()]*)\)', found.get('hcpcs_level2_descriptor') or '') if p.casefold() in named]
        if len(stated) == 1 and stated[0].casefold() != old['brand'].casefold():
            new['brand'] = stated[0]
        if code in PLAIN:
            new['generic'] = PLAIN[code]
        elif (len(old['generic']) == 30 or not old['generic'] or SHORT.search(old['generic'])) and \
                (found.get('name_basis') or '').startswith('FDA') and found.get('generic_name'):
            new['generic'] = fda_name(found['generic_name'])
        if SHORT.search(new['brand']):  # An unbranded product under its own shortened name.
            new['brand'] = new['generic']
        changed = {k: v for k, v in new.items() if v != old[k]}
        if changed:
            out[code] = changed
    return dict(sorted(out.items()))


if __name__ == '__main__':
    text = json.dumps(corrections(), ensure_ascii=False, indent=1) + '\n'
    if '--check' in sys.argv:
        sys.exit(0 if OUT.read_text(encoding='utf-8') == text else 'drugs/display-names.json is stale; run display_names.py')
    OUT.write_text(text, encoding='utf-8')
