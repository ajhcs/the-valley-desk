"""Replay all usable captures with a stricter C type guard, outside extract/.

The historical scanner may descend into an array/object where a provider
location or scalar reference key was expected. Fail the audit if ANY full
or identifier-only capture changes classification or summary. Do not mutate
the versioned source or the existing extractor receipts.
"""
from pathlib import Path
import argparse, concurrent.futures, hashlib, json, os, subprocess, sys, tempfile
sys.path.insert(0,str(Path(__file__).resolve().parent))
from partial_pairs import eligible
import membership as M, common

PIN='2cbe6ecc67f90bd8c25c6baf61ca15c3b005e42baa4f440fa651a55a524c8925'
ANCHOR='    /* contexts that require a particular shape */'
GUARD="""    /* Object/array in place of a provider scalar must never be silent. */
    if ((c == '{' || c == '[') &&
        (ctx == X_PR_GID || ctx == X_PR_LOCATION || ctx == X_TIN_TYPE || ctx == X_TIN_VALUE)) {
        C.bad_type++;
        ctx = X_OTHER;
    }
"""
def compile_audit(directory):
    source=Path(M.SCANNER).read_bytes()
    if hashlib.sha256(source).hexdigest()!=PIN or source.count(ANCHOR.encode())!=1:
        raise ValueError('unreviewed native dependency')
    guarded=source.replace(ANCHOR.encode(),(GUARD+ANCHOR).encode())
    target=directory/'guarded'
    subprocess.run(['gcc',*M.CFLAGS,'-x','c','-','-o',str(target)],input=guarded,check=True)
    return target,hashlib.sha256(guarded).hexdigest()

def compare(job,cov):
    sha,got,_,members,err,code,lines=M.scan_one(job)
    if sha!=got or got!=cov['artifact']:
        raise ValueError('unexpected bytes')
    r={'run_id':'shape-audit','extractor':M.NAME,'code_sha256':PIN,'coverage':[]}
    M.rate_records(r,sha,lines,err,code,members,{})
    return sha, r['coverage']==[cov]

def audit(root):
    manifest,=(root/'extract/membership').glob('*/RUN.json')
    run=json.loads(manifest.read_bytes())
    if run['code_sha256']!=M.code_sha():
        raise ValueError('membership code changed')
    arts=common.corpus_artifacts(str(root))
    with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as tmp:
        binary,src_hash=compile_audit(Path(tmp))
        targets=Path(tmp)/'pins'
        targets.write_text(''.join(f'{k} {v}\n' for k in ('ein','npi') for v in run['targets'][k]))
        jobs=[]
        for c in run['coverage']:
            if c['format']=='tic_in_network' and (c['complete'] or eligible(c)):
                sha=c['artifact']
                p,a=M.artifact_path(str(root),sha,arts)
                jobs.append((a['bytes'],(sha,p,M.sniff(p),binary,targets,tmp),c))
        if not jobs or len({c['artifact'] for _,_,c in jobs})!=len(jobs):
            raise ValueError('empty or duplicate capture')
        with concurrent.futures.ProcessPoolExecutor(max_workers=10) as pool:
            futures=[pool.submit(compare,job,c) for _,job,c in sorted(jobs,key=lambda j:-j[0])]
            checked={}
            for f in concurrent.futures.as_completed(futures):
                sha,ok=f.result()
                checked[sha]=ok
                if len(checked)%50==0: print(len(checked),'checked',flush=True)
        return dict(source=src_hash,binary=common.file_sha(binary),base=PIN,manifest=common.file_sha(manifest),
                    audit=common.file_sha(__file__),selection=common.file_sha(Path(__file__).with_name('partial_pairs.py')),
                    checked=checked)
if __name__=='__main__':
    os.umask(0o077)
    result=audit(Path(sys.argv[1]).resolve(strict=True))
    with Path(sys.argv[2]).open('x') as f:
        f.write(common.V.canon(result)+'\n')
    print('Coverage matches',sum(result['checked'].values()),'of',len(result['checked']))
    if not all(result['checked'].values()): raise SystemExit(1)
