"""Validate one evidence-collection work unit against COLLECTION-SPEC.md (collect/1).

Usage: python3 -I validate.py UNIT_DIR [--json]
Exit status 0 when there are no errors. Prints counts and findings; never prints excerpts
from rate files.
"""
import csv, gzip, hashlib, html.parser, io, json, os, re, sys, unicodedata
from datetime import date, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
VOC = json.load(open(os.path.join(HERE, 'vocabulary.json')))
SCHEMA = 'collect/1'
MONTHS = {m: i for i, m in enumerate(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
                                       'september', 'october', 'november', 'december'], 1)}
AMOUNT_KEYS = re.compile(r'negotiated_rate|negotiated_prices|allowed_amount|billed_charge|standard_charge', re.I)
DECIMAL = re.compile(r'(?<![\w.])\d+\.\d{2}(?![\d])')
KEY_PARAM = re.compile(r'[?&](key|token|sig|signature|x-goog-signature)=(?!REDACTED)', re.I)


# ---------- normalization (spec §3.6) ----------
class _Text(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True); self.out = []; self.skip = 0
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'): self.skip += 1
        self.out.append(' ')
    def handle_endtag(self, tag):
        if tag in ('script', 'style') and self.skip: self.skip -= 1
        self.out.append(' ')
    def handle_data(self, d):
        if not self.skip: self.out.append(d)

def norm(s):
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', s)).strip()

def html_text(s):
    p = _Text(); p.feed(s); p.close(); return ''.join(p.out)

def canon(v):
    return json.dumps(v, sort_keys=True, separators=(',', ':'), ensure_ascii=False)

def obs_id(o):
    raw = f"{o['artifact']}|{canon(o['locator'])}|{o['predicate']}|{canon(o['args'])}"
    return hashlib.sha256(raw.encode()).hexdigest()[:20]


# ---------- identifiers and normalizers ----------
def digits(s):
    return re.sub(r'\D', '', str(s))

def npi_ok(n):
    n = digits(n)
    if len(n) != 10: return False
    s = '80840' + n[:9]; total = 0
    for i, ch in enumerate(reversed(s)):
        d = int(ch)
        if i % 2 == 0: d *= 2; d = d - 9 if d > 9 else d
        total += d
    return (10 - total % 10) % 10 == int(n[9])

def norm_date(s):
    s = norm(str(s)).lower().rstrip('.')
    m = re.fullmatch(r'(\d{4})-(\d{2})-(\d{2})(?:[t ].*)?', s)
    if m: return date(*map(int, m.groups())).isoformat()
    m = re.fullmatch(r'(\d{1,2})/(\d{1,2})/(\d{4})', s)
    if m: return date(int(m[3]), int(m[1]), int(m[2])).isoformat()
    m = re.fullmatch(r'([a-z]+)\.? (\d{1,2}),? (\d{4})', s)
    if m and m[1] in MONTHS: return date(int(m[3]), MONTHS[m[1]], int(m[2])).isoformat()
    m = re.fullmatch(r'([a-z]+) (\d{4})', s)
    if m and m[1] in MONTHS: return f'{int(m[2]):04d}-{MONTHS[m[1]]:02d}'
    m = re.fullmatch(r'(\d{4})', s)
    if m: return m[1]
    raise ValueError(f'unparseable date {s!r}')

def norm_ein(s):
    d = digits(s)
    if len(d) != 9: raise ValueError(f'EIN needs 9 digits: {s!r}')
    return d

def norm_npi(s):
    d = digits(s)
    if not npi_ok(d): raise ValueError(f'NPI fails Luhn or length: {s!r}')
    return d

def normalizer(field):
    leaf = field.split('.')[-1]
    if leaf in ('ein', 'provider_ein') or leaf.endswith('_ein'): return norm_ein
    if leaf == 'npi' or leaf.endswith('_npi'): return norm_npi
    if leaf in ('as_of', 'from', 'to', 'last_updated_on', 'year') or leaf.endswith('_date') or leaf.endswith('_on'): return norm_date
    return None

ENTITY = {
    'ein': re.compile(r'\d{9}'), 'naic': re.compile(r'\d{5}'), 'ccn': re.compile(r'[0-9A-Z]{6}'),
    'npi': None, 'hios-plan': re.compile(r'\d{5}[A-Z]{2}\d{7}'), 'pair': None, 'plan5500': re.compile(r'\d{9}:\d{3}'),
    'index': re.compile(r'[0-9a-f]{64}'), 'file': re.compile(r'[0-9a-f]{64}'), 'group': re.compile(r'[0-9a-f]{64}:.+'),
    'state-facility': re.compile(r'[A-Z]{2}:.+'), 'system': re.compile(r'[a-z0-9-]+'),
    'insurer-family': re.compile(r'[a-z0-9-]+'), 'product': re.compile(r'.+'), 'network': re.compile(r'.+'),
    'label': re.compile(r'[0-9a-f]{64}:.+'),
}

def entity_ok(e):
    if ':' not in e: return False
    t, v = e.split(':', 1)
    if t not in ENTITY: return False
    if t == 'npi': return npi_ok(v) and v.isdigit()
    if t == 'pair':
        p = v.split(':'); return len(p) == 2 and bool(ENTITY['ein'].fullmatch(p[0])) and npi_ok(p[1]) and p[1].isdigit()
    return bool(ENTITY[t].fullmatch(v))


# ---------- artifact content ----------
class Store:
    def __init__(self, unit, arts):
        self.unit, self.arts, self.cache = unit, arts, {}
    def raw(self, sha):
        return open(os.path.join(self.unit, self.arts[sha]['path']), 'rb').read()
    def payload(self, sha):
        b = self.raw(sha)
        return gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b
    def json(self, sha):
        if ('json', sha) not in self.cache: self.cache[('json', sha)] = json.loads(self.payload(sha))
        return self.cache[('json', sha)]
    def text(self, sha):
        if ('text', sha) not in self.cache:
            s = self.payload(sha).decode('utf-8', errors='replace')
            ct = (self.arts[sha].get('content_type') or '').lower()
            if 'html' in ct or s.lstrip()[:15].lower().startswith(('<!doctype html', '<html')): s = html_text(s)
            self.cache[('text', sha)] = norm(s)
        return self.cache[('text', sha)]
    def csv_rows(self, sha):
        if ('csv', sha) not in self.cache:
            self.cache[('csv', sha)] = list(csv.DictReader(io.StringIO(self.payload(sha).decode('utf-8-sig'))))
        return self.cache[('csv', sha)]

def pointer(doc, p):
    if p == '': return doc
    if not p.startswith('/'): raise KeyError('pointer must start with /')
    for tok in p[1:].split('/'):
        tok = tok.replace('~1', '/').replace('~0', '~')
        doc = doc[int(tok)] if isinstance(doc, list) else doc[tok]
    return doc


# ---------- validation ----------
def load(path, required=True):
    if not os.path.exists(path):
        return None if not required else []
    out = []
    for n, line in enumerate(open(path, encoding='utf-8'), 1):
        if line.strip():
            try: out.append((n, json.loads(line)))
            except json.JSONDecodeError as e: out.append((n, {'__bad__': str(e)}))
    return out

def validate(unit):
    E, W = [], []
    err = lambda where, msg: E.append(f'{where}: {msg}')
    warn = lambda where, msg: W.append(f'{where}: {msg}')
    files = {k: load(os.path.join(unit, f'{k}.jsonl'), k != 'resolutions') for k in
             ('artifacts', 'observations', 'searches', 'resolutions')}
    for k in ('artifacts', 'observations', 'searches'):
        if not os.path.exists(os.path.join(unit, f'{k}.jsonl')): err(k, 'file missing')
    if not os.path.exists(os.path.join(unit, 'PROTOCOL.md')): err('PROTOCOL.md', 'missing (spec §7.2)')
    for k, rows in files.items():
        for n, r in rows or []:
            if '__bad__' in r: err(f'{k}:{n}', 'invalid JSON')
            elif r.get('schema') != SCHEMA: err(f'{k}:{n}', f'schema must be {SCHEMA}')

    # artifacts (V2, V6 reachability, key redaction)
    arts = {}
    for n, a in files['artifacts']:
        w = f'artifacts:{n}'
        for f in ('artifact', 'url', 'retrieved_at', 'path', 'bytes'):
            if f not in a: err(w, f'missing {f}')
        if 'artifact' not in a: continue
        if a['artifact'] in arts: err(w, 'duplicate artifact'); continue
        arts[a['artifact']] = a
        for f in ('url', 'final_url'):
            if a.get(f) and KEY_PARAM.search(a[f]): err(w, f'{f} carries an unredacted key; store keys only in private/')
        p = os.path.join(unit, a.get('path', ''))
        if not os.path.isfile(p): err(w, 'stored bytes not found'); continue
        b = open(p, 'rb').read()
        if hashlib.sha256(b).hexdigest() != a['artifact']: err(w, 'stored bytes do not hash to artifact')
        if a.get('bytes') != len(b): err(w, 'byte count differs')
        if not os.path.realpath(p).startswith(os.path.realpath(os.path.join(unit, 'private')) + os.sep):
            err(w, 'stored bytes must be under private/')
        if a.get('derived_from') and not a.get('tool'): err(w, 'derived artifact needs tool')
    search_ids = {s.get('id') for _, s in files['searches']}
    for sha, a in arts.items():
        via, parent = a.get('via'), a.get('derived_from')
        if parent and parent not in arts: err(f'artifact {sha[:12]}', 'derived_from is not a known artifact')
        if not parent and via not in search_ids and via not in arts:
            err(f'artifact {sha[:12]}', 'not reached from a search or parent artifact (via)')
    priv = os.path.join(unit, 'private')
    if os.path.isdir(priv) and os.stat(priv).st_mode & 0o077: err('private/', 'must be chmod 700')

    # searches (V7)
    for n, s in files['searches']:
        w = f'searches:{n}'
        for f in ('id', 'source_kind', 'query', 'universe', 'run_at', 'outcome', 'complete'):
            if f not in s: err(w, f'missing {f}')
        if s.get('source_kind') not in VOC['source_kinds']: err(w, 'unknown source_kind')
        if s.get('outcome') not in VOC['search_outcomes']: err(w, 'unknown outcome')
        if s.get('complete') is True:
            wit = s.get('witness') or {}
            if wit.get('kind') not in VOC['witness_kinds'] or not wit.get('detail'):
                err(w, 'complete:true needs a witness of a known kind with detail')
        if s.get('outcome') == 'none' and s.get('artifacts'): warn(w, 'outcome none but artifacts listed')
        for x in s.get('artifacts') or []:
            if x not in arts: err(w, f'lists unknown artifact {x[:12]}')
        if KEY_PARAM.search(str(s.get('query', ''))): err(w, 'query carries an unredacted key')
    if len(search_ids) != len(files['searches']): err('searches', 'duplicate search ids')

    # observations (V1, V3, V4, V5, V6, V8)
    store = Store(unit, arts); seen = {}; obs = {}
    for n, o in files['observations']:
        w = f'observations:{n}'
        miss = [f for f in ('id', 'artifact', 'locator', 'excerpt', 'predicate', 'args', 'source_kind', 'agent') if f not in o]
        if miss: err(w, f'missing {miss}'); continue
        P = VOC['predicates'].get(o['predicate'])
        if not P: err(w, f"unknown predicate {o['predicate']}"); continue
        opt = set(VOC['optional_roles'].get(o['predicate'], []))
        roles = set(o['args'])
        if roles - set(P['roles']): err(w, f'unknown roles {sorted(roles - set(P["roles"]))}')
        absent = [r for r in P['roles'] if r not in opt and o['args'].get(r) in (None, '')]
        if absent: err(w, f'required roles missing {absent}')
        if o['source_kind'] not in VOC['source_kinds']: err(w, 'unknown source_kind')
        elif o['source_kind'] not in P['authority']: warn(w, f"{o['source_kind']} is not a listed source for {o['predicate']}; treated as a lead")
        if obs_id(o) != o['id']: err(w, 'id does not recompute')
        if o['id'] in seen: err(w, f'duplicate of line {seen[o["id"]]}')
        seen[o['id']] = n; obs[o['id']] = o
        if o['artifact'] not in arts: err(w, 'unknown artifact'); continue
        ex = o['excerpt']
        if AMOUNT_KEYS.search(ex) or (o['source_kind'] == 'S4' and DECIMAL.search(ex)):
            err(w, 'excerpt appears to contain a negotiated amount (V8)')
        loc = o['locator']; kind = loc.get('kind')
        try:
            if kind == 'json_pointer':
                v = pointer(store.json(o['artifact']), loc['pointer'])
                got = v if isinstance(v, str) else canon(v)
                if got != ex: err(w, 'excerpt differs from the JSON value at the pointer')
            elif kind == 'csv_cell':
                row = store.csv_rows(o['artifact'])[int(loc['row']) - 1]
                if row.get(loc['column']) != ex: err(w, 'excerpt differs from the CSV cell')
            elif kind == 'csv_row':
                row = store.csv_rows(o['artifact'])[int(loc['row']) - 1]
                if canon(row) != ex: err(w, 'excerpt differs from the CSV row')
            elif kind == 'text':
                k = int(loc.get('occurrence', 1))
                if store.text(o['artifact']).count(norm(ex)) < k: err(w, 'excerpt not found in artifact text')
                if norm(ex) != ex: warn(w, 'excerpt is not in normalized form')
            else:
                err(w, f'unknown locator kind {kind}')
        except (KeyError, IndexError, ValueError, TypeError) as e:
            err(w, f'locator does not resolve ({type(e).__name__})')
        low = norm(ex).casefold()
        for r, v in o['args'].items():
            if v not in (None, '') and norm(str(v)).casefold() not in low:
                err(w, f'argument {r} is not literally in the excerpt')
        for field, want in (o.get('normalized') or {}).items():
            src = o
            for part in field.split('.'):
                src = src.get(part) if isinstance(src, dict) else None
            fn = normalizer(field)
            if src is None: err(w, f'normalized field {field} has no literal'); continue
            if fn is None: err(w, f'no normalizer for {field}'); continue
            try:
                if fn(src) != want: err(w, f'normalized {field} does not recompute')
            except ValueError as e:
                err(w, f'normalized {field}: {e}')
        if o.get('period') is not None:
            pr = o['period']
            if not isinstance(pr, dict) or not set(pr) <= {'as_of', 'from', 'to'}: err(w, 'period must use as_of, from, to')
            else:
                for k2, v2 in pr.items():
                    if v2 is not None and norm(str(v2)).casefold() not in low:
                        err(w, f'period.{k2} is not literally in the excerpt')

    # resolutions (V9)
    for n, r in files['resolutions'] or []:
        w = f'resolutions:{n}'
        rule = r.get('rule')
        if rule not in VOC['resolution_rules']: err(w, 'unknown rule'); continue
        ent = r.get('entity', '')
        if not entity_ok(ent): err(w, f'malformed entity {ent!r}')
        ev = [obs.get(i) for i in r.get('evidence', [])]
        if not ev or None in ev: err(w, 'evidence must list known observations'); continue
        lit = norm(str((r.get('literal') or {}).get('value', ''))).casefold()
        key = ent.split(':', 1)[1] if ':' in ent else ''
        if rule == 'key_in_excerpt':
            ok = any(lit in norm(o['excerpt']).casefold() and digits(key) and digits(key) in digits(o['excerpt']) for o in ev)
            if not ok: err(w, 'no evidence excerpt holds both the literal and the key')
        elif rule == 'key_via_registry':
            ok = any(o['predicate'] == 'identifier' and lit in norm(o['args'].get('entity_text', '')).casefold()
                     and digits(o['args'].get('id_value', '')) == digits(key) for o in ev)
            if not ok: err(w, 'no identifier observation links the literal to the key')
        else:
            c1, c2 = r.get('coder'), r.get('second_coder')
            if not c2: warn(w, 'not usable until double-coded')
            elif c1 == c2: err(w, 'second coder must differ')
            elif r.get('second_entity') != ent: warn(w, 'coders disagree: adjudication needed')
    return E, W, {k: len(v or []) for k, v in files.items()}


if __name__ == '__main__':
    unit = sys.argv[1]
    E, W, counts = validate(unit)
    if '--json' in sys.argv:
        print(json.dumps({'counts': counts, 'errors': E, 'warnings': W}, indent=1))
    else:
        print('records:', counts)
        for x in E: print('ERROR', x)
        for x in W: print('WARN ', x)
        print(f'{len(E)} errors, {len(W)} warnings')
    sys.exit(1 if E else 0)
