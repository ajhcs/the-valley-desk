"""Publish complete price fields while leaving source descriptions and narrative in the original file."""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import tempfile

from archive import (BUILD_VERSION, PREFIX, ROOT, RowShards, compact, gz_json, hex_digest, id_for,
                     manifests, money, read_gz, sha_file, verify)

PROJECTION = "hospital-price-fields-v1"
CSV_FIELDS = {
    "billing_class","code","count","drug_type_of_measurement","drug_unit_of_measurement","modifiers","payer_name",
    "plan_name","setting","standard_charge","median_amount","10th_percentile","90th_percentile","estimated_amount",
    "allowed_amount","possible_amount","patient_count","gross_charge","discounted_cash","minimum","maximum","drug_unit",
}
CSV_OMITTED = {"", "description", "footnote", "generic_notes"}
META = {"hospital_name","location_name","hospital_location","hospital_address","last_updated_on","version",
        "type_2_npi","license_number","license_information"}
JSON_FIELDS = {
    "item":{"code_information","drug_information","modifiers","standard_charges","billing_class","setting"},
    "code_information":{"code","type","modifier","modifiers"},
    "drug_information":{"type","unit","unit_of_measurement","type_of_measurement"},
    "standard_charges":{"billing_class","discounted_cash","estimated_discounted_cash","gross_charge","maximum","minimum",
                       "modifier_code","modifiers","payers_information","setting"},
    "payers_information":{"10th_percentile","90th_percentile","count","median_amount","methodology","payer_name",
                        "plan_name","possible_amount","estimated_amount","standard_charge_algorithm",
                        "standard_charge_dollar","standard_charge_percentage","allowed_amount"},
}
JSON_OMITTED = {"description","additional_generic_notes","additional_payer_notes","footnote"}


def strings(text):
    return json.loads(text,parse_int=str,parse_float=str)


def permitted_row(obj, section="item"):
    if isinstance(obj,list):
        return [permitted_row(x,section) for x in obj]
    if not isinstance(obj,dict):
        return obj
    out = {}
    for k,v in obj.items():
        if k in JSON_FIELDS[section]:
            out[k] = permitted_row(v,k) if k in JSON_FIELDS else v
        elif k not in JSON_OMITTED:
            raise ValueError(f"Unreviewed hospital JSON {section} field: {k}")
    return out


def csv_columns(cols, layout=None):
    if layout == "eagleville-charges":
        if cols[:3] != ["CHARGE CODE/PACKAGE","CHARGE DESCRIPTION","Type"]:
            raise ValueError("Unrecognized legacy charge sheet columns")
        return [0, *range(2,len(cols))]
    keep = []
    for i,col in enumerate(cols):
        prefix = col.strip().lower().split("|")[0].strip()
        if prefix in CSV_FIELDS:
            keep.append(i)
        elif prefix not in CSV_OMITTED and not prefix.startswith(("additional_","footnote")):
            raise ValueError(f"Unreviewed hospital CSV field: {col!r}")
    return keep


def approved_metadata(native):
    if native["format"]=="csv":
        src = native["metadata"]
        cols = src["columns"]
        keep = [i for i,c in enumerate(cols) if c.split("|")[0].strip().lower() in META]
        return {"columns":[cols[i] for i in keep],"values":[src["values"][i] if i<len(src["values"]) else "" for i in keep]}
    obj = strings(native["metadata"])
    projected = {k:v for k,v in obj.items() if k in META}
    if "license_information" in projected:
        lic = projected["license_information"]
        def facts(x):
            return {k:v for k,v in x.items() if k in {"license_number","state"}} if isinstance(x,dict) else x
        projected["license_information"] = [facts(r) for r in lic] if isinstance(lic,list) else facts(lic)
    return compact(projected).decode()


def select_cells(cells, positions):
    if not positions or len(cells)<=positions[-1]:
        return [cells[i] for i in positions if i<len(cells)]
    return [cells[i] for i in positions]


def numeric_fields(cols):
    return [i for i,c in enumerate(cols) if c.strip().lower().replace(" ","").startswith("standard_charge|")
            and c.lower().split("|")[-1].strip() in {"gross","discounted_cash","min","max","negotiated_dollar"}]


def numeric_json(obj):
    return any(any(money(rate.get(k)) for k in ("gross_charge","discounted_cash","minimum","maximum"))
               or any(money(p.get("standard_charge_dollar")) for p in rate.get("payers_information") or [])
               for rate in obj.get("standard_charges") or [])


def verify_prices(folder, expected, meta):
    """Rehash all publicly emitted rates and qualifiers after decoding their final serialized shards."""
    digest = sha256()
    for n in range(meta["shard_count"]):
        for row in read_gz(folder/"rows"/f"{n:06d}.json.gz")["rows"]:
            v = row["v"] if meta["format"]=="csv" else strings(row["v"])
            digest.update(compact(v))
            digest.update(b"\n")
    if digest.hexdigest()!=expected:
        raise ValueError(f"Price fields changed in serialized output: {folder}")


def project(source, native_root, output, revision):
    sha = source["sha256"]
    raw_folder = native_root/PREFIX/"files"/sha
    native = read_gz(raw_folder/"meta.json.gz")
    if native.get("sha256")!=sha or "projection" in native:
        raise ValueError("Mismatched private source archive")
    target = output/PREFIX/"files"/sha
    receipt = output/"receipts"/(sha+".json")
    if target.exists() and receipt.exists():
        proof=json.loads(receipt.read_text())
        if proof.get("projector_revision")==revision and proof.get("native_rows_sha256")==native["rows_sha256"]:
            return proof["summary"]
        raise ValueError(f"Public artifact already exists with a different projector; use a fresh output directory: {target}")
    staging = output/"staging"
    staging.mkdir(parents=True,exist_ok=True)
    stage = Path(tempfile.mkdtemp(dir=staging,prefix=sha[:12]+"-"))
    try:
        writer = RowShards(stage)
        fmt = native["format"]
        keep = csv_columns(native["columns"],native.get("layout")) if fmt=="csv" else []
        cols = [native["columns"][i] for i in keep] if fmt=="csv" else None
        dollars = list(range(2,len(cols))) if native.get("layout")=="eagleville-charges" else numeric_fields(cols or [])
        writer.meta.update(version=BUILD_VERSION,sha256=sha,projection=PROJECTION,format=fmt,columns=cols,
                           metadata=approved_metadata(native),source_bytes=native["source_bytes"])
        for key in ("layout","first_row"):
            if key in native:
                writer.meta[key] = native[key]
        if "zip_member" in native:
            writer.meta["zip_member"] = native["zip_member"]
        digest = sha256()
        for n in range(native["shard_count"]):
            for row in read_gz(raw_folder/"rows"/f"{n:06d}.json.gz")["rows"]:
                if fmt=="csv":
                    original = row["v"]
                    value = select_cells(original, keep)
                    numeric = any(i<len(value) and value[i] and money(value[i]) for i in dollars)
                    digest.update(compact(value))
                else:
                    facts = permitted_row(strings(row["v"]))
                    numeric = numeric_json(facts)
                    text = compact(facts)
                    digest.update(text)
                    value = text.decode()
                digest.update(b"\n")
                writer.row(row["n"],row["c"],value,numeric)
        writer.meta["price_fields_sha256"] = digest.hexdigest()
        writer.finish()
        for k in ("row_count","uncoded_count","code_count","numeric_charge_rows"):
            if writer.meta[k]!=native[k]:
                raise ValueError(f"{sha} {k} differs from source: {native[k]} -> {writer.meta[k]}")
        summary = verify(stage,sha)
        verify_prices(stage,writer.meta["price_fields_sha256"],summary)
        target.parent.mkdir(parents=True,exist_ok=True)
        stage.rename(target)
        receipt.parent.mkdir(parents=True,exist_ok=True)
        receipt.write_bytes(compact({"summary":summary,"native_rows_sha256":native["rows_sha256"],
                                     "projector_revision":revision})+b"\n")
        return summary
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def reason_for(source):
    if source.get("full_price_status")=="lookup_only":
        return source.get("full_price_reason") or source.get("unavailable_reason") or "Publisher lookup only."
    return source.get("unavailable_reason") if not source.get("sha256") else None


def write_json(path, value):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp = path.with_suffix(".next")
    tmp.write_bytes(compact(value)+b"\n")
    os.replace(tmp,path)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("native",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--manifest",type=Path,action="append",required=True)
    p.add_argument("--jobs",type=int,default=4)
    p.add_argument("--available-only",action="store_true",help="Build verified private inputs now; do not publish a partial catalog.")
    args=p.parse_args()
    if not args.available_only:
        p.error("Candidate building requires --available-only. Use finalize.py for a reviewed release.")
    if args.native.resolve()==args.output.resolve():
        raise ValueError("Private and public output directories must be distinct")
    sources=manifests(args.manifest)
    summary={}
    failures=[]
    revision=hex_digest((sha_file(Path(__file__))+sha_file(ROOT/"archive.py")).encode())
    approved={s["sha256"]:s for s in sources if s.get("sha256") and not reason_for(s)}
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        work={pool.submit(project,s,args.native,args.output,revision):sha for sha,s in approved.items()
              if not args.available_only or (args.native/PREFIX/"files"/sha/"meta.json.gz").is_file()}
        for f in as_completed(work):
            sha=work[f]
            try:
                summary[sha]=f.result()
                print(sha[:12],summary[sha]["row_count"],"verified public rows",flush=True)
            except Exception as exc:
                print("ERROR",sha,str(exc),flush=True)
                failures.append(sha)
    if failures:
        raise SystemExit(f"{len(failures)} projections failed")


if __name__=="__main__":
    main()
