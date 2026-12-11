"""Validate one agent work unit against COLLECTION-SPEC.md (collect/3).

Agents do two things: acquire artifacts (with a full search log) and read documents (HTML or PDF).
Structured sources are read by reviewed extractor code, not by agents, so this validator rejects agent
observations on anything that is not an HTML or PDF document.

Usage:
  python3 -I validate.py UNIT_DIR [--corpus ROOT] [--json]
  python3 -I validate.py find UNIT_DIR ARTIFACT_SHA256 "text to locate"   # text offsets
  python3 -I validate.py links UNIT_DIR ARTIFACT_SHA256                   # numbered links
Exit status 0 when there are no errors. Never prints excerpts.
"""
import hashlib, html, html.parser, json, os, re, sys, unicodedata, urllib.parse
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
VOC = json.load(open(os.path.join(HERE, 'vocabulary.json')))
SCHEMA = 'collect/3'
MONTHS = {}
for i, m in enumerate(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
                       'october', 'november', 'december'], 1):
    MONTHS[m] = MONTHS[m[:3]] = i
MONTHS['sept'] = 9
ZERO_WIDTH = dict.fromkeys(map(ord, '​‌‍⁠﻿­'), None)
SECRET_NAME = (r'(?:x-amz-[a-z-]+|x-goog-[a-z-]+|(?:[a-z0-9]*[_.-])?(?:apikey|api_?key|key|token|access_?token|sig|signature|'
               r'credential|secret|password|auth|session(?:id)?)(?:[_.-][a-z0-9-]*)?)')
SECRET = re.compile(r'([?&]' + SECRET_NAME + r'=)([^&#\s"\'<>]*)', re.I)
BLOCK = {'p', 'div', 'li', 'ul', 'ol', 'tr', 'td', 'th', 'table', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
         'section', 'article', 'header', 'footer', 'nav', 'dd', 'dt', 'dl', 'blockquote', 'pre', 'title', 'body',
         'head', 'html', 'main', 'aside', 'form', 'option', 'caption', 'thead', 'tbody', 'figure', 'figcaption'}
DROP = {'script', 'style', 'noscript', 'template', 'svg'}
HASH_CHUNK = 1 << 20


# ---------- normalization (spec §3.5) ----------
def unwrap(s):
    """Undo HTML escaping and up to two rounds of percent-encoding, for secret scanning."""
    s = html.unescape(str(s))
    for _ in range(2):
        s = urllib.parse.unquote(s)
    return s

def has_secret(s):
    return any(m.group(2) not in ('', 'REDACTED') for m in SECRET.finditer(unwrap(s)))

def redact(s):
    return SECRET.sub(lambda m: m.group(1) + 'REDACTED', s)

def norm(s):
    s = unicodedata.normalize('NFKC', str(s)).translate(ZERO_WIDTH)
    return re.sub(r'\s+', ' ', redact(s)).strip()

class _Doc(html.parser.HTMLParser):
    """Visible text (inline tags add nothing, block tags add a space) and the list of links."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.stack, self.links, self.cur = [], [], [], None
    def hidden(self):
        return any(self.stack)
    def handle_starttag(self, tag, attrs):
        a = dict(attrs); st = (a.get('style') or '').replace(' ', '').lower()
        hide = tag in DROP or 'hidden' in a or a.get('aria-hidden') == 'true' or 'display:none' in st
        if tag not in ('br', 'hr', 'img', 'meta', 'link', 'input'): self.stack.append(hide)
        if tag in BLOCK: self.out.append(' ')
        if tag == 'a' and not self.hidden():
            self.cur = {'href': a.get('href') or '', 'text': []}
    def handle_endtag(self, tag):
        if tag == 'a' and self.cur is not None:
            self.links.append({'href': self.cur['href'], 'text': norm(''.join(self.cur['text']))}); self.cur = None
        if self.stack and tag not in ('br', 'hr', 'img', 'meta', 'link', 'input'): self.stack.pop()
        if tag in BLOCK: self.out.append(' ')
    def handle_data(self, d):
        if not self.hidden():
            self.out.append(d)
            if self.cur is not None: self.cur['text'].append(d)

def parse_html(s):
    p = _Doc(); p.feed(s); p.close(); return norm(''.join(p.out)), p.links

def canon(v):
    return json.dumps(v, sort_keys=True, separators=(',', ':'), ensure_ascii=False)

def h20(v):
    return hashlib.sha256(canon(v).encode()).hexdigest()[:20]

def digits(s):
    return re.sub(r'\D', '', str(s))


# ---------- identifiers, dates ----------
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
    s = re.sub(r'(\d)(st|nd|rd|th)\b', r'\1', s)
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
    m = re.fullmatch(r'(\d{1,2})[ -]([a-z]+)[ -](\d{4})', s)
    if m and m[2] in MONTHS: return date(int(m[3]), MONTHS[m[2]], int(m[1])).isoformat()
    m = re.fullmatch(r'([a-z]+) (\d{4})', s)
    if m and m[1] in MONTHS: return f'{m[2]}-{MONTHS[m[1]]:02d}'
    m = re.fullmatch(r'(\d{4})', s)
    if m: return m[1]
    raise ValueError('unparseable date')

SEGMENTS = {'ein': (1, r'\d{9}'), 'naic': (1, r'\d{5}'), 'ccn': (1, r'[0-9A-Z]{6}'), 'npi': (1, None),
            'hios-plan': (1, r'\d{5}[A-Z]{2}\d{7}'), 'plan5500': (2, None), 'state-facility': (2, None),
            'system': (1, r'[a-z0-9-]+'), 'insurer-family': (1, r'[a-z0-9-]+'), 'product': (5, None),
            'network': (2, None), 'label': (3, None)}

def entity_ok(e):
    if ':' not in e: return False
    t, rest = e.split(':', 1)
    if t not in SEGMENTS: return False
    n, pat = SEGMENTS[t]; parts = rest.split(':')
    if len(parts) != n or any(p == '' for p in parts): return False
    if pat: return bool(re.fullmatch(pat, rest))
    if t == 'npi': return npi_ok(rest)
    if t == 'plan5500': return bool(re.fullmatch(r'\d{9}', parts[0]) and re.fullmatch(r'\d{3}', parts[1]))
    if t == 'label': return bool(re.fullmatch(r'[0-9a-f]{64}', parts[0]))
    if t == 'state-facility': return bool(re.fullmatch(r'[A-Z]{2}', parts[0]))
    return True


# ---------- records ----------
def load(path):
    out = []
    if not os.path.exists(path): return out
    for n, line in enumerate(open(path, encoding='utf-8'), 1):
        if line.strip():
            try: out.append((n, json.loads(line)))
            except json.JSONDecodeError: out.append((n, {'__bad__': True}))
    return out

def strings(v):
    if isinstance(v, dict):
        for k, x in v.items(): yield str(k); yield from strings(x)
    elif isinstance(v, list):
        for x in v: yield from strings(x)
    elif v is not None:
        yield str(v)

def claim_args(o, root):
    out = {}
    for r, v in (o.get('args') or {}).items():
        if v == '@artifact': out[r] = root
        elif v == '@publisher': out[r] = '@publisher'
        else: out[r] = norm(v).casefold()
    return out

def claim_qualifiers(o):
    """Preserve the qualifier dimension, typed value and normalized quoted text."""
    qualifiers = [(q.get('dimension'), q.get('value'), norm(q.get('text', '')).casefold())
                  for q in o.get('qualifiers') or []]
    return sorted(qualifiers, key=canon)

def obs_ids(o, root):
    """id: where (unit, artifact, locator, context locations). claim: what (no unit, locator or excerpt)."""
    where = {k: o.get(k) for k in ('unit', 'artifact', 'locator', 'predicate', 'polarity', 'args', 'typed', 'qualifiers', 'period')}
    where['context'] = [c.get('locator') for c in o.get('context') or []]
    what = {'artifact': root, 'predicate': o.get('predicate'), 'polarity': o.get('polarity'), 'args': claim_args(o, root),
            'typed': o.get('typed') or {},
            'qualifiers': claim_qualifiers(o),
            'period': (o.get('normalized') or {}).get('period')}
    return h20(where), h20(what)

def res_claim(r):
    lit = r.get('literal') or {}
    return h20({'type': lit.get('type'), 'value': norm(lit.get('value', '')).casefold(), 'scope': r.get('scope'),
                'entity': r.get('entity')})

def corpus_observations(root):
    """Agent observations from every acquisition and reader unit under root/collect."""
    obs = {}
    for d, dirs, files in os.walk(os.path.join(root, 'collect')):
        dirs[:] = [x for x in dirs if x != 'private']
        if 'observations.jsonl' in files:
            for _, o in load(os.path.join(d, 'observations.jsonl')):
                if 'id' in o: obs[o['id']] = o
    return obs


US = set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR '
         'PA RI SC SD TN TX UT VT VA WA WV WI WY'.split())


def _file_sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(HASH_CHUNK), b''): h.update(chunk)
    return h.hexdigest()


def registry_scan(root, wanted_ids, wanted_names):
    """Stream the registry extractor runs under root/extract/registry. A run counts only when its folder is its
    run_id, its VERIFIED.json receipt matches the bytes of RUN.json and observations.jsonl, and its code hash is
    current. (Only the orchestrator may write under extract/; the math re-verifies every run it uses.)
    Returns (records for wanted ids, {(id_kind, name): keys among legal names in counted runs},
             states covered by complete IRS files in counted runs, problems)."""
    found, keys, states, problems = {}, {}, set(), []
    base = os.path.join(root, 'extract', 'registry')
    if not os.path.isdir(base): return found, keys, states, problems
    sys.path.insert(0, os.path.join(HERE, 'extractors'))
    try:
        import common as _c
        current = _c.code_sha(os.path.join(HERE, 'extractors', 'registry.py'))
    finally:
        sys.path.pop(0)
    pat = None
    terms = [re.escape(json.dumps(i)) for i in wanted_ids] + [re.escape(json.dumps(n)[1:-1]) for _, n in wanted_names]
    if terms: pat = re.compile('|'.join(terms), re.I)
    for run_id in sorted(os.listdir(base)):
        d = os.path.join(base, run_id)
        try:
            rec = json.load(open(os.path.join(d, 'RUN.json'))); rcpt = json.load(open(os.path.join(d, 'VERIFIED.json')))
        except (OSError, ValueError) as e:
            problems.append(f'registry run {run_id}: unreadable or unverified ({type(e).__name__})'); continue
        if rec.get('run_id') != run_id or rcpt.get('run_id') != run_id:
            problems.append(f'registry run {run_id}: folder, RUN.json and receipt disagree on run_id'); continue
        if rec.get('code_sha256') != current or rcpt.get('code_sha256') != current:
            problems.append(f'registry run {run_id}: stale code; rerun and verify'); continue
        try:
            if any(_file_sha(os.path.join(d, f)) != rcpt.get('files', {}).get(f) for f in ('RUN.json', 'observations.jsonl')):
                problems.append(f'registry run {run_id}: files differ from its verification receipt'); continue
        except OSError:
            problems.append(f'registry run {run_id}: files missing'); continue
        complete = {c['artifact'] for c in rec.get('coverage') or [] if c.get('complete') is True}
        for c in rec.get('coverage') or []:
            if c.get('complete') is True and c.get('format') == 'irs_eo_bmf': states.update(c.get('states') or [])
        with open(os.path.join(d, 'observations.jsonl'), encoding='utf-8') as f:
            for line in f:
                if pat is None or not pat.search(line): continue
                try: o = json.loads(line)
                except ValueError: continue
                t = o.get('typed') or {}
                name = norm(o.get('args', {}).get('entity_text', '')).casefold()
                if o.get('id') in wanted_ids:
                    found[o['id']] = (o, o.get('artifact') in complete)
                if (t.get('id_kind'), name) in wanted_names and o.get('artifact') in complete and t.get('name_kind') == 'legal':
                    keys.setdefault((t.get('id_kind'), name), set()).add(digits(o['args'].get('id_value', '')))
    return found, keys, states, problems


# ---------- validation ----------
def validate(unit, corpus=None):
    E, W = [], []
    err = lambda where, msg: E.append(f'{where}: {msg}')
    warn = lambda where, msg: W.append(f'{where}: {msg}')
    files = {k: load(os.path.join(unit, f'{k}.jsonl')) for k in ('artifacts', 'observations', 'searches', 'resolutions')}
    for k in ('artifacts', 'searches'):
        if not os.path.exists(os.path.join(unit, f'{k}.jsonl')): err(k, 'file missing')
    for f in ('PROTOCOL.md', 'ASSIGNMENT.json'):
        if not os.path.exists(os.path.join(unit, f)): err(f, 'missing')
    try: asg = json.load(open(os.path.join(unit, 'ASSIGNMENT.json')))
    except (OSError, ValueError): asg = {}
    for k in ('unit', 'coder', 'role'):
        if k not in asg: err('ASSIGNMENT.json', f'missing {k}')
    if asg.get('role') not in ('acquire', 'first_reader', 'second_reader'): err('ASSIGNMENT.json', 'role must be acquire, first_reader or second_reader')
    for name in ('PROTOCOL.md', 'HANDOFF.md'):
        p = os.path.join(unit, name)
        if os.path.exists(p) and has_secret(open(p, encoding='utf-8', errors='replace').read()): err(name, 'unredacted key or token')
    for k, rows in files.items():
        for n, r in rows:
            w = f'{k}:{n}'
            if '__bad__' in r: err(w, 'invalid JSON'); continue
            if r.get('schema') != SCHEMA: err(w, f'schema must be {SCHEMA}')
            if any(has_secret(s) for s in strings(r)): err(w, 'unredacted key or token in a record')

    # artifacts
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
        h = hashlib.sha256(); size = 0
        with open(p, 'rb') as f:
            for chunk in iter(lambda: f.read(HASH_CHUNK), b''): h.update(chunk); size += len(chunk)
        if h.hexdigest() != a['artifact']: err(w, 'stored bytes do not hash to artifact')
        if a['bytes'] != size: err(w, 'byte count differs')
        if os.stat(p).st_mode & 0o077: err(w, 'stored file must be chmod 600')
        if a.get('derived_from') and not a.get('tool'): err(w, 'derived artifact needs tool')
    search_ids = [s.get('id') for _, s in files['searches']]
    if len(set(search_ids)) != len(search_ids): err('searches', 'duplicate search ids')
    roots = {}
    for sha in arts:
        seen, cur = set(), sha
        while True:
            seen.add(cur); x = arts[cur]
            if x.get('derived_from'):
                nxt = x['derived_from']
                if nxt not in arts or nxt in seen: err(f'artifact {sha[:12]}', 'derived_from must name another stored artifact, without cycles'); break
                cur = nxt; continue
            if x.get('via') in search_ids: roots[sha] = cur; break
            if x.get('via') in arts and x['via'] not in seen: cur = x['via']; continue
            err(f'artifact {sha[:12]}', 'provenance does not reach a search'); break
    priv = os.path.join(unit, 'private')
    if os.path.isdir(priv) and os.stat(priv).st_mode & 0o077: err('private/', 'must be chmod 700')

    def head(sha, n=1024):
        with open(os.path.join(unit, arts[sha]['path']), 'rb') as f: return f.read(n)

    def doc_kind(sha):
        b = head(sha).lstrip(b'\xef\xbb\xbf \t\r\n')
        if b.startswith(b'%PDF-'): return 'pdf'
        if b[:1] == b'<' and not b.startswith(b'<?xml'): return 'html'
        return None

    cache = {}
    def document(sha):
        """Visible text and links of an HTML artifact, or of text derived (by a tool) from a PDF or HTML root."""
        if sha in cache: return cache[sha]
        raw = open(os.path.join(unit, arts[sha]['path']), 'rb').read()
        enc = arts[sha].get('encoding') or 'utf-8'
        s = raw.decode(enc)  # strict: a file that is not UTF-8 must declare its encoding
        cache[sha] = parse_html(s) if doc_kind(sha) == 'html' else (norm(s), [])
        return cache[sha]

    def locate(where, sha, loc, ex):
        kind = loc.get('kind')
        root = roots.get(sha)
        if root is None or doc_kind(root) is None:
            err(where, 'agents may only read HTML or PDF documents; structured files are read by extractors'); return None
        if arts[sha].get('derived_from') is None and doc_kind(sha) != 'html':
            err(where, 'a PDF must be read through a derived text artifact'); return None
        try:
            text, links = document(sha)
        except (UnicodeDecodeError, LookupError):
            err(where, 'artifact is not UTF-8; declare its encoding'); return None
        if kind == 'text':
            st = int(loc.get('start', -1))
            if ex != norm(ex): err(where, 'excerpt is not in normalized form')
            if st < 0 or text[st:st + len(ex)] != ex: err(where, 'excerpt is not at its start offset'); return None
            return ex.casefold()
        if kind == 'html_link':
            i = int(loc.get('n', -1))
            if i < 0 or i >= len(links): err(where, 'no such link'); return None
            got = canon({'href': redact(links[i]['href']), 'text': links[i]['text']})
            if got != ex: err(where, 'excerpt differs from the link'); return None
            return (links[i]['text'] + ' ' + redact(links[i]['href'])).casefold()
        err(where, f'unknown locator kind {kind}')
        return None

    def found(val, pools):
        v = norm(val).casefold()
        return bool(v) and any(p and re.search(r'(?<![\w-])' + re.escape(v) + r'(?![\w-])', p) for p in pools)

    # observations: document reading only
    obs = {}
    if files['observations'] and asg.get('role') == 'acquire': err('observations', 'an acquire unit records no observations')
    for n, o in files['observations']:
        w = f'observations:{n}'
        miss = [f for f in ('id', 'claim', 'unit', 'artifact', 'locator', 'excerpt', 'predicate', 'polarity', 'args',
                            'source_kind', 'agent') if f not in o]
        if miss: err(w, f'missing {miss}'); continue
        P = VOC['predicates'].get(o['predicate'])
        if not P: err(w, 'unknown predicate'); continue
        if P['read_by'] != 'reader': err(w, 'this predicate is produced by an extractor, not by agents'); continue
        if o['unit'] != asg.get('unit'): err(w, 'unit differs from ASSIGNMENT.json')
        if o['agent'] != asg.get('coder'): err(w, 'agent differs from the assigned coder')
        if o['polarity'] not in ('affirms', 'denies'): err(w, 'polarity must be affirms or denies')
        if o['source_kind'] not in VOC['source_kinds']: err(w, 'unknown source_kind')
        if o['artifact'] not in arts: err(w, 'unknown artifact'); continue
        root = roots.get(o['artifact'], o['artifact'])
        wid, claim = obs_ids(o, root)
        if wid != o['id']: err(w, 'id does not recompute')
        if claim != o['claim']: err(w, 'claim does not recompute')
        if o['id'] in obs: err(w, 'duplicate observation id')
        obs[o['id']] = o
        pools = [locate(w, o['artifact'], o['locator'], o['excerpt'])]
        for i, c in enumerate(o.get('context') or []):
            pools.append(locate(f'{w} context {i}', o['artifact'], c.get('locator') or {}, c.get('excerpt', '')))
        if pools[0] is None: continue
        if re.search(r'\$\s?\d', o['excerpt']):
            warn(w, 'excerpt contains a dollar amount; keep the unit private and never publish it')
        roles = set(P['roles'])
        if set(o['args']) - roles: err(w, f'unknown roles {sorted(set(o["args"]) - roles)}')
        for r in P['roles']:
            v = o['args'].get(r)
            if v in (None, ''):
                if r not in P['optional']: err(w, f'required role {r} missing')
                continue
            if v == '@publisher':
                if r not in P['publisher_roles']: err(w, f'role {r} cannot be @publisher')
                continue
            if v == '@artifact':
                if r not in P['artifact_roles']: err(w, f'role {r} cannot be @artifact')
                continue
            if not found(v, pools): err(w, f'argument {r} is not a whole word sequence in the excerpt or context')
        for f in P['typed']:
            val = (o.get('typed') or {}).get(f)
            if val not in P['typed'][f]: err(w, f'typed {f} must be one of {P["typed"][f]}')
        for f in o.get('typed') or {}:
            if f not in P['typed']: err(w, f'typed field {f} not defined for this predicate')
        for q in o.get('qualifiers') or []:
            dim = q.get('dimension'); dims = VOC['qualifier_dimensions']
            if dim not in dims: err(w, 'unknown qualifier dimension')
            elif dims[dim] is not None and q.get('value') not in dims[dim]: err(w, f'qualifier {dim} value must be one of {dims[dim]}')
            if not found(q.get('text', ''), pools): err(w, 'qualifier text is not in the excerpt or context')
        per = o.get('period')
        if per is not None:
            if not isinstance(per, dict) or not per or not set(per) <= {'as_of', 'from', 'to'}: err(w, 'period uses as_of, from, to')
            else:
                for k, v in per.items():
                    if not found(v, pools): err(w, f'period.{k} is not in the excerpt or context')
                try:
                    if (o.get('normalized') or {}).get('period') != {k: norm_date(v) for k, v in per.items()}:
                        err(w, 'normalized.period missing or does not recompute')
                except ValueError: err(w, 'period date does not parse')
        elif (o.get('normalized') or {}).get('period') is not None:
            err(w, 'normalized.period without period')

    # searches and coverage witnesses
    for n, s in files['searches']:
        w = f'searches:{n}'
        miss = [f for f in ('id', 'source_kind', 'query', 'universe', 'run_at', 'outcome', 'complete') if f not in s]
        if miss: err(w, f'missing {miss}'); continue
        if s['source_kind'] not in VOC['source_kinds']: err(w, 'unknown source_kind')
        if s['outcome'] not in VOC['search_outcomes']: err(w, 'unknown outcome')
        for x in s.get('artifacts') or []:
            if x not in arts: err(w, 'lists an unknown artifact')
        if s['complete'] is not True: continue
        if s['outcome'] not in ('found', 'none'): err(w, 'only a found or none search can be complete'); continue
        wit = s.get('witness') or {}; kind = wit.get('kind')
        if kind not in VOC['coverage_witness_kinds']: err(w, 'coverage witness kind unknown'); continue
        if kind == 'all_pages':
            pages = set(wit.get('pages') or []); t = wit.get('total') or {}
            if not pages or any(p not in arts for p in pages) or t.get('artifact') not in arts: err(w, 'witness pages unknown'); continue
            pool = locate(w + ' total', t['artifact'], t.get('locator') or {}, t.get('excerpt', ''))
            val = str(t.get('value', ''))
            if not re.fullmatch(r'\d+', val) or pool is None or not found(val, [pool]): err(w, 'total value is not a whole number in the located excerpt'); continue
            if len(pages) * int(wit.get('page_size', 0)) < int(val): err(w, 'distinct pages do not cover the stated total')
        elif kind in ('listing', 'enumerated'):
            if wit.get('artifact') not in arts: err(w, 'witness artifact unknown')
            if kind == 'enumerated':
                members = wit.get('members') or []; tried = wit.get('searches') or []
                if not members or len(tried) != len(members) or any(t not in search_ids for t in tried):
                    err(w, 'every member of the enumerated universe needs its own logged search')

    # resolutions
    every = corpus_observations(corpus) if corpus else {}  # corpus: the root holding collect/ and extract/
    every.update(obs)
    if files['resolutions'] and asg.get('role') == 'acquire': err('resolutions', 'an acquire unit records no resolutions')
    pending = []
    for n, r in files['resolutions']:
        w = f'resolutions:{n}'
        lit = r.get('literal') or {}; ent = r.get('entity', ''); rule = r.get('rule')
        if rule not in VOC['resolution_rules']: err(w, 'unknown rule'); continue
        if not entity_ok(ent): err(w, 'malformed entity'); continue
        etype, key = ent.split(':', 1)
        if etype not in VOC['literal_types'].get(lit.get('type'), []): err(w, 'literal type does not fit the entity type')
        value = norm(lit.get('value', ''))
        if len(value) < 2: err(w, 'literal value is empty'); continue
        sc = r.get('scope') or {}
        if not (sc.get('party') or sc.get('artifact')): err(w, 'scope must name the party or artifact the literal comes from')
        if r.get('claim') != res_claim(r): err(w, 'claim does not recompute')
        if r.get('coder') != asg.get('coder'): err(w, 'coder differs from the assigned coder')
        if rule == 'judgment':
            ev = [every.get(i) for i in r.get('evidence') or []]
            if not ev or None in ev: err(w, 'evidence must list known observations (use --corpus for other units)'); continue
        if rule == 'key_via_registry':
            pending.append((w, r, etype, key, value))
            continue
        warn(w, 'judgment resolution: usable only when a second reader records the same claim')
    # registry resolutions: one streaming pass over the registry extractor runs
    if pending:
        ids = {i for _, r, *_ in pending for i in r.get('evidence') or []}
        names = {(etype, value.casefold()) for _, _, etype, _, value in pending}
        found, keys, states, problems = registry_scan(corpus, ids, names) if corpus else ({}, {}, set(), [])
        for p in problems: warn('registry', p)
        for w, r, etype, key, value in pending:
            st = (r.get('scope') or {}).get('state')
            if not (isinstance(st, str) and st in US): err(w, 'a registry resolution needs scope.state (a US state)'); continue
            ev = [found.get(i) for i in r.get('evidence') or []]
            if not ev or None in ev: err(w, 'evidence must list records of verified, current registry runs (use --corpus)'); continue
            match = [(o, complete) for o, complete in ev
                     if o.get('predicate') == 'registry_identifier' and (o.get('typed') or {}).get('id_kind') == etype
                     and (o.get('typed') or {}).get('name_kind') == 'legal' and (o.get('typed') or {}).get('state') == st
                     and norm(o['args'].get('entity_text', '')).casefold() == value.casefold()
                     and digits(o['args'].get('id_value', '')) == digits(key)]
            if not match: err(w, 'needs a registry legal-name record with exactly this name, key and state'); continue
            if not any(c for _, c in match): err(w, 'registry artifact is not a complete universe; use judgment'); continue
            if etype == 'ein' and not US <= states: err(w, f'IRS files cover {len(US & states)} of {len(US)} states; uniqueness needs the national files'); continue
            ks = keys.get((etype, value.casefold()), set())
            if ks != {digits(key)}: err(w, f'name maps to {len(ks)} keys in complete registries; use judgment')
    if files['observations']:
        warn('observations', f'{len(obs)} reader observations: usable only where a second reader records the same claim')
    return E, W, {k: len(v) for k, v in files.items()}


def _unit_store(unit):
    return {a['artifact']: a for _, a in load(os.path.join(unit, 'artifacts.jsonl'))}

if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd in ('find', 'links'):
        unit, sha = sys.argv[2], sys.argv[3]; a = _unit_store(unit)[sha]
        s = open(os.path.join(unit, a['path']), 'rb').read().decode(a.get('encoding') or 'utf-8')
        text, links = parse_html(s) if s.lstrip('\ufeff \t\r\n').startswith('<') else (norm(s), [])
        if cmd == 'find':
            q = norm(sys.argv[4]); print(json.dumps({'excerpt': q, 'starts': [m.start() for m in re.finditer(re.escape(q), text)]}))
        else:
            for i, l in enumerate(links): print(i, json.dumps({'href': redact(l['href']), 'text': l['text']}, ensure_ascii=False))
        sys.exit(0)
    corpus = sys.argv[sys.argv.index('--corpus') + 1] if '--corpus' in sys.argv else None
    E, W, counts = validate(cmd, corpus)
    if '--json' in sys.argv:
        print(json.dumps({'counts': counts, 'errors': E, 'warnings': W}, indent=1))
    else:
        print('records:', counts)
        for x in E: print('ERROR', x)
        for x in W: print('WARN ', x)
        print(f'{len(E)} errors, {len(W)} warnings')
    sys.exit(1 if E else 0)
