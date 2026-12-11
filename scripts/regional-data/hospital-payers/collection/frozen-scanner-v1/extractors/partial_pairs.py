"""Additional evidence on imperfect TiC files, explicitly outside R4 and R5.

Run on a frozen membership corpus. Use the SAME reviewed scanner and reproduce
the exact coverage for every selected file. Save only exact positive pointers
and per-hospital identifier hit flags, never provider lists or prices. A flag
of false says only that the scanner found no readable hit. Never write extract/
or change completeness. No derived matches are inputs to the collection engine.
"""
import concurrent.futures, hashlib, json, os, re, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common, membership as M

def eligible(row):
    reasons = row.get('reasons')
    return (row.get('format') == 'tic_in_network' and row.get('complete') is False
            and bool(reasons) and all(re.fullmatch('unreadable_(tin|npi):[1-9][0-9]*', x) for x in reasons))

def summarize(hospitals, groups):
    result = {}
    for hos in hospitals:
        ein, npis = hos.get('ein'), set(hos['npis'])
        if not ein or not npis or not hos['npis_complete']:
            continue
        if not re.fullmatch('[0-9]{9}', ein) or not all(re.fullmatch('[0-9]{10}',n) and common.V.npi_ok(n) for n in npis):
            raise ValueError('invalid target')
        hits, touched = [], False
        for group in groups:
            typ, tin = group['tin_type'], group['tin']
            same_tax = typ == 'ein' and tin == ein
            same_provider = bool(npis.intersection(group['npis']))
            if same_tax and same_provider:
                hits.append(group['ptr'])
            touched |= same_tax or same_provider or (typ == 'npi' and tin in npis)
        result[hos['artifact']]={'exact_pair_pointers':sorted(set(hits)), 'readable_identifier_hit':touched}
    return result

def check(job, expected, hospitals):
    sha, got, size, members, err, code, lines = M.scan_one(job)
    if got != sha or sha != expected['artifact']:
        raise ValueError('rate bytes differ')
    tmp=M.new_run([sha])
    M.rate_records(tmp,sha,lines,err,code,members,{})
    if tmp['coverage'] != [expected] or not eligible(expected):
        raise ValueError('not a reproduced identifier-only failure')
    groups=[g for g in lines if g['k']=='group']
    if len(groups)!=expected['summary']['matched_groups']:
        raise ValueError('scanner output cut')
    return sha, summarize(hospitals,groups)

def scan(root):
    path,=(root/'extract/membership').glob('*/RUN.json')
    parent=json.loads(path.read_bytes())
    if parent['code_sha256'] != M.code_sha() or parent['run_id'] != M.new_run(parent['inputs'])['run_id']:
        raise ValueError('pinned membership dependency mismatch')
    arts=common.corpus_artifacts(str(root))
    rebuilt=M.new_run(parent['inputs'])
    items=sorted((c for c in parent['coverage'] if eligible(c)), key=lambda c:c['artifact'])
    hospitals=[c for c in parent['coverage'] if c['format']=='hospital_csv']
    for c in hospitals:
        sha=c['artifact']
        p,a=common.open_artifact(str(root),sha,arts)
        M.hospital(rebuilt,sha,p,a)
    if rebuilt['coverage']!=hospitals:
        raise ValueError('hospital input mismatch')
    targets={'ein':sorted({c['ein'] for c in hospitals if c.get('ein')}),
             'npi':sorted({n for c in hospitals for n in c['npis']})}
    if targets != parent['targets'] or len(targets['ein'])>M.MAX_EIN or len(targets['npi'])>M.MAX_NPI:
        raise ValueError('target mismatch')
    with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as scratch:
        binary = M.scanner_binary()
        pins=Path(scratch)/'pins'
        pins.write_text(''.join(f'{k} {n}\n' for k,ns in targets.items() for n in ns))
        jobs=[]
        with concurrent.futures.ProcessPoolExecutor(max_workers=5) as pool:
            for row in items:
                sha=row['artifact']
                p,a=M.artifact_path(str(root),sha,arts)
                kind=M.sniff(p)
                if kind not in ('tic_gzip','tic_json') or a.get('derived_from'):
                    raise ValueError('unrecognized rate source')
                jobs.append(pool.submit(check,(sha,p,kind,binary,str(pins),scratch),row,hospitals))
            results=dict(j.result() for j in jobs)
    if not results or len(results)!=len(items):
        raise ValueError('file ledger mismatch')
    return {'version':1,'purpose':'diagnostic only, no exclusions or R5','membership_manifest':common.file_sha(path),
            'scanner':common.file_sha(binary),'module':common.file_sha(__file__), 'files':results}

if __name__=='__main__':
    os.umask(0o077)
    output=scan(Path(sys.argv[1]).resolve(strict=True))
    with Path(sys.argv[2]).open('xb') as f:
        f.write((common.V.canon(output)+'\n').encode())
    print('Replayed identifier-only failures:',len(output['files']))
