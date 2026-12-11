"""Shared machinery for extractors (COLLECTION-SPEC.md §3.7).

An extractor reads stored artifacts from the corpus, never the network. Each run writes
  extract/<extractor>/<run_id>/RUN.json            what was read, with which code, and coverage
  extract/<extractor>/<run_id>/observations.jsonl  one record per extracted fact
`verify` reruns the same code on the same bytes and requires identical output.
"""
import csv, hashlib, io, json, os, re, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC = os.path.dirname(HERE)
if SPEC not in sys.path:
    sys.path.insert(0, SPEC)
import validate as V  # noqa: E402  (normalization and claim IDs are shared with agent records)

SCHEMA = 'collect/3'


class ExtractError(Exception):
    pass


def code_sha(module_file):
    """Hash of everything that decides an extractor's output, including the Python and Unicode versions
    (normalization and case folding depend on them)."""
    import unicodedata
    h = hashlib.sha256()
    h.update(f'python {sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]} unicode {unicodedata.unidata_version}'.encode())
    for p in sorted({os.path.abspath(module_file), os.path.join(HERE, 'common.py'), os.path.join(SPEC, 'validate.py')}):
        h.update(os.path.basename(p).encode() + b'\0'); h.update(open(p, 'rb').read()); h.update(b'\0')
    return h.hexdigest()


def corpus_artifacts(root):
    """sha -> (unit_dir, artifact record), from every acquisition unit under root/collect."""
    out = {}
    for d, dirs, files in os.walk(os.path.join(root, 'collect')):
        dirs[:] = sorted(x for x in dirs if x != 'private')
        if 'artifacts.jsonl' in files:
            for _, a in V.load(os.path.join(d, 'artifacts.jsonl')):
                if 'artifact' in a and 'path' in a:
                    out.setdefault(a['artifact'], (d, a))
    return out


def open_artifact(root, sha, arts=None):
    """Path of the stored bytes, after checking they still hash to sha."""
    arts = arts if arts is not None else corpus_artifacts(root)
    if sha not in arts:
        raise ExtractError(f'artifact {sha[:12]} is not in the corpus')
    unit, a = arts[sha]
    p = os.path.join(unit, a['path'])
    if not os.path.realpath(p).startswith(os.path.realpath(os.path.join(unit, 'private')) + os.sep):
        raise ExtractError(f'artifact {sha[:12]} is not under its unit private/ folder')
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    if h.hexdigest() != sha:
        raise ExtractError(f'artifact {sha[:12]} bytes no longer match their hash')
    return p, a


def zip_csv(path, pattern):
    """(member name, csv reader) for the one CSV member whose lowercased name matches pattern."""
    import re
    z = zipfile.ZipFile(path)
    names = [n for n in z.namelist() if re.fullmatch(pattern, n.lower())]
    if len(names) != 1:
        raise ExtractError(f'expected one member matching {pattern}, found {names}')
    fh = io.TextIOWrapper(z.open(names[0]), encoding='utf-8', newline='')  # strict: fails loudly on bad bytes
    return names[0], csv.reader(fh)


def header_index(header, required, where):
    header = [h.strip().lstrip('﻿') for h in header]
    missing = [c for c in required if c not in header]
    if missing:
        raise ExtractError(f'{where}: missing columns {missing}')
    if len(set(header)) != len(header):
        raise ExtractError(f'{where}: duplicate column names')
    return {c: header.index(c) for c in required}


def observation(run, predicate, artifact, locator, args, typed=None, period=None, source_kind='S8'):
    o = {'schema': SCHEMA, 'unit': run['run_id'], 'artifact': artifact, 'locator': locator, 'excerpt': None,
         'predicate': predicate, 'polarity': 'affirms', 'args': args, 'typed': typed or {}, 'qualifiers': [],
         'period': period, 'normalized': {'period': period}, 'context': [], 'source_kind': source_kind,
         'agent': f"extractor:{run['extractor']}@{run['code_sha256'][:12]}", 'method': 'extractor'}
    o['id'], o['claim'] = V.obs_ids(o, artifact)
    return o


def new_run(extractor, module_file, inputs, params=None):
    code = code_sha(module_file)
    inputs = sorted(inputs)
    run_id = V.h20({'extractor': extractor, 'code': code, 'inputs': inputs, 'params': params or {}})
    return {'schema': SCHEMA, 'extractor': extractor, 'run_id': run_id, 'code_sha256': code, 'inputs': inputs,
            'params': params or {}, 'coverage': [], 'counts': {}}


def write_run(root, run, observations):
    d = os.path.join(root, 'extract', run['extractor'], run['run_id'])
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, 'observations.jsonl.tmp')
    counts = {}
    with open(tmp, 'w', encoding='utf-8') as f:
        for o in observations:
            f.write(V.canon(o) + '\n'); counts[o['predicate']] = counts.get(o['predicate'], 0) + 1
    os.replace(tmp, os.path.join(d, 'observations.jsonl'))
    run['counts'] = counts
    with open(os.path.join(d, 'RUN.json'), 'w', encoding='utf-8') as f:
        json.dump(run, f, indent=1, sort_keys=True); f.write('\n')
    return d


MONEY = re.compile(r'\$\s*\d|\b\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?\b|\b\d+\.\d{2}\b')


def clean_text(v, anomalies, field):
    """Normalized free text, or None when it looks like it carries a dollar amount (counted, never emitted)."""
    v = V.norm(v)
    if not v:
        return None
    if MONEY.search(v):
        anomalies[f'money_like_text_removed:{field}'] = anomalies.get(f'money_like_text_removed:{field}', 0) + 1
        return None
    return v


def write_receipt(run_dir):
    """Record that a run verified, bound to the exact bytes of its RUN.json and observations."""
    rec = json.load(open(os.path.join(run_dir, 'RUN.json')))
    r = {'run_id': rec['run_id'], 'code_sha256': rec['code_sha256'],
         'files': {f: file_sha(os.path.join(run_dir, f)) for f in ('RUN.json', 'observations.jsonl')}}
    with open(os.path.join(run_dir, 'VERIFIED.json'), 'w') as f:
        json.dump(r, f, indent=1, sort_keys=True); f.write('\n')
    return r


def file_sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()
