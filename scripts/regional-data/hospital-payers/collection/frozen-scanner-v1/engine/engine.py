"""Constraint engine for COLLECTION-SPEC.md §5 (see DESIGN.md).

  python3 -I engine.py --corpus ROOT --targets targets.jsonl --dates target-dates.jsonl --out OUT_DIR [--verify]

Reads only the corpus. Never reads or writes amounts. Two modes per label:
  strict     the spec's rules as written
  bound      optimistic: every agreed claim counts as published by its controller, names resolve by exact text
             when no unique resolution exists, and every dated or undated record is valid at t. Its removals are a
             superset of strict's: it says what the current evidence could at most remove.

Soundness principle: adding a candidate is always sound; removing one, or removing ⊥, needs a rule (R1–R8) whose
inputs are all hard. Every removal path below requires bound entities, never bare text (strict mode).
"""
import argparse, datetime as dt, glob, hashlib, json, os, re, subprocess, sys
from dataclasses import dataclass, field
from urllib.parse import unquote, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC = os.path.dirname(HERE)
sys.path.insert(0, SPEC)
import validate as V  # noqa: E402

BOTTOM = '⊥'
FACTORS = (0.5, 1.0, 2.0)
FAMILY_NAMES = {'independence': r'\b(INDEPENDENCE|KEYSTONE|QCC|PERSONAL CHOICE)\b', 'amerihealth': r'\bAMERIHEALTH\b'}
# Index bucket folder -> insurer family. Used only to ADD candidates (adding is always sound; ⊥ covers the rest).
INDEX_FAMILY = {'qcc': 'independence', 'khpe': 'independence', 'iac': 'independence',
                'ahpa': 'amerihealth', 'ahnj': 'amerihealth', 'ahnjhmo': 'amerihealth'}
INDEX_URL = re.compile(r'^https://storage\.googleapis\.com/ihg-dart-edw-mrf-prod-public/([a-z]+)/(\d{4}-\d{2}-\d{2})_')
# Host -> family, used only to decide which family's candidate list a document's names JOIN (adding is sound),
# and in bound mode as the optimistic publisher. Never used for authority in strict mode.
HOST_FAMILY = {'www.ibx.com': 'independence', 'www.amerihealth.com': 'amerihealth'}
CONTROLLER_PARTY = {'insurer': 'family', 'insurer_or_regulator': 'family', 'reporting_entity': 'family',
                    'labelling_party': 'system', 'either_party': 'either'}
# Literal type for publisher-register resolutions (draft 3.2). Accepted resolutions of this type ARE the register.
REGISTER_LITERAL = 'publisher_prefix'
MEMBERSHIP_PREDICATES = ('group_lists_pair',)
OWNING_RELATIONS = {'owns', 'operates', 'campus_of', 'subsidiary_of'}   # affiliation relations that make the parent a labelling party


# ---------- evidence ----------
@dataclass
class Rec:
    kind: str                 # 'reader' (agreed claim) or 'extractor'
    predicate: str
    polarity: str
    args: dict
    typed: dict
    qualifiers: list
    period: dict | None       # normalized period
    url: str | None           # root artifact URL
    ids: list                 # supporting record ids (unit/id)
    root: str | None = None   # root artifact sha256 (joins document_date to the document's other claims)
    excerpt: str = ''         # the quoted excerpt (document_date checks the cue sits right before the date)
    raw_period: dict | None = None


@dataclass
class Res:
    literal_type: str
    value: str                # casefolded normalized literal
    scope: dict
    entity: str
    rule: str
    ids: list = field(default_factory=list)
    raw: str = ''             # normalized literal, case kept (URL paths are case-sensitive)
    evidence: set = field(default_factory=set)   # observation ids cited by any reader of this claim
    raws: set = field(default_factory=set)       # case-kept literals across readers (must be one for prefixes)


@dataclass
class Evidence:
    records: list = field(default_factory=list)
    resolutions: list = field(default_factory=list)
    register: list = field(default_factory=list)          # (scheme, host, path segments, party entity)
    index_plans: dict = field(default_factory=dict)       # family -> set of plan keys
    index_files: dict = field(default_factory=dict)       # family -> set of file URLs
    index_dates: dict = field(default_factory=dict)       # family -> list of (retrieved date, filename date, complete)
    unmapped_indexes: set = field(default_factory=set)
    admin_leads: dict = field(default_factory=dict)       # family -> set of administrator name texts
    artifact_urls: dict = field(default_factory=dict)     # root artifact sha256 -> requested URL (the link a poster published)
    doc_dates: dict = field(default_factory=dict)         # root artifact sha256 -> agreed document dates (as_of strings)
    membership_records: int = 0
    hosp_ids: dict = field(default_factory=dict)          # hospital file sha256 -> identifiers it publishes about itself
    rate_scans: dict = field(default_factory=dict)        # rate file sha256 -> scan coverage
    rate_versions: dict = field(default_factory=dict)     # rate_key(URL) -> {(sha256, retrieved date)}: every capture of it
    rate_groups: dict = field(default_factory=dict)       # rate file sha256 -> {(ein, npi)} of matching groups
    leads: int = 0
    runs_used: dict = field(default_factory=dict)         # run dir -> RUN.json sha256
    inputs: dict = field(default_factory=dict)            # relpath -> sha256 of every input file read
    problems: list = field(default_factory=list)


def nkey(s):
    return V.norm(s).casefold()


def sha_file(p):
    h = hashlib.sha256()
    with open(p, 'rb') as fh:
        for c in iter(lambda: fh.read(1 << 20), b''):
            h.update(c)
    return h.hexdigest()


# ---------- loading ----------
def independent(rows):
    """Two records from different units by different coders (both blind readers)."""
    return any(a[0] != b[0] and a[1] != b[1] for i, a in enumerate(rows) for b in rows[i + 1:])


def load_units(root):
    units = []
    for a in sorted(glob.glob(os.path.join(root, 'collect', '*', '*', 'ASSIGNMENT.json'))):
        d = os.path.dirname(a)
        units.append((d, json.load(open(a))))
    return units


def receipt_ok(run_dir):
    """Receipt matches the bytes. Does NOT check that the code hash is current; use --verify for that."""
    try:
        rc = json.load(open(os.path.join(run_dir, 'VERIFIED.json'))); rec = json.load(open(os.path.join(run_dir, 'RUN.json')))
    except (OSError, ValueError):
        return False, 'no readable receipt'
    if rec.get('run_id') != os.path.basename(run_dir) or rc.get('run_id') != rec.get('run_id'):
        return False, 'run_id mismatch'
    for f in ('RUN.json', 'observations.jsonl'):
        if sha_file(os.path.join(run_dir, f)) != (rc.get('files') or {}).get(f):
            return False, f'{f} differs from receipt'
    return True, 'receipt matches (code hash not rechecked)'


def verify_run(root, run_dir):
    name = os.path.basename(os.path.dirname(run_dir))
    if name in ('form5500', 'registry', 'membership'):
        cmd = [sys.executable, '-I', os.path.join(SPEC, 'extractors', 'extract.py'), 'verify', '--corpus', root, run_dir]
    elif os.path.exists(os.path.join(root, 'scripts', f'{name}.py')):
        cmd = [sys.executable, '-I', os.path.join(root, 'scripts', f'{name}.py'), '--corpus', root, 'verify', run_dir]
    else:
        return False, 'no verifier'
    p = subprocess.run(cmd, capture_output=True, text=True)
    return p.returncode == 0, ('verified by rerun' if p.returncode == 0 else (p.stdout + p.stderr).strip()[-200:])


SHARED_HOSTS = {'storage.googleapis.com', 's3.amazonaws.com', 'sites.google.com', 'drive.google.com', 'docs.google.com',
                'github.com', 'raw.githubusercontent.com', 'dropbox.com', 'www.dropbox.com', 'box.com'}
SHARED_SUFFIXES = ('.s3.amazonaws.com', '.blob.core.windows.net', '.cloudfront.net', '.github.io', '.azureedge.net',
                   '.googleusercontent.com', '.amazonaws.com', '.herokuapp.com', '.netlify.app', '.vercel.app')
DOC_CUES = {'updated', 'last updated', 'updated on', 'page last updated', 'published', 'published on', 'date published',
            'posted', 'posted on', 'last modified', 'modified', 'revised', 'last revised'}


def shared_host(host):
    return host in SHARED_HOSTS or host.endswith(SHARED_SUFFIXES)


UNRESERVED = set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~')
PATH_ENCODE = set('"<>`{}')   # with controls, space and non-ASCII: what a URL parser percent-encodes in a path


def canon_segment(seg):
    """One path segment in a canonical form that changes no resource: percent escapes get upper-case hex
    (RFC 3986 6.2.2.1), escapes of unreserved characters are decoded (6.2.2.2), and characters that cannot appear in
    a URL are encoded as a URL parser does when a link is followed (WHATWG path percent-encode set), so an href with
    a literal space equals the %20 URL a browser requests. Reserved characters stay exactly as written."""
    seg = re.sub(r'%([0-9A-Fa-f]{2})', lambda m: chr(int(m[1], 16)) if chr(int(m[1], 16)) in UNRESERVED
                 else '%' + m[1].upper(), seg)
    return ''.join(c if 0x20 < ord(c) < 0x7f and c not in PATH_ENCODE else ''.join('%%%02X' % b for b in c.encode())
                   for c in seg)


def clean_url(url):
    """(host, canonical path segments) of an https URL, or None if it has a port, userinfo or dot segments
    (including encoded dots)."""
    try:
        u = urlsplit(url or '')
        port = u.port
    except ValueError:
        return None
    if u.scheme != 'https' or not u.hostname or port is not None or u.username or u.password or '@' in u.netloc:
        return None
    segs = [canon_segment(x) for x in u.path.split('/') if x]
    if any(x in ('.', '..') for x in segs):
        return None
    return u.hostname, tuple(segs)


SIGNATURE_PARAMS = {'expires', 'signature', 'key-pair-id', 'policy', 'googleaccessid',          # CloudFront, GCS v2
                    'sv', 'ss', 'srt', 'sp', 'se', 'st', 'spr', 'sig', 'sr', 'si', 'sdd',            # Azure SAS
                    'skoid', 'sktid', 'skt', 'ske', 'sks', 'skv'}


def rate_key(url):
    """Identity of a rate file URL: (host, canonical path segments, empty ones kept, and the query without access
    signatures). Only signature parameters are dropped, so download?file=a and download?file=b stay distinct."""
    k = clean_url(url)
    if not k:
        return None
    u = urlsplit(url)
    segs = tuple(canon_segment(x) for x in u.path.split('/')[1:])
    q = []
    for part in u.query.split('&'):
        a, eq, b = part.partition('=')
        name = unquote(a).lower()
        if part and not (name in SIGNATURE_PARAMS or name.startswith(('x-goog-', 'x-amz-'))):
            q.append((canon_segment(a), eq, canon_segment(b)))
    q = tuple(sorted(q))
    return k[0], segs, q


def parse_prefix(text):
    """A publisher prefix: https://host[/path], no query or fragment; a bare host means https://host/."""
    t = (text or '').strip()
    if '://' not in t:
        t = 'https://' + t
    try:
        u = urlsplit(t)
    except ValueError:
        return None
    if u.query or u.fragment:
        return None
    return clean_url(t)


def under(key, prefix):
    return key[0] == prefix[0] and key[1][:len(prefix[1])] == prefix[1]


def build_register(resolutions, by_obs_id=None):
    """Publisher register from accepted publisher_prefix resolutions (judgment: two blind readers, identical literal).
    Each needs an agreed publishes_at observation among its evidence, and either
      root:      the prefix is a whole host that is not a shared host, the observation is on that host, its location is
                 that host or a parent domain of it, and its quoted party resolves to the same entity (assumption A-site:
                 a site's own statement of who runs it is true); or
      delegated: the observation's location is exactly the prefix, its party is @publisher, and it is published under a
                 prefix the register already gives to the same party.
    A prefix nested under another party's prefix is dropped, as is a prefix claimed by two parties (repeated to a
    fixpoint, so nothing delegated from a dropped entry survives). Entries are not time-limited (stated limitation)."""
    by_obs_id = by_obs_id or {}
    bad, cands = [], []
    for r in resolutions:
        if r.literal_type != REGISTER_LITERAL:
            continue
        key = parse_prefix(r.raw) if r.rule == 'judgment' and len(r.raws or {r.raw}) == 1 and '://' in r.raw else None
        if key is None:
            bad.append(f'publisher prefix {r.raw!r}: not a plain https prefix agreed letter for letter in a judgment resolution; not used')
            continue
        if not key[1] and shared_host(key[0]):
            bad.append(f'publisher prefix {r.raw!r}: a whole shared host; only a path under it can be registered'); continue
        evid = [by_obs_id[i] for i in sorted(r.evidence) if i in by_obs_id]
        evid = [e for e in evid if e.predicate == 'publishes_at' and e.polarity == 'affirms' and parse_prefix(e.args.get('location'))]
        cands.append((key, r, evid))
    excluded = set()
    while True:
        reg = {}
        changed = True
        while changed:
            changed = False
            cur = [('https', h, list(sg), party) for (h, sg), party in reg.items()]
            for key, r, evid in cands:
                if (key, r.entity) in excluded or reg.get(key) == r.entity:
                    continue
                for e in evid:
                    where = clean_url(e.url)
                    if where is None:
                        continue
                    party_arg = e.args.get('party', '')
                    loc = parse_prefix(e.args.get('location'))
                    # root: the page is on the host and quotes that host or a parent domain (its DNS owner controls subdomains)
                    root_ok = (not key[1] and where[0] == key[0] and not loc[1] and (loc[0] == key[0] or key[0].endswith('.' + loc[0]))
                               and party_arg != '@publisher'
                               and any(x.entity == r.entity and x.value == nkey(party_arg) and x.literal_type in ('organization', 'facility')
                                       for x in resolutions))
                    pub = publisher(Rec('reader', '', '', {}, {}, [], None, e.url, []), Evidence(register=cur), 'strict')
                    deleg_ok = party_arg == '@publisher' and pub == r.entity and loc == key   # delegation: the exact prefix
                    if root_ok or deleg_ok:
                        if key in reg and reg[key] != r.entity:
                            excluded |= {(key, reg[key]), (key, r.entity)}
                        else:
                            reg[key] = r.entity; changed = True
                        break
        new = set()
        for k1, p1 in reg.items():
            for k2, p2 in reg.items():
                if k1 != k2 and p1 != p2 and under(k1, k2):
                    new.add((k1, p1))
        if not new - excluded:
            break
        excluded |= new
    for (key, party) in sorted(excluded):
        bad.append(f'publisher prefix https://{key[0]}/{"/".join(key[1])} for {party}: conflicts with another party; not used')
    for key, r, evid in cands:
        if key not in reg and (key, r.entity) not in excluded:
            bad.append(f'publisher prefix {r.raw!r}: no anchored publishes_at evidence; not used')
    return [('https', h, list(sg), party) for (h, sg), party in sorted(reg.items())], bad


def index_info(url):
    m = INDEX_URL.match(url or '')
    if not m:
        return None, None, None
    return m.group(1), INDEX_FAMILY.get(m.group(1)), dt.date.fromisoformat(m.group(2))


def load(root, verify=False):
    ev = Evidence()
    arts = {}
    for f in sorted(glob.glob(os.path.join(root, 'collect', '*', '*', 'artifacts.jsonl'))):
        ev.inputs[os.path.relpath(f, root)] = sha_file(f)
        for _, a in V.load(f):
            arts.setdefault(a.get('artifact'), a)
            if a.get('artifact') and not a.get('derived_from'):   # every capture of every URL; a derived file has its container's URL
                for u in set(a.get('urls') or []) | {a.get('url'), a.get('final_url')} - {None}:
                    k = rate_key(u)
                    if k:
                        ev.rate_versions.setdefault(k, set()).add((a['artifact'], (a.get('retrieved_at') or '')[:10] or None))
    ev.artifact_urls = {sha: a.get('url') or a.get('final_url') for sha, a in arts.items() if sha and not a.get('derived_from')}

    def root_art(sha):
        a, seen = arts.get(sha), set()
        while a and a.get('derived_from') and a['artifact'] not in seen:
            seen.add(a['artifact']); a = arts.get(a['derived_from'])
        return a or {}

    def root_url(sha):
        a = root_art(sha)
        return a.get('final_url') or a.get('url')

    # reader units: only clean, blind reader units count
    claims, res_claims = {}, {}
    for d, asg in load_units(root):
        if asg.get('role') not in ('first_reader', 'second_reader') or asg.get('blind') is not True:
            continue
        E, _, _ = V.validate(d, root)
        if E:
            ev.problems.append(f'{os.path.relpath(d, root)}: {len(E)} validator errors; unit not used'); continue
        for f in ('observations.jsonl', 'resolutions.jsonl'):
            if os.path.exists(os.path.join(d, f)):
                ev.inputs[os.path.relpath(os.path.join(d, f), root)] = sha_file(os.path.join(d, f))
        for _, o in V.load(os.path.join(d, 'observations.jsonl')):
            claims.setdefault(o['claim'], []).append((d, asg.get('coder'), o))
        for _, r in V.load(os.path.join(d, 'resolutions.jsonl')):
            res_claims.setdefault((r.get('rule'), r.get('claim')), []).append((d, asg.get('coder'), r))
    for claim, rows in sorted(claims.items()):
        o = rows[0][2]
        if not independent(rows):
            ev.leads += 1; continue
        ev.records.append(Rec('reader', o['predicate'], o['polarity'], o['args'], o.get('typed') or {}, o.get('qualifiers') or [],
                              (o.get('normalized') or {}).get('period'), root_url(o['artifact']),
                              sorted(f'{os.path.relpath(u, root)}/{x["id"]}' for u, _, x in rows),
                              root_art(o['artifact']).get('artifact'), o.get('excerpt') or '', o.get('period')))
    for (rule, claim), rows in sorted(res_claims.items()):
        r = rows[0][2]
        # key_via_registry rows passed the validator's full registry rule in a clean unit; judgment needs a blind pair
        if rule == 'key_via_registry' or (rule == 'judgment' and independent(rows)):
            lit = r.get('literal') or {}
            ev.resolutions.append(Res(lit.get('type'), nkey(lit.get('value', '')), r.get('scope') or {}, r.get('entity'), rule,
                                      sorted(f'{os.path.relpath(u, root)}/{x["id"]}' for u, _, x in rows), V.norm(lit.get('value', '')),
                                      {i for _, _, x in rows for i in x.get('evidence') or []},
                                      {V.norm((x.get('literal') or {}).get('value', '')) for _, _, x in rows}))
    for rec in ev.records:
        if rec.predicate == 'document_date' and document_date_ok(rec):
            ev.doc_dates.setdefault(rec.root, []).append(rec.period['as_of'])
    by_obs_id = {i.rsplit('/', 1)[1]: rec for rec in ev.records for i in rec.ids}
    ev.register, bad = build_register(ev.resolutions, by_obs_id)
    ev.problems += bad

    # extractor runs
    for run_dir in sorted(glob.glob(os.path.join(root, 'extract', '*', '*'))):
        ok, why = verify_run(root, run_dir) if verify else receipt_ok(run_dir)
        if not ok:
            ev.problems.append(f'{os.path.relpath(run_dir, root)}: {why}; run not used'); continue
        ev.runs_used[os.path.relpath(run_dir, root)] = {'run_json_sha256': sha_file(os.path.join(run_dir, 'RUN.json')), 'check': why}
        run = json.load(open(os.path.join(run_dir, 'RUN.json')))
        name = run['extractor']
        fam_of, bucket_of = {}, {}
        if name == 'tic_index':
            for c in run.get('coverage') or []:
                a = arts.get(c['artifact']) or {}
                bucket, fam, fdate = index_info(a.get('final_url') or a.get('url'))
                if fam is None:
                    ev.unmapped_indexes.add(c['artifact']); continue
                fam_of[c['artifact']], bucket_of[c['artifact']] = fam, bucket
                ev.index_dates.setdefault(fam, []).append((dt.date.fromisoformat(a['retrieved_at'][:10]), fdate, c.get('complete') is True))
        if name == 'membership':
            rerun = bool(verify)    # R4 removes only on a run reproduced byte for byte by this engine run
            for c in run.get('coverage') or []:
                if c.get('format') == 'hospital_csv':
                    ev.hosp_ids[c['artifact']] = {'npi': set(c['npis']), 'npi_complete': c['npis_complete'] is True,
                                                  'ein': c.get('ein'), 'ein_url': c.get('ein_url'),
                                                  'targets': run.get('targets') or {}, 'verified': rerun}
                elif c.get('format') == 'tic_in_network':
                    ev.rate_scans[c['artifact']] = {'complete': c['complete'] is True, 'reasons': c.get('reasons') or [],
                                                    'updated': c.get('last_updated_on_date'),
                                                    'targets': run.get('targets') or {}, 'verified': rerun}
        wanted = {'tic_index': ('"index_lists_plan"', '"plan_links_file"'), 'form5500': ('"plan_service_provider"',)}.get(name, ())
        wanted = wanted + tuple(f'"{p}"' for p in MEMBERSHIP_PREDICATES)
        with open(os.path.join(run_dir, 'observations.jsonl'), encoding='utf-8') as f:
            for line in f:
                if not any(w in line for w in wanted):
                    continue
                o = json.loads(line); a = o['args']; pred = o['predicate']
                if pred in MEMBERSHIP_PREDICATES:
                    if name == 'membership':
                        ev.rate_groups.setdefault(o['artifact'], set()).add((a.get('ein') or '', a.get('npi') or ''))
                        ev.membership_records += 1
                    continue
                if pred in ('index_lists_plan', 'plan_links_file'):
                    fam = fam_of.get(o['artifact'])
                    if fam is None:
                        continue
                    if pred == 'index_lists_plan':
                        key = f"{bucket_of[o['artifact']]}|{a.get('plan_id_type')}:{a.get('plan_id')}|{a.get('market_type')}|{a.get('plan_name')}"
                        ev.index_plans.setdefault(fam, set()).add(key)
                    else:
                        ev.index_files.setdefault(fam, set()).add(a.get('file_url'))
                elif pred == 'plan_service_provider':
                    n = a.get('provider_name') or ''
                    for fam, pat in FAMILY_NAMES.items():
                        if re.search(pat, n) and re.search(r'ADMIN', n):
                            ev.admin_leads.setdefault(fam, set()).add(n)
    return ev


# ---------- time ----------
def date_bounds(s):
    """Earliest and latest day a YYYY, YYYY-MM or YYYY-MM-DD string can denote."""
    if len(s) == 4:
        return dt.date(int(s), 1, 1), dt.date(int(s), 12, 31)
    if len(s) == 7:
        y, m = map(int, s.split('-'))
        return dt.date(y, m, 1), dt.date(y + m // 12, m % 12 + 1, 1) - dt.timedelta(days=1)
    d = dt.date.fromisoformat(s)
    return d, d


def interval(period, predicate, factor):
    """Days at which the record certainly holds, or None if undated. Sound for coarse dates: the window is the
    intersection over every day the coarse date could denote, so it may be empty (lo > hi).
    from..to: holds from the latest possible start to the earliest possible end. A lone date (as_of, or only one of
    from/to) is a point: [latest possible day - back, earliest possible day + forward]."""
    if not period:
        return None
    P = V.VOC['predicates'][predicate]
    back = dt.timedelta(days=P['persist_back_days'] * factor); fwd = dt.timedelta(days=P['persist_forward_days'] * factor)
    f, t, a = period.get('from'), period.get('to'), period.get('as_of')
    lo_day = date_bounds(f)[1] if f else date_bounds(a or t)[1]
    hi_day = date_bounds(t)[0] if t else date_bounds(a or f)[0]
    return lo_day - back, hi_day + fwd


def valid_at(rec, t, factor):
    iv = interval(rec.period, rec.predicate, factor)
    return iv is not None and iv[0] <= t <= iv[1]


def overlaps(a, b):
    ia, ib = interval(a.period, a.predicate, 0), interval(b.period, b.predicate, 0)
    if ia is None or ib is None or ia[0] > ia[1] or ib[0] > ib[1]:
        return False
    return max(ia[0], ib[0]) <= min(ia[1], ib[1])


# ---------- authority and names ----------
def publisher(rec, ev, mode):
    """Party that published rec. Strict: longest register prefix with exact scheme and host and whole path segments.
    Bound: the host's family if known, else the host itself."""
    u = urlsplit(rec.url or '')
    if mode == 'bound':
        fam = HOST_FAMILY.get(u.hostname)
        return f'insurer-family:{fam}' if fam else (f'host:{u.hostname}' if u.hostname else None)
    where = clean_url(rec.url)
    if where is None:
        return None
    host, segs = where
    best = None
    for scheme, rhost, psegs, party in ev.register:
        if host == rhost and list(segs[:len(psegs)]) == list(psegs) and (best is None or len(psegs) > best[0]):
            best = (len(psegs), party)
    return best[1] if best else None


TYPES = {'product': ('product', 'network'), 'network': ('network',), 'facility': ('facility',), 'organization': ('organization',)}


def bind(text, kind, parties, rec, ev, mode):
    """Entity for a name, or None. '@publisher' is the record's publisher. Strict: exactly one entity among accepted
    resolutions of this literal type, whose scope party is one of `parties`. Bound: exactly one entity of this type
    under any scope, else the text itself ('text:...')."""
    if text == '@publisher':
        return publisher(rec, ev, mode)
    k = nkey(text)
    types = TYPES[kind]
    hits = {r.entity for r in ev.resolutions if r.value == k and r.literal_type in types
            and (mode == 'bound' or r.scope.get('party') in parties)}
    if len(hits) == 1:
        return next(iter(hits))
    return ('text:' + k) if mode == 'bound' else None


def hospital_names(label):
    return {nkey(x) for x in label['hospital'].split('|') if x.strip()}


def label_parties(label, ev, mode, factor):
    """The label's facility entity and the set of parties that may define it (the facility and its parent systems).
    Strict: the facility is a resolution of a hospital name scoped to the hospital's own file; systems come from hard
    affiliation records published by the parent itself. The register's publisher of the URL the exact hospital file
    (same SHA-256) was retrieved from is also a labelling party: it posts the label."""
    names = hospital_names(label)
    if mode == 'bound':
        fac = {r.entity for r in ev.resolutions if r.literal_type == 'facility' and r.value in names}
        facility = next(iter(fac)) if len(fac) == 1 else None
        systems = {'text:' + n for n in names} | ({facility} if facility else set())
        for r in ev.records:
            if r.predicate == 'affiliation' and nkey(r.args.get('child', '')) in names:
                systems.add(bind(r.args.get('parent', ''), 'organization', (), r, ev, 'bound'))
        return facility, {s for s in systems if s}
    # every name the file gives must resolve, all to one entity; a file naming an unresolved second site has no facility
    per_name = {n: {r.entity for r in ev.resolutions if r.literal_type == 'facility' and r.value == n
                    and r.scope.get('artifact') == label['hospital_sha256']} for n in names}
    fac = set().union(*per_name.values()) if names else set()
    facility = next(iter(fac)) if len(fac) == 1 and all(per_name.values()) else None
    systems = {facility} if facility else set()
    # the party that posts the label: the register's publisher of the URL the exact hospital file (same SHA-256) came from
    file_url = ev.artifact_urls.get(label['hospital_sha256'])
    poster = publisher(Rec('reader', '', '', {}, {}, [], None, file_url, []), ev, 'strict') if file_url else None
    if poster:
        systems.add(poster)
    if facility:
        for r in ev.records:
            if r.predicate != 'affiliation' or r.polarity != 'affirms' or r.qualifiers or not valid_at(r, label['t'], factor):
                continue
            if r.typed.get('relation') not in OWNING_RELATIONS:
                continue
            pub = publisher(r, ev, 'strict')
            if pub is None:
                continue
            # names in the parent's page are resolved in the parent's usage (scope.party = the publisher)
            child = bind(r.args.get('child', ''), 'facility', (pub,), r, ev, 'strict')
            parent = bind(r.args.get('parent', ''), 'organization', (pub,), r, ev, 'strict')
            if child == facility and parent == pub:
                systems.add(parent)
    return facility, systems


def hard(rec, label, systems, ev, mode, factor):
    """(is_hard, reason) for using rec against label."""
    if mode == 'bound':
        return True, 'assumed'
    need = CONTROLLER_PARTY.get(V.VOC['predicates'].get(rec.predicate, {}).get('controller'))
    if need is None:
        return False, 'predicate does not constrain labels'
    party = publisher(rec, ev, 'strict')
    if party is None:
        return False, 'publisher not in register'
    if need == 'family' and party != label['family_entity']:
        return False, 'publisher is not the label insurer'
    if need == 'system' and party not in systems:
        return False, 'publisher is not the labelling party'
    if need == 'either' and party != label['family_entity'] and party not in systems:
        return False, 'publisher is neither party'
    if rec.qualifiers:
        return False, 'qualified; label scope unknown'
    if rec.period:
        windows = [interval(rec.period, rec.predicate, factor)]
    else:
        # an undated statement holds as of its document's agreed date; with several dates it must hold for every one
        windows = [interval({'as_of': d}, rec.predicate, factor) for d in ev.doc_dates.get(rec.root, [])]
    if not windows:
        return False, 'undated'
    if not all(lo <= label['t'] <= hi for lo, hi in windows):
        return False, 'not valid at t'
    return True, 'hard'


def label_matches(rec, label):
    """The record names exactly this posted label: payer text and plan text both equal (normalized, case-folded)."""
    return nkey(rec.args.get('payer_text', '')) == nkey(label['payer_text']) and nkey(rec.args.get('label_text', '')) == nkey(label['plan_text'])


def stated_span(rec):
    """Earliest and latest day the record's stated period can touch (no persistence)."""
    p = rec.period or {}
    days = [d for k in ('from', 'as_of', 'to') if p.get(k) for d in date_bounds(p[k])]
    return min(days), max(days)


def document_date_ok(rec):
    """An agreed document_date counts only if it is about the document itself, its cue is a document-date word, and the
    cue is printed immediately before the quoted date in the excerpt."""
    if rec.polarity != 'affirms' or rec.args.get('document') != '@artifact' or not rec.root:
        return False
    if not (rec.period and rec.period.get('as_of') and rec.raw_period and rec.raw_period.get('as_of')):
        return False
    cue = nkey(rec.args.get('cue', ''))
    if cue not in DOC_CUES:
        return False
    pat = re.escape(cue) + r'\s*(?:on\s+|:\s*|-\s*|–\s*)?' + re.escape(nkey(rec.raw_period['as_of']))
    return re.search(r'(?:^|\W)' + pat + r'(?:$|\W)', nkey(rec.excerpt)) is not None


def record_family(rec):
    """Which family's candidate list a document's names join. Unknown hosts join every family (adding is sound)."""
    return HOST_FAMILY.get(urlsplit(rec.url or '').hostname)


def same_network(candidate, net):
    return candidate == net or (net.startswith('text:') and nkey(candidate) == net[5:])


# ---------- evaluation ----------
def membership(label, ev, mode, factor, files):
    """R4 and R5 over the label's collected files (MEMBERSHIP.md). Returns (summary, blocks).
    Billing identifiers come from the label's own hospital file: type 2 NPIs from its header, the EIN from its CMS
    file name. Strict mode uses the EIN only when the register gives the URL that name came from to a party.
    A file URL may have several captures (versions). It is removed only when every capture valid at t was scanned
    completely, by a run this engine reproduced, covering the identifiers, and none lists the EIN (any NPI) or any
    of the NPIs (any tax ID); and at least one capture is valid at t. Any other capture state keeps the file."""
    blocks = {}

    def block(why, n=1):
        blocks[why] = blocks.get(why, 0) + n
    ids = ev.hosp_ids.get(label['hospital_sha256'])
    out = {'collected': len(files), 'removed_R4': 0, 'witnesses_R5': 0, 'remaining': len(files), 'stays': {},
           'remaining_files': None, 'witness_files': []}
    if not ids:
        block('R4/R5: no membership run read this hospital file'); return out, blocks
    ein, npis = ids['ein'], ids['npi']
    if mode == 'strict' and ein:
        url = ids.get('ein_url')
        if not (url and publisher(Rec('reader', '', '', {}, {}, [], None, url, []), ev, 'strict')):
            ein = None; block('R4/R5: hospital file URL not in the publisher register (its file-name EIN is a lead)')
    can_remove = bool(ein) and bool(npis) and ids['npi_complete'] and ids.get('verified', False)
    if not ein:
        block('R4: no usable EIN')
    elif not (npis and ids['npi_complete']):
        block('R4: header NPIs missing or partly unreadable')
    elif not ids.get('verified', False):
        block('R4: membership run checked by receipt only (engine run without --verify)')
    P = V.VOC['predicates']['group_lists_pair']
    back, fwd = dt.timedelta(days=P['persist_back_days'] * factor), dt.timedelta(days=P['persist_forward_days'] * factor)

    def capture(sha, retrieved):
        """State of one capture at t: (state, scan)."""
        scan = ev.rate_scans.get(sha)
        if scan is None:
            return 'not scanned'
        if not retrieved:
            return 'no retrieval date'
        r = dt.date.fromisoformat(retrieved)
        lo = dt.date.fromisoformat(scan['updated']) if scan['updated'] else r
        if not (r - dt.timedelta(days=P['persist_back_days']) <= lo <= r):
            lo = r   # a declared date over one persistence period before retrieval (or after it) is a stale header, not used
        if not (lo - back <= label['t'] <= r + fwd):
            return 'not valid at t'
        if not scan['complete']:
            return 'scan incomplete'
        if not ({ein} - {None} <= set(scan['targets'].get('ein', ())) and npis <= set(scan['targets'].get('npi', ()))):
            return 'scan did not cover these identifiers'
        groups = ev.rate_groups.get(sha, set())
        if ein and any(e == ein and n in npis for e, n in groups):
            return 'witness'
        if any((ein and e == ein) or n in npis for e, n in groups):
            return 'lists the hospital, no billing pair'
        if not scan.get('verified', False):
            return 'absent, run not reproduced'
        return 'absent'

    remaining, witnesses = [], []
    order = ('witness', 'lists the hospital, no billing pair', 'not scanned', 'no retrieval date', 'scan incomplete',
             'scan did not cover these identifiers', 'absent, run not reproduced')
    for key in sorted(files):
        states = {capture(sha, r) for sha, r in ev.rate_versions.get(key, ())} or {'not collected'}
        valid = states - {'not valid at t'}
        why = next((w for w in order if w in valid), None)
        if why is None:
            why = 'file not valid at t' if not valid else ('absent' if valid == {'absent'} else 'not collected')
        if why == 'witness':
            witnesses.append(key); remaining.append(key); continue
        if why == 'absent' and can_remove:
            out['removed_R4'] += 1; continue
        if why == 'absent':
            why = 'absent, but R4 needs a usable EIN, complete NPIs and a reproduced run'
        out['stays'][why] = out['stays'].get(why, 0) + 1
        remaining.append(key)
    out['remaining'] = len(remaining)
    out['witnesses_R5'] = len(witnesses)
    out['witness_files'] = [urlunkey(k) for k in witnesses]
    out['remaining_files'] = [urlunkey(k) for k in remaining] if len(remaining) <= 40 else None
    for why, n in out['stays'].items():
        if why != 'lists the hospital, no billing pair':
            block(f'R4: {why}', n)
    return out, blocks


def urlunkey(key):
    q = '&'.join(a + eq + b for a, eq, b in key[2]) if len(key) > 2 else ''
    return 'https://' + key[0] + '/' + '/'.join(key[1]) + ('?' + q if q else '')


def evaluate(label, ev, mode='strict', factor=1.0):
    fam, t = label['family'], label['t']
    facility, systems = label_parties(label, ev, mode, factor)
    parties = tuple(systems) + (label['family_entity'],)
    mine = [r for r in ev.records if r.predicate in ('network_includes_facility', 'product_uses_network') and record_family(r) in (None, fam)]
    index_plans = set(ev.index_plans.get(fam, ()))
    doc_networks = {r.args.get('network') for r in mine} | {r.args.get('product') for r in mine if r.predicate == 'product_uses_network'}
    doc_networks = {n for n in doc_networks if n}
    product = index_plans | doc_networks | {BOTTOM}
    admin = {'insured'} | set(ev.admin_leads.get(fam, ())) | {BOTTOM}
    files_n = len(ev.index_files.get(fam, ()))
    P = V.VOC['predicates']['plan_links_file']
    back, fwd = dt.timedelta(days=P['persist_back_days'] * factor), dt.timedelta(days=P['persist_forward_days'] * factor)
    dates = ev.index_dates.get(fam, [])
    # §5.3 posting: from the cited update date (none cited: index bodies omit last_updated_on) or retrieval, through retrieval
    index_at_t = {'from_retrieval': any(r - back <= t <= r + fwd for r, _, _ in dates),
                  'from_filename_date_lead': any(fd - back <= t <= r + fwd for r, fd, _ in dates)}
    complete_at_t = any(c and r - back <= t <= r + fwd for r, _, c in dates)

    fired, blocked, contradictions, contract = [], {}, [], None
    meanings, removals, facts, admin_sets = {}, [], [], []
    terminations = []
    # several dates on one document: use the earliest (conservative for R8's "on or after")
    doc_dates = {k: min(date_bounds(d)[0] for d in v) for k, v in ev.doc_dates.items()}

    def block(rule, why):
        blocked[f'{rule}: {why}'] = blocked.get(f'{rule}: {why}', 0) + 1

    for rec in ev.records:
        ok, why = hard(rec, label, systems, ev, mode, factor)
        p = rec.predicate
        if p == 'label_means' and rec.polarity == 'affirms':
            if not ok: block('R1', why); continue
            if mode == 'strict' and bind(rec.args.get('party', ''), 'organization', parties, rec, ev, mode) not in systems:
                block('R1', 'party is not the labelling party'); continue
            if not label_matches(rec, label):
                block('R1', 'label text differs'); continue
            m = bind(rec.args.get('meaning_text', ''), 'product', tuple(systems), rec, ev, mode)
            if m is None: block('R1', 'meaning not resolved'); continue
            meanings.setdefault(m, []).append(rec)
        elif p == 'label_administration' and rec.polarity == 'affirms':
            if not ok: block('R1a', why); continue
            if mode == 'strict' and bind(rec.args.get('party', ''), 'organization', parties, rec, ev, mode) not in systems:
                block('R1a', 'party is not the labelling party'); continue
            if not label_matches(rec, label):
                block('R1a', 'label text differs'); continue
            kind = rec.typed.get('administration')
            if kind == 'insured_only':
                if rec.args.get('administrator'): block('R1a', 'insured_only names an administrator'); continue
                admin_sets.append((frozenset({'insured'}), rec)); continue
            adm = bind(rec.args.get('administrator', ''), 'organization', tuple(systems), rec, ev, mode) if rec.args.get('administrator') else None
            if adm is None: block('R1a', 'administrator not named or not resolved'); continue
            # each statement is an exact set: 'both' asserts insured AND self-funded plans, it is not a choice
            admin_sets.append((frozenset({adm}) if kind == 'self_funded_only' else frozenset({'insured', adm}), rec))
        elif p == 'document_date':
            continue  # joined to other claims through the root artifact
        elif p == 'network_includes_facility':
            if not ok: block('R6', why); continue
            fac = bind(rec.args.get('facility', ''), 'facility', parties, rec, ev, mode)
            if mode == 'strict' and facility is None: block('R6', 'label hospital not resolved to an entity'); continue
            if fac is None: block('R6', 'facility not resolved'); continue
            about_label = fac == facility or (mode == 'bound' and fac.startswith('text:') and fac[5:] in hospital_names(label))
            if not about_label:
                continue
            ins = bind(rec.args.get('insurer', ''), 'organization', parties, rec, ev, mode)
            if mode == 'strict' and ins != label['family_entity']:
                block('R6', 'insurer is not the label insurer'); continue
            net = bind(rec.args.get('network', ''), 'network', parties, rec, ev, mode)
            if net is None: block('R6', 'network not resolved'); continue
            facts.append((('network_includes_facility', ins, net), rec.polarity, rec))
            if rec.polarity == 'denies':
                removals.append((net, rec))
            else:
                block('R6', 'affirmative records never remove')
        elif p == 'contract_status':
            if not ok: block('R8', why); continue
            sysn = bind(rec.args.get('system', ''), 'organization', parties, rec, ev, mode)
            ins = bind(rec.args.get('insurer', ''), 'organization', parties, rec, ev, mode)
            if mode == 'strict' and (sysn not in systems or ins != label['family_entity']):
                block('R8', 'parties not resolved to this label'); continue
            lob, st = rec.typed.get('line_of_business'), rec.typed.get('status')
            cls = {'in_network': 'in', 'renewed': 'in', 'terminated': 'out'}.get(st)
            if cls and rec.polarity == 'affirms':
                facts.append((('contract_status', sysn, ins, lob), cls, rec))
            if st != 'terminated':
                block('R8', f'{st} does not constrain'); continue
            if lob != 'all':
                block('R8', f'line of business {lob}; label line of business unknown'); continue
            eff = (rec.period or {}).get('from') or (rec.period or {}).get('as_of')
            if not eff:
                block('R8', 'no effective date'); continue
            eff_earliest, eff_latest = date_bounds(eff)
            if not (rec.root in doc_dates and doc_dates[rec.root] >= eff_latest):
                block('R8', 'no agreed document date on or after the effective date'); continue
            if t >= eff_latest:
                terminations.append((eff_earliest, eff_latest, (sysn, ins), rec))
        elif p == 'product_uses_network':
            block('R2', 'needs the product resolved first' if len(meanings) != 1 else 'stated-complete-list branch not implemented')
        else:
            block('no rule', f'{p} records never remove candidates')

    # R8: a termination holds only if no hard in-network or renewed statement for the same parties may fall after it, by t
    for eff_earliest, eff_latest, who, rec in terminations:
        later = [r for k, v, r in facts if k[0] == 'contract_status' and (k[1], k[2]) == who and v == 'in'
                 and (r.period or {}) and stated_span(r)[1] >= eff_earliest and stated_span(r)[0] <= t]
        if later:
            block('R8', 'a later in-network or renewed statement'); continue
        contract = {'status': 'terminated_before_t', 'effective_latest': eff_latest.isoformat(), 'ids': rec.ids}
        fired.append({'rule': 'R8', 'ids': rec.ids})

    # R1: hard definitions that differ are a contradiction only where their stated periods overlap (§5.3); otherwise
    # they record a change and nothing is removed
    if len(meanings) > 1:
        recs = [(m, r) for m, rs in meanings.items() for r in rs]
        clash = [(a.ids, b.ids) for i, (ma, a) in enumerate(recs) for mb, b in recs[i + 1:] if ma != mb and overlaps(a, b)]
        if clash:
            contradictions.append({'rule': 'R1', 'records': [list(c) for c in clash]}); product = set()
        else:
            block('R1', 'definitions differ over time (a change); nothing removed')
    elif meanings:
        m, rs = next(iter(meanings.items()))
        product = {m}; fired.append({'rule': 'R1', 'ids': [r.ids for r in rs], 'meaning': m})
    # R6: removals after R1, so the order of records never matters
    for net, rec in removals:
        gone = [c for c in product if c != BOTTOM and same_network(c, net)]
        for c in gone:
            product.discard(c); fired.append({'rule': 'R6', 'ids': rec.ids, 'removed': c})
        if not gone:
            block('R6', 'denied network is not a resolved candidate')
    # contradictions: same fact about this label, different value, stated periods overlap without persistence
    for i, (ka, va, a) in enumerate(facts):
        for kb, vb, b in facts[i + 1:]:
            if ka == kb and va != vb and sorted(map(json.dumps, a.qualifiers)) == sorted(map(json.dumps, b.qualifiers)) and overlaps(a, b):
                contradictions.append({'rule': ka[0], 'records': [a.ids, b.ids]})

    # R1a: statements are exact sets. All equal: that set replaces ⊥a and every candidate. Different and overlapping in
    # their stated periods: contradiction. Different but not overlapping: a change, nothing removed.
    if admin_sets:
        kinds = {a for a, _ in admin_sets}
        if len(kinds) == 1:
            admin = set(next(iter(kinds)))
            fired.append({'rule': 'R1a', 'ids': [r.ids for _, r in admin_sets], 'administration': sorted(admin)})
        else:
            clash = [(a.ids, b.ids) for i, (sa, a) in enumerate(admin_sets) for sb, b in admin_sets[i + 1:] if sa != sb and overlaps(a, b)]
            if clash:
                contradictions.append({'rule': 'R1a', 'records': [list(c) for c in clash]}); admin = set()
            else:
                block('R1a', 'statements differ over time (a change); nothing removed')
    else:
        block('R1a', 'no hard label_administration statement')
    if not complete_at_t:
        block('R3', 'no complete index of this family valid at t')
    elif admin != {'insured'}:
        block('R3', 'administration not resolved to insured')
    files_bottom = not (complete_at_t and admin == {'insured'} and BOTTOM not in product)
    fam_files = {k for k in (rate_key(u) for u in ev.index_files.get(fam, ())) if k}
    members, mblocks = membership(label, ev, mode, factor, fam_files)
    for why, n in mblocks.items():
        rule, _, text = why.partition(': ')
        blocked[f'{rule}: {text}'] = blocked.get(f'{rule}: {text}', 0) + n
    if members['removed_R4']:
        fired.append({'rule': 'R4', 'removed_files': members['removed_R4']})
    if members['witnesses_R5']:
        fired.append({'rule': 'R5', 'witness_files': members['witnesses_R5']})

    real_p = sorted(c for c in product if c != BOTTOM)
    out = {'facility_entity': facility, 'labelling_parties': len(systems) if mode == 'strict' else None,
           'product': {'bottom': BOTTOM in product, 'index_plans': len(index_plans & product), 'document_networks': len(doc_networks & product),
                       'resolved': real_p[0] if len(real_p) == 1 and BOTTOM not in product else None},
           'administration': {'bottom': BOTTOM in admin, 'candidate_texts': len(admin - {BOTTOM}),
                              'resolved': sorted(admin) if admin and BOTTOM not in admin else None,
                              'note': 'insured plus administrator names from Form 5500 text (leads, unresolved spellings) unless R1a fired'},
           'files': {'bottom': files_bottom, 'candidates': files_n, 'resolved': None, 'index_valid_at_t': index_at_t,
                     'membership': members,
                     'all_collected_excluded': members['collected'] > 0 and members['remaining'] == 0},
           'contract': contract or {'status': 'no constraining evidence'},
           'fired': fired, 'blocked': dict(sorted(blocked.items())), 'contradictions': contradictions}
    empty = not product or not admin
    out['status'] = 'contradiction' if contradictions or empty else (
        'resolved' if out['product']['resolved'] and not out['administration']['bottom'] and out['files']['resolved'] else 'unresolved')
    return out


CONSTRAINT_FIELDS = ('status', 'product', 'administration', 'contract', 'fired', 'contradictions')


def constraint_view(r):
    v = {k: r[k] for k in CONSTRAINT_FIELDS}
    v['files'] = {k: r['files'][k] for k in ('bottom', 'candidates', 'resolved')}
    v['files']['remaining'] = r['files']['membership']['remaining']
    return v


def next_evidence(label, strict, ev):
    out = []
    if strict['facility_entity'] is None:
        out.append({'evidence': "resolve the hospital's name in its own file to a CCN (judgment, two blind readers, scoped to that file)",
                    'unblocks': 'R1, R6, R8 (prerequisite)'})
    if strict['product']['bottom']:
        out.append({'evidence': f"the hospital's own definition of '{label['payer_text']} {label['plan_text']}' (label_means), "
                                "published on a host in the register, dated, with the meaning resolved",
                    'unblocks': 'R1: removes product ⊥', 'kind': "the hospital's own dated definition of its label text (label_means), meaning resolved"})
    if strict['administration']['bottom']:
        out.append({'evidence': "the hospital's own dated statement of which plans the label covers (label_administration), administrator resolved",
                    'unblocks': 'R1a: removes administration ⊥'})
    if strict['files']['bottom']:
        out.append({'evidence': "the issuer's complete index for t (dated snapshot), plus insured administration",
                    'unblocks': 'R3: removes files ⊥'})
    m = strict['files']['membership']
    if ev.hosp_ids:
        if 'R4/R5: hospital file URL not in the publisher register (its file-name EIN is a lead)' in strict['blocked']:
            out.append({'evidence': "the hospital's published link to its exact file URL (publishes_at delegation, two blind readers)",
                        'unblocks': 'R4, R5: makes the file-name EIN usable'})
        if m['stays'].get('file not valid at t'):
            out.append({'evidence': f"rate files valid at t: an index snapshot near t (archive), then a scan of its files ({m['stays']['file not valid at t']} files are outside their window)",
                        'unblocks': 'R4, R5 at t'})
        if m['stays'].get('scan incomplete'):
            out.append({'evidence': f"{m['stays']['scan incomplete']} linked files whose provider scan is incomplete (external references, undefined or unreadable identifiers)",
                        'unblocks': 'R4 for those files'})
    elif not ev.membership_records:
        n = len(ev.index_files.get(label['family'], ()))
        if strict['files']['index_valid_at_t']['from_retrieval']:
            out.append({'evidence': f'a membership scan of the {n} linked rate files for the hospital billing pairs',
                        'unblocks': 'R4 removes files without the hospital; R5 gives the positive witness'})
        else:
            out.append({'evidence': 'an index snapshot valid at t (archive), then a membership scan of its files',
                        'unblocks': 'R4, R5 (current indexes are not valid at t)'})
    if not ev.register:
        out.append({'evidence': f'publisher register: {REGISTER_LITERAL} resolutions for each hospital and insurer host (two blind readers each)',
                    'unblocks': 'every rule (makes records hard)'})
    return out


def label_rows(targets_path, dates_path):
    dates = {}
    for l in open(dates_path):
        d = json.loads(l); dates[d['label']] = dt.date.fromisoformat(d['analysis_date'][:10])
    rows = []
    for l in open(targets_path):
        t = json.loads(l)
        rows.append({'label': t['label'], 'family': t['insurer_family'], 'family_entity': f"insurer-family:{t['insurer_family']}",
                     'hospital': t['hospital'], 'hospital_sha256': t['hospital_sha256'], 'payer_text': t['payer_text'],
                     'plan_text': t['plan_text'], 't': dates[t['label']]})
    return rows


def code_sha():
    h = hashlib.sha256()
    for p in (os.path.abspath(__file__), os.path.join(SPEC, 'validate.py'), os.path.join(SPEC, 'vocabulary.json')):
        h.update(open(p, 'rb').read())
    h.update(sys.version.encode())
    return h.hexdigest()


def summary_md(run, rows):
    from collections import Counter
    L = ['# Constraint engine run', '', f"Labels: {run['labels']}. Engine code {run['engine_code_sha256'][:12]}. "
         f"Extractor runs {'re-verified by rerun' if run['verified_by_rerun'] else 'checked by receipt only (code hash not rechecked)'}.", '',
         '## Evidence', '']
    for k, v in run['evidence'].items():
        if k != 'administrator_leads':
            L.append(f'- {k}: {v}')
    L += ['', '## Results', '', '| Mode | Status | ⊥ product | ⊥ administration | ⊥ files | Labels |', '| --- | --- | --- | --- | --- | ---: |']
    for t in run['tally']:
        L.append(f"| {t['mode']} | {t['status']} | {t['product_bottom']} | {t['administration_bottom']} | {t['files_bottom']} | {t['labels']} |")
    L += ['', '## Persistence', '', '| Factor | Labels whose family index is valid at t (from retrieval) | Labels whose constraints differ from factor 1 |', '| ---: | ---: | ---: |']
    for f, n in run['persistence'].items():
        L.append(f"| {f} | {n['index_valid_at_t']} | {n['constraints_differ']} |")
    L += ['', '## Files: R4 removals and R5 witnesses', '',
          '| Mode | Labels with R4 | Labels with R5 | Collected files (sum) | Remaining (sum) | Labels with every collected file excluded |',
          '| --- | ---: | ---: | ---: | ---: | ---: |']
    for mode in ('strict', 'bound'):
        ms = [r[mode]['files']['membership'] for r in rows]
        L.append(f"| {mode} | {sum(m['removed_R4'] > 0 for m in ms)} | {sum(m['witnesses_R5'] > 0 for m in ms)} | "
                 f"{sum(m['collected'] for m in ms)} | {sum(m['remaining'] for m in ms)} | "
                 f"{sum(r[mode]['files']['all_collected_excluded'] for r in rows)} |")
    L += ['', 'Strict, by label (labels with R4 or R5):', '', '| Hospital | Payer and plan text | t | Collected | Removed | Witnesses | Remaining |', '| --- | --- | --- | ---: | ---: | ---: | ---: |']
    for r in rows:
        m = r['strict']['files']['membership']
        if m['removed_R4'] or m['witnesses_R5']:
            L.append(f"| {r['hospital'][:45]} | {r['label'].split(':', 2)[-1][:60]} | {r['t']} | {m['collected']} | {m['removed_R4']} | {m['witnesses_R5']} | {m['remaining']} |")
    L += ['', '## Why components stay open (strict, label counts)', '']
    c = Counter(k for r in rows for k in r['strict']['blocked'])
    for k, n in sorted(c.items()):
        L.append(f'- {k}: {n}')
    L += ['', '## Next evidence (§5.4: labels affected)', '']
    for k, n in Counter(x.get('kind', x['evidence']) for r in rows for x in r['next']).most_common():
        L.append(f'- {n} labels: {k}')
    if run['problems']:
        L += ['', '## Problems', ''] + [f'- {p}' for p in run['problems']]
    return '\n'.join(L) + '\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--corpus', required=True); ap.add_argument('--targets', required=True); ap.add_argument('--dates', required=True)
    ap.add_argument('--out', required=True); ap.add_argument('--verify', action='store_true')
    a = ap.parse_args()
    ev = load(a.corpus, a.verify)
    labels = label_rows(a.targets, a.dates)
    os.makedirs(a.out, exist_ok=True)
    tally, rows, persistence = {}, [], {str(f): {'index_valid_at_t': 0, 'constraints_differ': 0} for f in FACTORS}
    with open(os.path.join(a.out, 'results.jsonl'), 'w') as f:
        for lab in labels:
            strict = {str(k): evaluate(lab, ev, 'strict', k) for k in FACTORS}
            bound = evaluate(lab, ev, 'bound', 1.0)
            base = json.dumps(constraint_view(strict['1.0']), sort_keys=True)
            differ = [k for k, v in strict.items() if json.dumps(constraint_view(v), sort_keys=True) != base]
            for k, v in strict.items():
                persistence[k]['index_valid_at_t'] += v['files']['index_valid_at_t']['from_retrieval']
                persistence[k]['constraints_differ'] += k in differ
            row = {'label': lab['label'], 'hospital': lab['hospital'], 'family': lab['family'], 't': lab['t'].isoformat(), 'strict': strict['1.0'],
                   'constraints_depend_on_persistence': bool(differ),
                   'index_valid_at_t_by_factor': {k: v['files']['index_valid_at_t'] for k, v in strict.items()},
                   'bound': bound, 'next': next_evidence(lab, strict['1.0'], ev)}
            rows.append(row)
            f.write(json.dumps(row, sort_keys=True, ensure_ascii=False) + '\n')
            for mode in ('strict', 'bound'):
                k = (mode, row[mode]['status'], row[mode]['product']['bottom'], row[mode]['administration']['bottom'], row[mode]['files']['bottom'])
                tally[k] = tally.get(k, 0) + 1
    inputs = dict(ev.inputs)
    for p in (a.targets, a.dates):
        inputs[os.path.abspath(p)] = sha_file(p)
    run = {'engine_code_sha256': code_sha(), 'corpus': os.path.abspath(a.corpus), 'labels': len(labels),
           'evidence': {'agreed_reader_records': len(ev.records), 'reader_leads': ev.leads, 'accepted_resolutions': len(ev.resolutions),
                        'register_entries': len(ev.register), 'index_plans': {k: len(v) for k, v in ev.index_plans.items()},
                        'index_files': {k: len(v) for k, v in ev.index_files.items()}, 'unmapped_indexes': sorted(ev.unmapped_indexes),
                        'complete_indexes': sum(c for v in ev.index_dates.values() for _, _, c in v),
                        'membership_records': ev.membership_records,
                        'administrator_leads': {k: sorted(v) for k, v in ev.admin_leads.items()}},
           'extractor_runs': ev.runs_used, 'inputs': inputs, 'problems': ev.problems, 'verified_by_rerun': a.verify,
           'persistence': persistence,
           'tally': [{'mode': k[0], 'status': k[1], 'product_bottom': k[2], 'administration_bottom': k[3], 'files_bottom': k[4], 'labels': v}
                     for k, v in sorted(tally.items())]}
    json.dump(run, open(os.path.join(a.out, 'RUN.json'), 'w'), indent=1, sort_keys=True, default=str)
    open(os.path.join(a.out, 'SUMMARY.md'), 'w').write(summary_md(run, rows))
    print(json.dumps({k: run[k] for k in ('evidence', 'problems', 'persistence', 'tally')}, indent=1, default=str))


if __name__ == '__main__':
    main()
