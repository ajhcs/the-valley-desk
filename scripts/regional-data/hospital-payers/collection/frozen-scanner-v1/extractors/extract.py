"""Run or verify an extractor.

  python3 -I extract.py run form5500 --corpus ROOT SHA [SHA ...]
  python3 -I extract.py run registry --corpus ROOT SHA [SHA ...]
  python3 -I extract.py run membership --corpus ROOT HOSPITAL_SHA [...] RATE_SHA [...]
  python3 -I extract.py verify --corpus ROOT extract/<extractor>/<run_id>

`verify` reruns the recorded extractor on the recorded inputs into a scratch folder and requires the code
hash and the observations to be identical; then it writes VERIFIED.json, bound to the bytes of RUN.json and
observations.jsonl. Only the orchestrator writes under extract/. The math re-verifies every run it uses.
"""
import json, os, shutil, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import form5500, membership, registry  # noqa: E402

EXTRACTORS = {'form5500': form5500, 'registry': registry, 'membership': membership}


def code_sha(mod):
    return mod.code_sha(mod.__file__) if hasattr(mod, 'code_sha') else common.code_sha(mod.__file__)


def run(name, root, shas, out_root=None):
    mod = EXTRACTORS[name]
    r, obs = mod.extract(root, shas)
    return common.write_run(out_root or root, r, obs)


def verify(root, run_dir):
    for f in ('VERIFIED.json',):
        if os.path.exists(os.path.join(run_dir, f)): os.remove(os.path.join(run_dir, f))
    rec = json.load(open(os.path.join(run_dir, 'RUN.json')))
    if rec.get('run_id') != os.path.basename(os.path.normpath(run_dir)):
        return False, 'folder name differs from run_id'
    mod = EXTRACTORS.get(rec.get('extractor'))
    if mod is None:
        return False, 'unknown extractor'
    if code_sha(mod) != rec.get('code_sha256'):
        return False, 'extractor code has changed since this run; rerun it'
    scratch = tempfile.mkdtemp(dir=os.environ.get('TMPDIR'))
    try:
        d = run(rec['extractor'], root, rec['inputs'], out_root=scratch)
        if os.path.basename(d) != os.path.basename(os.path.normpath(run_dir)):
            return False, 'run id differs'
        if common.file_sha(os.path.join(d, 'observations.jsonl')) != common.file_sha(os.path.join(run_dir, 'observations.jsonl')):
            return False, 'observations differ from a fresh run'
        fresh = json.load(open(os.path.join(d, 'RUN.json')))
        if fresh != rec:
            return False, 'RUN.json differs from a fresh run'
        common.write_receipt(run_dir)
        return True, 'identical'
    finally:
        shutil.rmtree(scratch)


if __name__ == '__main__':
    a = sys.argv[1:]
    root = a[a.index('--corpus') + 1]
    rest = [x for i, x in enumerate(a) if x != '--corpus' and (i == 0 or a[i - 1] != '--corpus')]
    if rest[0] == 'run':
        d = run(rest[1], root, rest[2:])
        print(json.dumps({'run': d, **{k: v for k, v in json.load(open(os.path.join(d, 'RUN.json'))).items() if k in ('counts', 'coverage')}}, indent=1))
    elif rest[0] == 'verify':
        ok, why = verify(root, rest[1]); print(('OK ' if ok else 'FAIL ') + why); sys.exit(0 if ok else 1)
