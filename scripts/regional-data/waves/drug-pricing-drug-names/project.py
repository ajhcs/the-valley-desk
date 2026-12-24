"""Full brand, generic and ingredient names for every Medicare Part B billing code that CMS links to an NDC.

usage: python3 -B project.py RAW   (RAW/asp/*.zip CMS crosswalks and payment-limit files, RAW/fda/drug-ndc-0001-of-0001.json.zip,
                                    RAW/fda/january-2027-alpha-numeric-hcpcs-file.zip)
Names come from the FDA NDC Directory (via the CMS ASP NDC-HCPCS crosswalk), never from Medicare's 30-character spending file.
CPT descriptors are never read. HCPCS Level II descriptors (A-V codes) are kept only as the fallback name and the 'descriptor'.
"""
import csv, io, json, re, sys, zipfile
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK, SOURCE = 'drug-pricing-drug-names', 'fda-ndc-cms-asp-crosswalk'
SALTS = set('''sodium potassium calcium magnesium zinc hydrochloride hydrobromide sulfate phosphate acetate citrate tartrate succinate
mesylate besylate maleate fumarate lactate chloride bromide nitrate gluconate disodium dihydrate anhydrous monohydrate hemihydrate
trihydrate pamoate decanoate palmitate hexahydrate oxalate bitartrate edisylate tosylate dimeglumine meglumine'''.split())
BIOSIM = re.compile(r'^(.+?)-([a-z]{4})$')
ACRONYMS = {'bcg', 'hcg', 'dna', 'rna', 'iv', 'pf', 'hpv', 'mrna', 'usp'}


def ndc11(text):
    text = (text or '').strip()
    p = text.split('-')
    if len(p) == 3:
        return p[0].zfill(5) + p[1].zfill(4) + p[2].zfill(2)
    digits = re.sub(r'\D', '', text)
    return digits.zfill(11) if len(digits) in (10, 11) and len(p) == 1 else None


def pretty(text):
    if not text:
        return text
    text = ' '.join(text.split())
    if text.isupper() or text.islower():
        words = []
        for w in text.lower().split(' '):
            words.append(w.upper() if w in ACRONYMS else '-'.join(x[:1].upper() + x[1:] for x in w.split('-')))
        text = ' '.join(words)
    return text


def moiety(name):
    n = name.lower().strip()
    n = re.sub(r'\s*\(.*?\)', '', n)
    m = BIOSIM.match(n)
    suffix = None
    if m:
        n, suffix = m[1], m[2]
    toks = n.split()
    while len(toks) > 1 and toks[-1] in SALTS and toks[0] not in SALTS:
        toks.pop()
    return ' '.join(toks), suffix


def load_fda(folder):
    z = zipfile.ZipFile(Path(folder) / 'fda/drug-ndc-0001-of-0001.json.zip')
    data = json.loads(z.read(z.namelist()[0]))
    by_pkg = {}
    for r in data['results']:
        for p in r.get('packaging', []):
            k = ndc11(p['package_ndc'])
            if k:
                by_pkg.setdefault(k, r)
    return by_pkg, data['meta']


def crosswalk_rows(folder):
    for zp in sorted((Path(folder) / 'asp').glob('*crosswalk*.zip')):
        z = zipfile.ZipFile(zp)
        names = [i.filename for i in z.infolist() if i.filename.lower().endswith('.csv')
                 and 'crosswalk' in i.filename.lower() and 'introduction' not in i.filename.lower()]
        for member in names:
            rows = list(csv.reader(io.StringIO(z.read(member).decode('latin1'))))
            eff = next((r[0] for r in rows[:6] if r and r[0].strip().lower().startswith('effective')), '')
            m = re.search(r'(\w+) \d+, (\d{4})', eff)
            mon = {'january': '01', 'april': '04', 'july': '07', 'october': '10'}.get(m[1].lower()) if m else None
            q = f'{m[2]}-{mon}' if m and mon else None
            if not q:  # files without an 'Effective' line: take the quarter from the zip name
                zm = re.match(r'(january|april|july|october)-(\d{4})', zp.name)
                q = f'{zm[2]}-{ {"january": "01", "april": "04", "july": "07", "october": "10"}[zm[1]] }' if zm else None
            head = next((i for i, r in enumerate(rows) if any(c.strip().lower() in ('ndc', 'ndc2') for c in r)), None)
            if head is None or not q:
                continue
            cols = [c.strip().lower() for c in rows[head]]
            kind = 'covid' if 'covid' in member.lower() else 'awp' if 'awp' in member.lower() else 'opps' if 'opps' in member.lower() \
                else 'prep' if 'prep' in member.lower() else 'noc' if 'noc' in member.lower() else 'asp'
            for r in rows[head + 1:]:
                if not r or not r[0].strip():
                    continue
                d = dict(zip(cols, r))
                ndc = ndc11(d.get('ndc') or d.get('ndc2'))
                yield q, r[0].strip().upper(), ndc, (d.get('drug name') or '').strip(), (d.get('labeler name') or '').strip()


def level2_descriptors(folder):
    """Long descriptors of HCPCS Level II codes A-V from the fixed-width HCPCS file (code 1-5, sequence 6-10, text 12-91)."""
    z = zipfile.ZipFile(Path(folder) / 'fda/january-2027-alpha-numeric-hcpcs-file.zip')
    name = next(i.filename for i in z.infolist() if i.filename.lower().endswith('anweb.txt'))
    parts = defaultdict(list)
    for line in z.read(name).decode('latin1').splitlines():
        code = line[:5]
        if re.fullmatch(r'[A-V]\d{4}', code) and line[5:10].isdigit():
            parts[code].append((int(line[5:10]), line[11:91].strip()))
    return {c: ' '.join(t for _, t in sorted(p) if t) for c, p in parts.items()}


CUT = re.compile(r'\s*(\(|, \d|,? not (?:thereapeutically|therapeutically|equivalent)|,? per |,? biosimilar| for )', re.I)


def name_from_descriptor(text):
    text = re.sub(r'^(injection|infusion|inj\.?|oral|supply of)[,]?\s+', '', text.strip(), flags=re.I)
    return CUT.split(text)[0].strip(' ,') or None


def season_free(text):
    return re.sub(r'\s*\(?\b20\d\d[/-](?:20)?\d\d\)?', '', text).replace('()', '').strip()


def main(folder):
    by_pkg, meta = load_fda(folder)
    quarters = defaultdict(lambda: defaultdict(set))   # code -> quarter -> {(ndc, cms drug name, labeler)}
    for q, code, ndc, dname, lab in crosswalk_rows(folder):
        quarters[code][q].add((ndc, dname, lab))
    desc = level2_descriptors(folder)
    recs = []
    for code in sorted(quarters):
        if not re.fullmatch(r'[A-Z]\d{4}|\d{4}[0-9A-Z]', code):
            continue  # a note row, not a billing code
        qs = quarters[code]
        qlist = sorted(q for q in qs if re.fullmatch(r'\d{4}-\d{2}', q))
        newest = qlist[-1]
        rows = qs[newest]
        brand_c, gen_c, ing_c, cat_c, cms_names = Counter(), Counter(), Counter(), Counter(), Counter()
        matched = 0
        for ndc, dname, lab in rows:
            cms_names[dname] += 1
            p = by_pkg.get(ndc)
            if not p:
                continue
            matched += 1
            brand_c[p.get('brand_name') or ''] += 1
            gen_c[p.get('generic_name') or ''] += 1
            cat_c[p.get('marketing_category') or ''] += 1
            ing_c[tuple(sorted(a['name'] for a in p.get('active_ingredients', [])))] += 1
        fields = {'billing_code': code, 'ndcs_in_crosswalk': len(rows), 'ndcs_matched_to_fda': matched,
                  'crosswalk_quarter': newest, 'crosswalk_quarters': len(qlist)}
        if matched:
            ing = ing_c.most_common(1)[0][0]
            generic = pretty(gen_c.most_common(1)[0][0])
            keys, suff = [], set()
            for n in ing:
                mo, sf = moiety(n)
                keys.append(mo)
                if sf:
                    suff.add(sf)
            keys = sorted(set(keys))
            cats = set(cat_c)
            brands = [pretty(b) for b, _ in brand_c.most_common() if b]
            generic_l = generic.lower()
            real_brands = [b for b in brands if b.lower() != generic_l and moiety(b)[0] not in (generic_l, ' '.join(keys))]
            if cats <= {'ANDA'}:
                real_brands = []  # an ANDA product is sold under its generic name
            if suff or any(BIOSIM.match(g.lower()) for g in gen_c):
                kind = 'biosimilar-or-suffixed-biologic'
            elif real_brands and not cats <= {'ANDA'}:
                kind = 'brand'
            elif cats <= {'ANDA'}:
                kind = 'generic'
            else:
                kind = 'unbranded-or-mixed'
            fields.update({
                'generic_name': generic,                 'brand_names': real_brands[:12], 'ingredients': [pretty(n) for n in ing],
                'ingredient_key': ' + '.join(keys), 'biologic_suffixes': sorted(suff) or None,
                'product_kind': kind, 'marketing_categories': sorted(cats),
                'display_name': (' / '.join(real_brands[:3]) if real_brands else generic), 'name_basis': 'FDA NDC Directory, matched through the CMS NDC-HCPCS crosswalk'})
        elif re.fullmatch(r'\d{4}[0-9A-Z]', code):
            # CPT code with no FDA NDC match: the CMS crosswalk name is CPT-derived text, so no name is kept.
            fields.update({'name_basis': 'no name kept: CPT code without an FDA NDC match (CPT descriptors are not reused)'})
        else:
            d = desc.get(code)
            cn = [n for n, _ in cms_names.most_common() if n]
            if d and re.match(r'(injection|infusion|inj)', d, re.I) and cn:
                gname = pretty(name_from_descriptor(d))
                mo, _ = moiety(gname) if gname else (None, None)
                fields.update({'generic_name': gname, 'ingredient_key': mo, 'display_name': pretty(season_free(cn[0])),
                               'product_kind': 'unknown', 'name_basis': 'CMS crosswalk drug name, generic name from the HCPCS Level II descriptor (no FDA NDC match)'})
            elif d and cn:
                fields.update({'display_name': pretty(season_free(cn[0])), 'name_basis': 'CMS crosswalk drug name (no FDA NDC match)'})
                if code[0] in 'JP' or code.startswith('Q2'):
                    fields['generic_name'] = pretty(name_from_descriptor(d))
                    fields['ingredient_key'] = moiety(fields['generic_name'])[0] if fields['generic_name'] else None
            elif cn:
                fields.update({'display_name': pretty(season_free(cn[0])), 'name_basis': 'CMS crosswalk drug name (no FDA NDC match)'})
        if code in desc:
            fields['hcpcs_level2_descriptor'] = desc[code]
        fields = {k: v for k, v in fields.items() if v is not None}
        recs.append({'county_fips': None, 'fields': fields, 'id': f'{TRACK}:{SOURCE}:{code}', 'period_end': None, 'period_start': None,
                     'record_type': 'drug-names', 'source_id': SOURCE,
                     'source_locator': f'CMS NDC-HCPCS crosswalk {newest} joined to the openFDA NDC Directory (updated {meta["last_updated"]}), billing code {code}',
                     'source_record_id': code, 'source_url': 'https://open.fda.gov/apis/drug/ndc/', 'status': 'reported',
                     'subject_id': f'hcpcs:{code}', 'subject_type': 'billing-code'})
    with open(HERE / 'records.jsonl', 'w', encoding='utf-8') as f:
        for r in recs:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    print(len(recs), 'codes;', sum('generic_name' in r['fields'] for r in recs), 'with FDA names')


if __name__ == '__main__':
    main(sys.argv[1])
