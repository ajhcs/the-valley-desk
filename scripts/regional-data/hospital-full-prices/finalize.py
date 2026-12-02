"""Admit reviewed public price facts to a clean immutable release after full source-row parity checks."""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import itertools
import json
import os
from pathlib import Path
import shutil
import tempfile
from urllib.parse import urlsplit

import archive
import public_archive as public


def rows(path, meta):
    for n in range(meta["shard_count"]):
        yield from archive.read_gz(path/"rows"/f"{n:06d}.json.gz")["rows"]


def prove_rows(native, candidate, sha):
    """Check every public rate, qualifier, code and source position against original logical rows."""
    src=archive.read_gz(native/"meta.json.gz")
    out=archive.read_gz(candidate/"meta.json.gz")
    if out.get("projection")!=public.PROJECTION or src.get("sha256")!=sha or out.get("sha256")!=sha:
        raise ValueError("Unrecognized public projection or source identity")
    if out["metadata"]!=public.approved_metadata(src):
        raise ValueError("Published metadata differs from approved native fields")
    positions=public.csv_columns(src["columns"],src.get("layout")) if src["format"]=="csv" else None
    if positions is not None and out["columns"]!=[src["columns"][i] for i in positions]:
        raise ValueError("Published columns differ from approved native fields")
    fields_hash=hashlib.sha256()
    count=0
    for raw, projected in itertools.zip_longest(rows(native,src),rows(candidate,out)):
        if raw is None or projected is None or raw["n"]!=projected["n"] or raw["c"]!=projected["c"]:
            raise ValueError("Original record or code association missing")
        if positions is None:
            expected=public.permitted_row(public.strings(raw["v"]))
            value=json.loads(projected["v"])
        else:
            expected=[raw["v"][i] for i in positions if i<len(raw["v"])]
            value=projected["v"]
        if value!=expected:
            raise ValueError(f"Reported price, qualifier or field scope differs at {sha}:{raw['n']}")
        fields_hash.update(archive.compact(expected))
        fields_hash.update(b"\n")
        count+=1
    if fields_hash.hexdigest()!=out["price_fields_sha256"] or count!=src["row_count"]:
        raise ValueError(f"Source-row proof failed for {sha}")
    return out


def expected_keys(meta):
    return ({"meta.json.gz","uncoded.json.gz"}
            | {f"rows/{n:06d}.json.gz" for n in range(meta["shard_count"])}
            | {f"codes-page/{n:06d}.json.gz" for n in range(meta["code_page_count"])}
            | {f"codes/{b}.json.gz" for b in meta["index_buckets"]})


def examine(sha, private, candidates):
    native=private/archive.PREFIX/"files"/sha
    folder=candidates/archive.PREFIX/"files"/sha
    meta=prove_rows(native,folder,sha)
    summary=archive.verify(folder,sha)
    actual={p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}
    if actual!=expected_keys(meta):
        raise ValueError(f"Unexpected object tree {sha}")
    digest=hashlib.sha256()
    size=0
    for key in sorted(actual):
        path=folder/key
        if path.is_symlink():
            raise ValueError(f"Unexpected symbolic link {path}")
        digest.update(archive.compact([key,path.stat().st_size,archive.sha_file(path)])+b"\n")
        size+=path.stat().st_size
    return summary | {"public_bytes":size,"public_objects":len(actual),"public_sha256":digest.hexdigest()}


def decision(s, rights):
    """An exact file decision supersedes a publisher decision. Unknown decisions stop the release."""
    rule=rights.get(s["mrf_url"],rights.get(s["publisher"]))
    if not isinstance(rule,dict) or rule.get("status") not in {"indexed","lookup_only"}:
        raise ValueError(f"Missing reviewed publication decision for {s['publisher']}: {s['mrf_url']}")
    label=rule["status"]
    reason=rule.get("reason")
    terms=rule.get("terms_url")
    if not isinstance(terms,str) or urlsplit(terms).scheme!="https" or not urlsplit(terms).hostname:
        raise ValueError(f"Missing publisher evidence URL: {s['publisher']}")
    if label=="indexed" and (not s.get("sha256") or s.get("unavailable_reason") or reason):
        raise ValueError(f"Cannot index unavailable source: {s['mrf_url']}")
    if label=="lookup_only" and not isinstance(reason,str):
        raise ValueError(f"Missing lookup-only reason: {s['mrf_url']}")
    return label,reason,terms


def apply_lookup_links(files,status,rights):
    for entry in files:
        url=entry["mrf_url"]
        rule=rights.get(url, rights.get(entry["publisher"], {}))
        lookup=rule.get("lookup_url")
        if lookup:
            parsed=urlsplit(lookup)
            if entry["full_price_status"]!="lookup_only" or parsed.scheme!="https" or not parsed.hostname:
                raise ValueError(f"Invalid lookup destination for {url}")
            entry["lookup_url"]=lookup
            status[url]["lookup_url"]=lookup


def run(args):
    sources=archive.manifests(args.manifest)
    rights=json.loads(args.rights.read_text())
    labels={s["mrf_url"]:decision(s,rights) for s in sources}
    approved={s["sha256"] for s in sources if labels[s["mrf_url"]][0]=="indexed"}
    output=args.output.resolve()
    if output in {args.private.resolve(),args.candidates.resolve()} or (output/archive.PREFIX).exists():
        raise ValueError("Choose a vacant release prefix separate from both private and candidate files")
    output.mkdir(exist_ok=True,parents=True)
    results={}
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        tasks={pool.submit(examine,sha,args.private,args.candidates):sha for sha in approved}
        for job in as_completed(tasks):
            sha=tasks[job]
            results[sha]=job.result()
            print(sha[:12],results[sha]["row_count"],"source and public rows match",flush=True)
    files=[]
    status={}
    stage=Path(tempfile.mkdtemp(dir=output,prefix="cleared-"))
    try:
        for sha in sorted(approved):
            shutil.copytree(args.candidates/archive.PREFIX/"files"/sha,stage/"files"/sha)
        for s in sources:
            sha=s.get("sha256")
            label,reason,terms=labels[s["mrf_url"]]
            indexed=label=="indexed"
            summary=results[sha] if indexed else {"format":None,"row_count":0,"numeric_charge_rows":0,
                                                  "shard_count":0,"uncoded_count":0,"public_bytes":0,"public_objects":0,
                                                  "public_sha256":None}
            detail={"full_price_status":label,"full_price_reason":reason,"terms_url":terms,
                    "source_sha256":sha,"rows":summary["row_count"],"shards":summary["shard_count"],
                    "public_bytes":summary["public_bytes"],"public_objects":summary["public_objects"],
                    "public_sha256":summary["public_sha256"]}
            status[s["mrf_url"]]=detail
            entry={k:s[k] for k in ("publisher","mrf_url","index","locations","file_county_fips","file_label","mirrors","unavailable_reason") if k in s}
            if isinstance(entry.get("file_county_fips"),str):
                entry["file_county_fips"]=[entry["file_county_fips"]]
            entry.update(summary)
            entry.update(detail)
            entry.update(id=archive.id_for(s["mrf_url"]),sha256=sha if indexed else None)
            files.append(entry)
        apply_lookup_links(files,status,rights)
        public.write_json(stage/"catalog.json",{"version":1,"projection":public.PROJECTION,
                                               "files":sorted(files,key=lambda x:x["id"])})
        (output/archive.PREFIX).parent.mkdir(exist_ok=True,parents=True)
        os.replace(stage,output/archive.PREFIX)
        public.write_json(args.status,status)
    finally:
        if stage.exists():
            shutil.rmtree(stage)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("private",type=Path)
    p.add_argument("candidates",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--manifest",action="append",required=True,type=Path)
    p.add_argument("--rights",type=Path,required=True)
    p.add_argument("--status",type=Path,required=True)
    p.add_argument("--jobs",type=int,default=4)
    run(p.parse_args())
