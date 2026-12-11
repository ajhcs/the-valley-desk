"""Validate one evidence-collection work unit against COLLECTION-SPEC.md (collect/2).

Usage:
  python3 -I validate.py UNIT_DIR [--corpus ROOT] [--json]
  python3 -I validate.py find UNIT_DIR ARTIFACT_SHA256 "text to locate"

Exit status 0 when there are no errors. Never prints excerpts.
"""
import csv, gzip, hashlib, html.parser, io, json, os, re, sys, unicodedata, zipfile
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
VOC = json.load(open(os.path.join(HERE, 'vocabulary.json')))
SCHEMA = 'collect/2'
MONTHS = {}
for i, m in enumerate(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
                       'october', 'november', 'december'], 1):
    MONTHS[m] = MONTHS[m[:3]] = i
MONTHS['sept'] = 9
ZERO_WIDTH = dict.fromkeys(map(ord, '​‌‍⁠﻿­'), None)
SECRET_PARAM = r'(?:key|token|access_token|sig|signature|credential|x-amz-[a-z-]+|x-goog-[a-z-]+)'
SECRET = re.compile(r'([?&]' + SECRET_PARAM + r'=)([^&#\s"\'<>]*)', re.I)
AMOUNT_KEY = re.compile(r'negotiated_rate|negotiated_price|standard_charge|allowed_amount|billed_charge|'
                        r'estimated_amount|gross_charge|discounted_cash|negotiated_dollar|negotiated_percentage', re.I)
BLOCK_TAGS = {'p', 'div', 'li', 'ul', 'ol', 'tr', 'td', 'th', 'table', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5',
              'h6', 'section', 'article', 'header', 'footer', 'nav', 'dd', 'dt', 'dl', 'blockquote', 'pre',
              'title', 'body', 'head', 'html', 'main', 'aside', 'form', 'option', 'caption', 'thead', 'tbody'}


# ---------- normalization (spec §3.6) ----------
def redact(s):
    return SECRET.sub(lambda m: m.group(1) + 'REDACTED', s)

def norm(s):
    s = unicodedata.normalize('NFKC', str(s)).translate(ZERO_WIDTH)
    return re.sub(r'\s+', ' ', redact(s)).strip()

class _Text(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True); self.out = []; self.skip = 0; self.href = []
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'): self.skip += 1
        if tag in BLOCK_TAGS: self.out.append(' ')
        if tag == 'a': self.href.append(dict(attrs).get('href'))
    def handle_startendtag(self, tag, attrs):
        if tag in BLOCK_TAGS: self.out.append(' ')
    def handle_endtag(self, tag):
        if tag in ('script', 'style') and self.skip: self.skip -= 1
        if tag == 'a' and self.href:
            h = self.href.pop()
            if h: self.out.append(f' <{h}>')
        if tag in BLOCK_TAGS: self.out.append(' ')
    def handle_data(self, d):
        if not self.skip: self.out.append(d)

def html_text(s):
    p = _Text(); p.feed(s); p.close(); return ''.join(p.out)

def canon(v):
    return json.dumps(v, sort_keys=True, separators=(',', ':'), ensure_ascii=False)

def h20(v):
    return hashlib.sha256(canon(v).encode()).hexdigest()[:20]


# ---------- identifiers, dates ----------
def digits(s):
    return re.sub(r'\D', '', str(s))

def npi_ok(n):
    n = str(n)
    if not re.fullmatch(r'\d{10}', n): return False
    total = 0
    for i, ch in enumerate(reversed('80840' + n[:9])):
        d = int(ch)
        if i % 2 == 0: d *= 2; d = d - 9 if d > 9 else d
        total += d
    return (10 - total % 10) % 10 == int(n[9])

def norm_date(s):
    s = norm(s).lower().replace('.', '').replace(',', '')
    m = re.fullmatch(r'(\d{4})-(\d{2})-(\d{2})(?:[t ].*)?', s)
    if m: return date(*map(int, m.groups())).isoformat()
    m = re.fullmatch(r'(\d{4})-(\d{2})', s)
    if m and 1 <= int(m[2]) <= 12: return f'{m[1]}-{m[2]}'
    m = re.fullmatch(r'(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})', s)
    if m:
        y = int(m[3]); y = y + 2000 if y < 100 else y
        return date(y, int(m[1]), int(m[2])).isoformat()
    m = re.fullmatch(r'([a-z]+) (\d{1,2}) (\d{4})', s)
    if m and m[1] in MONTHS: return date(int(m[3]), MONTHS[m[1]], int(m[2])).isoformat()
    m = re.fullmatch(r'(\d{1,2}) ([a-z]+) (\d{4})', s)
    if m and m[2] in MONTHS: return date(int(m[3]), MONTHS[m[2]], int(m[1])).isoformat()
    m = re.fullmatch(r'([a-z]+) (\d{4})', s)
    if m and m[1] in MONTHS: return f'{m[2]}-{MONTHS[m[1]]:02d}'
    m = re.fullmatch(r'(\d{4})', s)
    if m: return m[1]
    raise ValueError('unparseable date')

def norm_ein(s):
    d = digits(s)
    if len(d) != 9: raise ValueError('EIN needs 9 digits')
    return d

def norm_npi(s):
    d = digits(s)
    if not npi_ok(d): raise ValueError('NPI fails length or check digit')
    return d

def normalizer(field):
    leaf = field.split('.')[-1]
    if leaf == 'ein' or leaf.endswith('_ein'): return norm_ein
    if leaf == 'npi' or leaf.endswith('_npi'): return norm_npi
    if leaf in ('as_of', 'from', 'to', 'last_updated_on', 'plan_year_begin') or leaf.endswith(('_date', '_on')):
        return norm_date
    return None

SEGMENTS = {'ein': (1, r'\d{9}'), 'naic': (1, r'\d{5}'), 'ccn': (1, r'[0-9A-Z]{6}'), 'npi': (1, None),
            'hios-plan': (1, r'\d{5}[A-Z]{2}\d{7}'), 'pair': (2, None), 'plan5500': (2, None),
            'index': (1, r'[0-9a-f]{64}'), 'file': (1, r'[0-9a-f]{64}'), 'group': (2, None),
            'state-facility': (2, None), 'system': (1, r'[a-z0-9-]+'), 'insurer-family': (1, r'[a-z0-9-]+'),
            'product': (5, None), 'network': (2, None), 'label': (3, None)}

def entity_ok(e):
    if ':' not in e: return False
    t, rest = e.split(':', 1)
    if t not in SEGMENTS: return False
    n, pat = SEGMENTS[t]; parts = rest.split(':')
    if len(parts) != n or any(p == '' for p in parts): return False
    if pat: return bool(re.fullmatch(pat, rest))
    if t == 'npi': return npi_ok(rest)
    if t == 'pair': return bool(re.fullmatch(r'\d{9}', parts[0])) and npi_ok(parts[1])
    if t == 'plan5500': return bool(re.fullmatch(r'\d{9}', parts[0]) and re.fullmatch(r'\d{3}', parts[1]))
    if t in ('group', 'label'): return bool(re.fullmatch(r'[0-9a-f]{64}', parts[0]))
    if t == 'state-facility': return bool(re.fullmatch(r'[A-Z]{2}', parts[0]))
    return True

EIN_TOKEN = re.compile(r'(?<![\d-])(\d{2}-\d{7}|\d{9})(?![\d-])')
NPI_TOKEN = re.compile(r'(?<![\d-])(\d{10})(?![\d-])')


# ---------- artifact content ----------
class Store:
    def __init__(self, unit, arts):
        self.unit, self.arts, self.cache = unit, arts, {}
    def path(self, sha):
        return os.path.join(self.unit, self.arts[sha]['path'])
    def payload(self, sha, member=None):
        b = open(self.path(sha), 'rb').read()
        if b[:4] == b'PK\x03\x04':
            if member is None: raise ValueError('zip artifact needs a member')
            with zipfile.ZipFile(io.BytesIO(b)) as z: b = z.read(member)
        elif member is not None: raise ValueError('member given for a non-zip artifact')
        return gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b
    def kind(self, sha, member=None):
        ct = (self.arts[sha].get('content_type') or '').lower(); name = (member or self.arts[sha].get('url', '')).lower()
        if 'csv' in ct or name.endswith('.csv'): return 'csv'
        return 'other'
    def json(self, sha):
        k = ('json', sha)
        if k not in self.cache: self.cache[k] = json.loads(self.payload(sha))
        return self.cache[k]
    def decode(self, sha, b):
        enc = self.arts[sha].get('encoding')
        if enc: return b.decode(enc)
        try: return b.decode('utf-8-sig')
        except UnicodeDecodeError: return b.decode('cp1252')
    def text(self, sha):
        k = ('text', sha)
        if k not in self.cache:
            s = self.decode(sha, self.payload(sha))
            ct = (self.arts[sha].get('content_type') or '').lower()
            if 'html' in ct or s.lstrip()[:15].lower().startswith(('<!doctype html', '<html')): s = html_text(s)
            self.cache[k] = norm(s)
        return self.cache[k]
    def csv_rows(self, sha, member=None):
        return csv.DictReader(io.StringIO(self.decode(sha, self.payload(sha, member))))
    def csv_row(self, sha, member, n):
        if n < 1: raise IndexError
        for i, row in enumerate(self.csv_rows(sha, member), 1):
            if i == n: return row
        raise IndexError
    def is_price(self, sha):
        k = ('price', sha)
        if k not in self.cache:
            v = False
            try:
                b = self.payload(sha)
                head = b[:200000].decode('utf-8', 'replace').lower()
                v = ('"in_network"' in head or '"standard_charge_information"' in head or
                     (self.kind(sha) == 'csv' and 'standard_charge' in head))
            except ValueError:
                v = False
            self.cache[k] = v
        return self.cache[k]

def pointer(doc, p):
    if p == '': return doc
    if not p.startswith('/'): raise KeyError('pointer')
    for tok in p[1:].split('/'):
        tok = tok.replace('~1', '/').replace('~0', '~')
        if isinstance(doc, list):
            if not re.fullmatch(r'0|[1-9]\d*', tok): raise KeyError('array index')
            doc = doc[int(tok)]
        else:
            doc = doc[tok]
    return doc

def scalars(v):
    if isinstance(v, dict):
        for x in v.values(): yield from scalars(x)
    elif isinstance(v, list):
        for x in v: yield from scalars(x)
    elif v is not None:
        yield str(v)

def amount_violation(v):
    """True if a structured value carries a price: an amount-named key with a value, or any float."""
    if isinstance(v, dict):
        for k, x in v.items():
            if AMOUNT_KEY.search(k) and x not in (None, '', [], {}): return True
            if amount_violation(x): return True
    elif isinstance(v, list):
        return any(amount_violation(x) for x in v)
    elif isinstance(v, float):
        return True
    return False


# ---------- loading ----------
def load(path):
    out = []
    if not os.path.exists(path): return out
    for n, line in enumerate(open(path, encoding='utf-8'), 1):
        if line.strip():
            try: out.append((n, json.loads(line)))
            except json.JSONDecodeError: out.append((n, {'__bad__': True}))
    return out

def corpus_observations(root):
    obs = {}
    for d, _, files in os.walk(root):
        if 'observations.jsonl' in files and '/private' not in d:
            for _, o in load(os.path.join(d, 'observations.jsonl')):
                if 'id' in o: obs[o['id']] = o
    return obs

def strings(v):
    if isinstance(v, dict):
        for x in v.values(): yield from strings(x)
    elif isinstance(v, list):
        for x in v: yield from strings(x)
    elif isinstance(v, str):
        yield v

def obs_ids(o):
    """Observation id (where) and claim key (what); the claim excludes locator and excerpt."""
    where = {k: o.get(k) for k in ('artifact', 'locator', 'predicate', 'polarity', 'args', 'typed', 'qualifiers', 'period')}
    where['context'] = [c.get('locator') or {'search': c.get('search')} for c in o.get('context') or []]
    args = {r: (o['artifact'] if v == '@artifact' else v) for r, v in (o.get('args') or {}).items()}
    what = {'artifact': o.get('artifact'), 'predicate': o.get('predicate'), 'polarity': o.get('polarity'),
            'args': {r: norm(v).casefold() if isinstance(v, str) else v for r, v in args.items()},
            'typed': o.get('typed') or {}, 'qualifiers': sorted(norm(q).casefold() for q in o.get('qualifiers') or []),
            'period': (o.get('normalized') or {}).get('period') or {k: norm(v).casefold() for k, v in (o.get('period') or {}).items()}}
    return h20(where), h20(what)

def res_claim(r):
    lit = r.get('literal') or {}
    return h20({'type': lit.get('type'), 'value': norm(lit.get('value', '')).casefold(), 'entity': r.get('entity')})


# ---------- validation ----------
def validate(unit, corpus=None):
    E, W = [], []
    err = lambda where, msg: E.append(f'{where}: {msg}')
    warn = lambda where, msg: W.append(f'{where}: {msg}')
    files = {k: load(os.path.join(unit, f'{k}.jsonl')) for k in ('artifacts', 'observations', 'searches', 'resolutions')}
    for k in ('artifacts', 'observations', 'searches'):
        if not os.path.exists(os.path.join(unit, f'{k}.jsonl')): err(k, 'file missing')
    if not os.path.exists(os.path.join(unit, 'PROTOCOL.md')): err('PROTOCOL.md', 'missing')
    for k, rows in files.items():
        for n, r in rows:
            w = f'{k}:{n}'
            if '__bad__' in r: err(w, 'invalid JSON'); continue
            if r.get('schema') != SCHEMA: err(w, f'schema must be {SCHEMA}')
            for s in strings(r):
                if any(m.group(2) != 'REDACTED' for m in SECRET.finditer(s)): err(w, 'unredacted key or token in a record')

    # V2 artifacts and provenance
    arts = {}
    for n, a in files['artifacts']:
        w = f'artifacts:{n}'
        miss = [f for f in ('artifact', 'url', 'retrieved_at', 'path', 'bytes', 'via') if f not in a]
        if miss: err(w, f'missing {miss}'); continue
        if a['artifact'] in arts: err(w, 'duplicate artifact'); continue
        arts[a['artifact']] = a
        p = os.path.join(unit, a['path'])
        if not os.path.realpath(p).startswith(os.path.realpath(os.path.join(unit, 'private')) + os.sep):
            err(w, 'stored bytes must be under private/'); continue
        if not os.path.isfile(p): err(w, 'stored bytes not found'); continue
        b = open(p, 'rb').read()
        if hashlib.sha256(b).hexdigest() != a['artifact']: err(w, 'stored bytes do not hash to artifact')
        if a['bytes'] != len(b): err(w, 'byte count differs')
        if os.stat(p).st_mode & 0o077: err(w, 'stored file must be chmod 600')
        if a.get('derived_from') and not a.get('tool'): err(w, 'derived artifact needs tool')
    search_ids = [s.get('id') for _, s in files['searches']]
    if len(set(search_ids)) != len(search_ids): err('searches', 'duplicate search ids')
    for sha, a in arts.items():
        seen, cur = set(), sha
        while True:
            seen.add(cur); x = arts[cur]
            nxt = x.get('derived_from') or x.get('via')
            if nxt in search_ids: break
            if nxt not in arts or nxt in seen:
                err(f'artifact {sha[:12]}', 'provenance does not reach a search (via or derived_from)'); break
            cur = nxt
    priv = os.path.join(unit, 'private')
    if os.path.isdir(priv) and os.stat(priv).st_mode & 0o077: err('private/', 'must be chmod 700')
    store = Store(unit, arts)

    def locate(where, sha, loc, ex):
        """Check a located excerpt; return (pool kind, values) for argument matching."""
        kind = loc.get('kind')
        try:
            if kind == 'json_pointer':
                v = pointer(store.json(sha), loc['pointer'])
                got = v if isinstance(v, str) else canon(v)
                if norm(got) != norm(ex): err(where, 'excerpt differs from the JSON value at the pointer')
                if store.is_price(sha) and amount_violation(v): err(where, 'excerpt carries a negotiated amount')
                return 'values', {norm(s).casefold() for s in scalars(v)} | {norm(got).casefold()}
            if kind in ('csv_cell', 'csv_row'):
                if store.kind(sha, loc.get('member')) != 'csv': err(where, 'csv locator on a non-CSV artifact')
                row = store.csv_row(sha, loc.get('member'), int(loc['row']))
                if kind == 'csv_cell':
                    v = row[loc['column']]; got = v
                else:
                    cols = loc.get('columns')
                    v = {c: row[c] for c in cols} if cols else dict(row); got = canon(v)
                    if store.is_price(sha) and any(AMOUNT_KEY.search(c or '') and x for c, x in v.items()):
                        err(where, 'excerpt carries a negotiated amount')
                if norm(got) != norm(ex): err(where, 'excerpt differs from the CSV location')
                return 'values', {norm(s).casefold() for s in scalars(v)}
            if kind == 'text':
                if store.kind(sha) == 'csv': err(where, 'use csv_cell or csv_row on CSV artifacts')
                if store.is_price(sha): err(where, 'text locators are not allowed on price files')
                t = store.text(sha); st = int(loc['start'])
                if ex != norm(ex): err(where, 'excerpt is not in normalized form')
                if st < 0 or t[st:st + len(ex)] != ex: err(where, 'excerpt is not at start offset in the artifact text')
                return 'text', ex.casefold()
            err(where, f'unknown locator kind {kind}')
        except (KeyError, IndexError, ValueError, TypeError, zipfile.BadZipFile, UnicodeDecodeError) as e:
            err(where, f'locator does not resolve ({type(e).__name__})')
        return 'values', set()

    def found(val, pools):
        v = norm(val).casefold()
        if not v: return False
        for kind, pool in pools:
            if kind == 'values' and v in pool: return True
            if kind == 'text' and re.search(r'(?<!\w)' + re.escape(v) + r'(?!\w)', pool): return True
        return False

    # V3-V6, V8 observations
    obs = {}
    for n, o in files['observations']:
        w = f'observations:{n}'
        miss = [f for f in ('id', 'claim', 'artifact', 'locator', 'excerpt', 'predicate', 'polarity', 'args',
                            'source_kind', 'agent') if f not in o]
        if miss: err(w, f'missing {miss}'); continue
        P = VOC['predicates'].get(o['predicate'])
        if not P: err(w, 'unknown predicate'); continue
        if o['polarity'] not in ('affirms', 'denies'): err(w, 'polarity must be affirms or denies')
        if o['source_kind'] not in VOC['source_kinds']: err(w, 'unknown source_kind')
        if o['artifact'] not in arts: err(w, 'unknown artifact'); continue
        wid, claim = obs_ids(o)
        if wid != o['id']: err(w, 'id does not recompute')
        if claim != o['claim']: err(w, 'claim does not recompute')
        if o['id'] in obs: err(w, 'duplicate observation id')
        obs[o['id']] = o
        pools = [locate(w, o['artifact'], o['locator'], o['excerpt'])]
        for i, c in enumerate(o.get('context') or []):
            if 'search' in c:
                q = next((s for _, s in files['searches'] if s.get('id') == c['search']), None)
                if q is None: err(f'{w} context {i}', 'unknown search'); continue
                if not found(c.get('excerpt', ''), [('text', norm(q.get('query', '')).casefold())]):
                    err(f'{w} context {i}', 'excerpt not in the search query')
                pools.append(('text', norm(c.get('excerpt', '')).casefold()))
            else:
                pools.append(locate(f'{w} context {i}', o['artifact'], c.get('locator') or {}, c.get('excerpt', '')))
        roles, opt, art_roles = set(P['roles']), set(P['optional']), set(P['artifact_roles'])
        if set(o['args']) - roles: err(w, f'unknown roles {sorted(set(o["args"]) - roles)}')
        for r in P['roles']:
            v = o['args'].get(r)
            if v in (None, ''):
                if r not in opt: err(w, f'required role {r} missing')
                continue
            if v in ('@artifact', '@publisher'):
                if r not in art_roles: err(w, f'role {r} cannot be filled from the artifact')
                elif v == '@artifact' and r not in ('file', 'index', 'hospital_file'): err(w, f'{r} takes @publisher, not @artifact')
                continue
            if not found(v, pools): err(w, f'argument {r} is not a whole value or word sequence in the excerpt or context')
        for q in o.get('qualifiers') or []:
            if not found(q, pools): err(w, 'qualifier is not in the excerpt or context')
        for f, val in (o.get('typed') or {}).items():
            allowed = P['typed'].get(f)
            if allowed is None: err(w, f'typed field {f} not defined for this predicate')
            elif val not in allowed: err(w, f'typed {f} must be one of {allowed}')
        for f in P['typed']:
            if f not in (o.get('typed') or {}): err(w, f'typed field {f} required')
        per = o.get('period')
        if per is not None:
            if not isinstance(per, dict) or not set(per) <= {'as_of', 'from', 'to'}: err(w, 'period uses as_of, from, to')
            else:
                for k, v in per.items():
                    if not found(v, pools): err(w, f'period.{k} is not in the excerpt or context')
        for field, want in (o.get('normalized') or {}).items():
            if field == 'period':
                try:
                    got = {k: norm_date(v) for k, v in (per or {}).items()}
                    if got != want: err(w, 'normalized period does not recompute')
                except ValueError: err(w, 'period date does not parse')
                continue
            src = o
            for part in field.split('.'): src = src.get(part) if isinstance(src, dict) else None
            fn = normalizer(field)
            if src is None or fn is None: err(w, f'cannot recompute normalized {field}'); continue
            try:
                if fn(src) != want: err(w, f'normalized {field} does not recompute')
            except ValueError as e: err(w, f'normalized {field}: {e}')
        if o['locator'].get('kind') == 'text':
            warn(w, 'text-located observation: usable only when a second agent records the same claim')

    # V7 searches and completeness witnesses
    for n, s in files['searches']:
        w = f'searches:{n}'
        miss = [f for f in ('id', 'source_kind', 'query', 'universe', 'run_at', 'outcome', 'complete') if f not in s]
        if miss: err(w, f'missing {miss}'); continue
        if s['source_kind'] not in VOC['source_kinds']: err(w, 'unknown source_kind')
        if s['outcome'] not in VOC['search_outcomes']: err(w, 'unknown outcome')
        for x in s.get('artifacts') or []:
            if x not in arts: err(w, 'lists an unknown artifact')
        if s['complete'] is not True: continue
        if s['outcome'] in ('blocked', 'error'): err(w, 'a blocked or failed search cannot be complete'); continue
        wit = s.get('witness') or {}; kind = wit.get('kind'); cov = wit.get('covers') or {}
        if kind not in VOC['witness_kinds']: err(w, 'witness kind unknown'); continue
        neg = (VOC['predicates'].get(cov.get('predicate')) or {}).get('negative')
        if not neg or neg['witness'] != kind: err(w, 'witness must cover a predicate whose negative rule uses this kind')
        a = wit.get('artifact')
        if kind != 'all_pages' and a not in arts: err(w, 'witness artifact unknown'); continue
        try:
            if kind == 'full_parse' and 'pointer' in wit:
                if len(pointer(store.json(a), wit['pointer'])) != wit.get('count'): err(w, 'witness count does not recount')
            elif kind in ('full_parse', 'full_dataset'):
                if sum(1 for _ in store.csv_rows(a, wit.get('member'))) != wit.get('count'): err(w, 'witness count does not recount')
            elif kind == 'all_pages':
                pages = wit.get('pages') or []; t = wit.get('total') or {}
                if any(p not in arts for p in pages) or t.get('artifact') not in arts: err(w, 'witness pages unknown'); continue
                locate(w + ' total', t['artifact'], t.get('locator') or {}, t.get('excerpt', ''))
                total = int(digits(t.get('excerpt', '')) or -1)
                if total < 0 or len(pages) * int(wit.get('page_size', 0)) < total: err(w, 'pages do not cover the stated total')
            elif kind == 'stated_complete':
                locate(w + ' statement', a, wit.get('locator') or {}, wit.get('excerpt', ''))
        except (KeyError, IndexError, ValueError, TypeError) as e:
            err(w, f'witness does not resolve ({type(e).__name__})')

    # V9 resolutions
    every = dict(corpus_observations(corpus)) if corpus else {}
    every.update(obs)
    for n, r in files['resolutions']:
        w = f'resolutions:{n}'
        lit = r.get('literal') or {}; ent = r.get('entity', ''); rule = r.get('rule')
        if rule not in VOC['resolution_rules']: err(w, 'unknown rule'); continue
        if not entity_ok(ent): err(w, 'malformed entity'); continue
        etype = ent.split(':', 1)[0]; key = ent.split(':', 1)[1]
        if etype not in VOC['literal_types'].get(lit.get('type'), []): err(w, 'literal type does not fit the entity type')
        value = norm(lit.get('value', ''))
        if len(value) < 2: err(w, 'literal value is empty'); continue
        if r.get('claim') != res_claim(r): err(w, 'claim does not recompute')
        ev = [every.get(i) for i in r.get('evidence') or []]
        if not ev or None in ev: err(w, 'evidence must list known observations (use --corpus for other units)'); continue
        if rule == 'key_in_excerpt':
            if etype not in ('ein', 'npi'): err(w, 'key_in_excerpt applies to EIN and NPI only'); continue
            ok = False
            for o in ev:
                tokens = {digits(t) for t in (EIN_TOKEN if etype == 'ein' else NPI_TOKEN).findall(o['excerpt'])}
                if etype == 'npi': tokens = {t for t in tokens if npi_ok(t)}
                if tokens == {key} and re.search(r'(?<!\w)' + re.escape(value.casefold()) + r'(?!\w)', norm(o['excerpt']).casefold()):
                    ok = True
            if not ok: err(w, 'no evidence excerpt holds the literal and exactly one key, which is this one')
        elif rule == 'key_via_registry':
            ok = any(o['predicate'] == 'identifier' and (o.get('typed') or {}).get('id_kind', '').replace('_', '-') in (etype, etype.replace('-', '_'))
                     and norm(o['args'].get('entity_text', '')).casefold() == value.casefold()
                     and (digits(o['args'].get('id_value', '')) == digits(key) if etype in ('ein', 'npi', 'naic') else norm(o['args'].get('id_value', '')) == key)
                     for o in ev)
            if not ok: err(w, 'no identifier observation of this kind gives exactly this name and key')
        else:
            warn(w, 'judgment resolution: usable only when a second agent records the same claim')
    return E, W, {k: len(v) for k, v in files.items()}


def find(unit, sha, text):
    arts = {a['artifact']: a for _, a in load(os.path.join(unit, 'artifacts.jsonl'))}
    t = Store(unit, arts).text(sha); q = norm(text)
    starts = [m.start() for m in re.finditer(re.escape(q), t)]
    print(json.dumps({'excerpt': q, 'starts': starts}))


if __name__ == '__main__':
    if sys.argv[1] == 'find':
        find(sys.argv[2], sys.argv[3], sys.argv[4]); sys.exit(0)
    unit = sys.argv[1]
    corpus = sys.argv[sys.argv.index('--corpus') + 1] if '--corpus' in sys.argv else None
    E, W, counts = validate(unit, corpus)
    if '--json' in sys.argv:
        print(json.dumps({'counts': counts, 'errors': E, 'warnings': W}, indent=1))
    else:
        print('records:', counts)
        for x in E: print('ERROR', x)
        for x in W: print('WARN ', x)
        print(f'{len(E)} errors, {len(W)} warnings')
    sys.exit(1 if E else 0)
