"""Membership extractor (source kinds S1 and S4; MEMBERSHIP.md).

Inputs, recognized from their bytes:
  hospital standard-charge CSV (CMS template, header row with type_2_npi) -> hospital_file_identifier
  Transparency in Coverage in-network JSON, gzip or plain                  -> file_header, group_lists_pair, group_network

The targets are the identifiers the hospital files publish about themselves: type 2 NPIs from the header bytes and
the EIN from the CMS file name (<EIN>_<name>_standardcharges) of the URL each file was retrieved from. Every rate
file is streamed through tic_scan.c, which validates the whole JSON text and checks every provider group against
the targets. Prices are never read into Python and never written.

A rate file that is not valid JSON, or whose provider data is external, unresolved or unreadable, is recorded as an
incomplete scan with its reasons; it yields no group records and can only stay a candidate. Changed bytes stop the run.
"""
import concurrent.futures as cf, csv, datetime as dt, hashlib, io, json, os, re, subprocess, sys, tempfile, zlib
from urllib.parse import unquote, urlsplit

from common import ExtractError, V, clean_text, code_sha as base_code_sha, corpus_artifacts, observation, SCHEMA

NAME = 'membership'
HERE = os.path.dirname(os.path.abspath(__file__))
SCANNER = os.path.join(HERE, 'tic_scan.c')
CFLAGS = ['-O2', '-std=c11', '-Wall', '-Wextra', '-Werror']
WORKERS = 16
MAX_EIN, MAX_NPI = 64, 256          # tic_scan.c target table sizes
CMS_NAME = re.compile(r'([0-9]{9}) *_[^/]+_standardcharges\.(?:csv|json)', re.I | re.A)   # spaces before the first _ seen in the wild
NPI_TEXT = re.compile(r'[0-9]{10}', re.A)
# anomalies that make a scan incomplete (root_value_too_long only drops a header string)
BLOCKING = ('unexpected_provider_key', 'unexpected_group_key', 'duplicate_key', 'bad_type', 'unreadable_npi', 'unreadable_tin',
            'unreadable_ref_id', 'external_location', 'group_missing_tin', 'group_missing_npi')


def gcc_version():
    return subprocess.run(['gcc', '--version'], capture_output=True, text=True, check=True).stdout.splitlines()[0]


def code_sha(module_file=__file__):
    """The shared extractor code hash, plus the scanner source, its flags and the compiler that builds it."""
    h = hashlib.sha256()
    h.update(base_code_sha(module_file).encode())
    h.update(open(SCANNER, 'rb').read())
    h.update(' '.join(CFLAGS).encode() + b'\0' + gcc_version().encode())
    return h.hexdigest()


def scanner_binary():
    """Compile tic_scan.c once per source, flags and compiler; the binary lives next to the code, never in a corpus."""
    key = hashlib.sha256(open(SCANNER, 'rb').read() + ' '.join(CFLAGS).encode() + gcc_version().encode()).hexdigest()[:20]
    out = os.path.join(HERE, '.build', f'tic_scan-{key}')
    if not os.path.exists(out):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        tmp = out + f'.{os.getpid()}.tmp'
        subprocess.run(['gcc', *CFLAGS, '-o', tmp, SCANNER], check=True)
        os.replace(tmp, out)
    return out


def artifact_path(root, sha, arts):
    """Path of an artifact's stored bytes, under its unit's private/ folder (the hash is checked while streaming)."""
    if sha not in arts:
        raise ExtractError(f'artifact {sha[:12]} is not in the corpus')
    unit, a = arts[sha]
    p = os.path.join(unit, a['path'])
    if not os.path.realpath(p).startswith(os.path.realpath(os.path.join(unit, 'private')) + os.sep):
        raise ExtractError(f'artifact {sha[:12]} is not under its unit private/ folder')
    return p, a


def sniff(p):
    with open(p, 'rb') as f:
        head = f.read(65536)
    if head[:2] == b'\x1f\x8b':
        return 'tic_gzip'
    s = head.lstrip(b'\xef\xbb\xbf \t\r\n')
    if s[:1] == b'{' and (b'"in_network"' in s or b'"reporting_entity_name"' in s or b'"provider_references"' in s):
        return 'tic_json'
    first = s.split(b'\n', 1)[0].decode('utf-8', 'replace').lower()
    if 'hospital_name' in first and 'last_updated_on' in first:
        return 'hospital_csv'
    return None


def file_name_ein(url):
    """The EIN of a file named by the CMS template, <ein>_<hospital name>_standardcharges.<csv|json>. Any other name
    (no _standardcharges suffix, other extension, other text around the EIN) gives no EIN. Spaces between the nine
    digits and the first underscore are allowed (one Jefferson file has one)."""
    if not url:
        return None
    seg = unquote(urlsplit(url).path.rsplit('/', 1)[-1])
    m = CMS_NAME.fullmatch(seg)
    return m.group(1) if m else None


def hospital(run, sha, p, art):
    """Identifiers the hospital file publishes about itself."""
    with open(p, encoding='utf-8-sig', newline='') as fh:   # strict UTF-8; two CSV records, quoted line breaks included
        rd = csv.reader(fh)
        try:
            rows = [next(rd), next(rd)]
        except StopIteration:
            rows = []
        except (csv.Error, UnicodeDecodeError) as e:
            raise ExtractError(f'artifact {sha[:12]}: hospital header unreadable ({type(e).__name__})')
    if len(rows) < 2 or len(rows[0]) != len(rows[1]):
        raise ExtractError(f'artifact {sha[:12]}: hospital header rows are missing or ragged')
    keys = [k.strip().lower() for k in rows[0]]
    named = [k for k in keys if k]
    if len(set(named)) != len(named):
        raise ExtractError(f'artifact {sha[:12]}: duplicate header keys')
    if any(not k and v.strip() for k, v in zip(keys, rows[1])):   # blank padding columns must stay blank
        raise ExtractError(f'artifact {sha[:12]}: a value under a blank header key')
    meta = {k: v for k, v in zip(keys, rows[1]) if k}
    cov = {'artifact': sha, 'format': 'hospital_csv', 'version': meta.get('version'), 'npis': [], 'npi_parts': 0,
           'npis_complete': False, 'ein': None}
    obs = []
    raw = meta.get('type_2_npi')
    if raw is not None:
        parts = [x.strip(' \t') for x in raw.split('|')]
        good = [x for x in parts if NPI_TEXT.fullmatch(x) and V.npi_ok(x)]   # a line break or any other text is unreadable
        cov['npi_parts'] = len(parts)
        cov['npis'] = sorted(set(good))
        cov['npis_complete'] = bool(good) and len(good) == len(parts)
        for n in cov['npis']:
            obs.append(observation(run, 'hospital_file_identifier', sha, {'kind': 'csv_header', 'row': 2, 'column': 'type_2_npi'},
                                   {'file': '@artifact', 'id_value': n}, {'id_kind': 'npi', 'source': 'header_type_2_npi'}, None, 'S1'))
    ein = None if art.get('derived_from') else file_name_ein(art.get('url'))   # a derived file's URL names its container
    if ein:
        cov['ein'], cov['ein_url'] = ein, art.get('url')   # the engine checks the register on exactly this URL
        obs.append(observation(run, 'hospital_file_identifier', sha, {'kind': 'artifact_url', 'url': art.get('url')},
                               {'file': '@artifact', 'id_value': ein}, {'id_kind': 'ein', 'source': 'file_name'}, None, 'S1'))
    run['coverage'].append(cov)
    return obs


def scan_one(job):
    """Worker: stream one rate file through the scanner. The stored bytes are hashed to the end even when the
    scanner stops early, so invalid JSON is reported as an incomplete scan, never as changed bytes."""
    sha, p, kind, binary, targets_path, tmpdir = job
    out_path = os.path.join(tmpdir, f'{sha}.jsonl')
    h = hashlib.sha256()
    members, err, feeding = 0, None, True
    with open(out_path, 'wb') as out:
        proc = subprocess.Popen([binary, targets_path], stdin=subprocess.PIPE, stdout=out)

        def feed(data):
            nonlocal feeding
            if feeding and data:
                try:
                    proc.stdin.write(data)
                except BrokenPipeError:
                    feeding = False   # the scanner stopped on invalid input; its error line says why

        d = zlib.decompressobj(31) if kind == 'tic_gzip' else None
        members = 1 if d else 0
        with open(p, 'rb') as f:
            for chunk in iter(lambda: f.read(1 << 20), b''):
                h.update(chunk)
                if d is None:
                    feed(chunk); continue
                if err:
                    continue
                data = chunk
                while data:   # decompressed to the end even after the scanner stops, so members and err depend only on the bytes
                    try:
                        feed(d.decompress(data, 1 << 26))   # bounded output per call
                        data = d.unconsumed_tail
                        if d.eof:
                            data = d.unused_data + data
                            if data:                       # another gzip member follows
                                d = zlib.decompressobj(31); members += 1
                    except zlib.error as e:
                        err, feeding = f'gzip:{e}', False
                        break
        if err is None and d is not None and not d.eof:
            err = 'gzip:truncated'
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
        code = proc.wait()
    lines = []
    with open(out_path, 'rb') as fh:
        for x in fh:
            try:
                lines.append(json.loads(x))
            except ValueError:                 # a crashed scanner can leave a cut line; the scan is then incomplete
                lines.append({'k': 'unreadable_output'})
    os.remove(out_path)
    return sha, h.hexdigest(), os.path.getsize(p), members, err, code, lines


def rate_records(run, sha, lines, err, code, members, anomalies):
    roots = {x['key']: x['value'] for x in lines if x['k'] == 'root'}
    summary = next((x for x in lines if x['k'] == 'summary'), None)
    error = next((x for x in lines if x['k'] == 'error'), None)
    reasons = []
    if err:
        reasons.append(err)
    if error:
        reasons.append(f"invalid_json:{error['reason']}@{error['offset']}")
    if code != 0 and not error:
        reasons.append(f'scanner_exit:{code}')
    if any(x['k'] == 'unreadable_output' for x in lines):
        reasons.append('scanner_output_unreadable')
    if summary:
        if not summary['in_network_present']:
            reasons.append('no_in_network')
        if summary['refs_undefined']:
            reasons.append('undefined_references')
        reasons += [f'{k}:{v}' for k, v in summary['anomalies'].items() if v and k in BLOCKING]
    elif not reasons:
        reasons.append('no_summary')
    complete = not reasons
    lu = roots.get('last_updated_on')
    try:
        lu_date = dt.date.fromisoformat(lu).isoformat() if lu else None
    except ValueError:
        lu_date = None
    period = {'as_of': lu_date} if lu_date else None
    cov = {'artifact': sha, 'format': 'tic_in_network', 'complete': complete, 'reasons': reasons, 'gzip_members': members,
           'last_updated_on': lu, 'last_updated_on_date': lu_date, 'summary': summary}
    run['coverage'].append(cov)
    obs = [observation(run, 'file_header', sha, {'kind': 'json_pointer', 'pointer': ''},
                       {'file': '@artifact', 'reporting_entity': clean_text(roots.get('reporting_entity_name') or '', anomalies, 'reporting_entity') or '',
                        'last_updated_on': lu or '', 'version': roots.get('version') or ''}, {}, period, 'S4')]
    if not complete:
        return obs          # an unreadable or incomplete file says nothing about its groups
    nets = {x['pr']: x for x in lines if x['k'] == 'pr'}
    for g in (x for x in lines if x['k'] == 'group'):
        ein = g['tin'] if g['tin_type'] == 'ein' else ''
        npis = sorted(set(g['npis']) | ({g['tin']} if g['tin_type'] == 'npi' and g['tin'] else set()))   # an NPI tax ID lists that NPI
        for n in npis or ['']:
            obs.append(observation(run, 'group_lists_pair', sha, {'kind': 'json_pointer', 'pointer': g['ptr']},
                                   {'file': '@artifact', 'group_id': g['ptr'], 'ein': ein, 'npi': n},
                                   {'tin_type': g['tin_type']}, period, 'S4'))
        pr = nets.get(g['pr']) if g['pr'] is not None else None
        for net in (pr or {}).get('networks') or []:
            net = clean_text(net or '', anomalies, 'network')
            if net:
                obs.append(observation(run, 'group_network', sha, {'kind': 'json_pointer', 'pointer': g['ptr']},
                                       {'file': '@artifact', 'group_id': g['ptr'], 'network': net}, {}, period, 'S4'))
    return obs


def new_run(inputs):
    code = code_sha()
    inputs = sorted(set(inputs))
    run_id = V.h20({'extractor': NAME, 'code': code, 'inputs': inputs, 'params': {}})
    return {'schema': SCHEMA, 'extractor': NAME, 'run_id': run_id, 'code_sha256': code, 'inputs': inputs,
            'params': {}, 'coverage': [], 'counts': {}}


def extract(root, shas):
    arts = corpus_artifacts(root)
    run = new_run(shas)
    hosp, rates = [], []
    for sha in sorted(set(shas)):
        p, a = artifact_path(root, sha, arts)
        kind = sniff(p)
        if kind is None:
            raise ExtractError(f'artifact {sha[:12]} is not a recognized hospital or rate file')
        (hosp if kind == 'hospital_csv' else rates).append((sha, p, a, kind))

    obs = []
    for sha, p, a, _ in hosp:
        with open(p, 'rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != sha:
                raise ExtractError(f'artifact {sha[:12]} bytes no longer match their hash')
        obs += hospital(run, sha, p, a)
    eins = sorted({c['ein'] for c in run['coverage'] if c.get('ein')})
    npis = sorted({n for c in run['coverage'] for n in c.get('npis', [])})
    run['targets'] = {'ein': eins, 'npi': npis}
    if not rates:
        return run, iter(obs)
    if not eins and not npis:
        raise ExtractError('no target identifiers: include the hospital files among the inputs')
    if len(eins) > MAX_EIN or len(npis) > MAX_NPI:
        raise ExtractError(f'too many targets for the scanner ({len(eins)} EINs, {len(npis)} NPIs; limits {MAX_EIN}, {MAX_NPI})')

    binary = scanner_binary()
    tmpdir = tempfile.mkdtemp(dir=os.environ.get('TMPDIR'))
    try:
        targets_path = os.path.join(tmpdir, 'targets.txt')
        with open(targets_path, 'w') as f:
            f.writelines([f'ein {e}\n' for e in eins] + [f'npi {n}\n' for n in npis])
        jobs = [(sha, p, kind, binary, targets_path, tmpdir) for sha, p, _, kind in rates]
        results = {}
        with cf.ProcessPoolExecutor(max_workers=min(WORKERS, os.cpu_count() or 1)) as ex:
            for r in ex.map(scan_one, jobs):
                results[r[0]] = r
    finally:
        for f in os.listdir(tmpdir):
            os.remove(os.path.join(tmpdir, f))
        os.rmdir(tmpdir)
    anomalies = {}
    for sha, _, _, _ in rates:
        _, got, size, members, err, code, lines = results[sha]
        if got != sha:
            raise ExtractError(f'artifact {sha[:12]} bytes no longer match their hash')
        obs += rate_records(run, sha, lines, err, code, members, anomalies)
    run['anomalies'] = anomalies
    return run, iter(obs)
