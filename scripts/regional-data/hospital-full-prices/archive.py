"""Build and verify the complete source rows of pinned hospital price disclosures."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from contextlib import ExitStack
import csv
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
DEFAULT_MANIFEST = ROOT.parent / "waves" / "hospital-prices" / "manifest.json"
PREFIX = Path("hospital-prices/v1")
MAX_RAW = 2_000_000
MAX_ZIP = 600_000
ROWS_PER_SHARD = 5000
CODE_PAGE = 200
BUILD_VERSION = 1
NUMBER = re.compile(r"^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$")
DOLLAR_KEYS = {"gross", "discounted_cash", "min", "max", "negotiated_dollar"}
csv.field_size_limit(sys.maxsize)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def hex_digest(value):
    return hashlib.sha256(value).hexdigest()


def sha_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def gz_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(compact(value), compresslevel=3, mtime=0))


def read_gz(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        return json.load(stream)


def money(value):
    if value is None or isinstance(value, bool):
        return False
    return bool(NUMBER.fullmatch(str(value).strip().removeprefix("$").replace(",", "")))


class JSONStream:
    """Decode one JSON value at a time, retaining the original numeric tokens."""
    def __init__(self, stream):
        self.stream = stream
        self.buf = ""
        self.i = 0
        self.eof = False
        self.decoder = json.JSONDecoder(parse_int=str, parse_float=str)

    def fill(self):
        self.buf = self.buf[self.i:]
        self.i = 0
        more = self.stream.read(512 * 1024)
        self.eof = not more
        self.buf += more

    def peek(self):
        while True:
            while self.i < len(self.buf) and self.buf[self.i].isspace():
                self.i += 1
            if self.i < len(self.buf):
                return self.buf[self.i]
            if self.eof:
                return ""
            self.fill()

    def expect(self, ch):
        if self.peek() != ch:
            raise ValueError(f"Expected {ch!r} in hospital JSON")
        self.i += 1

    def value(self):
        if not self.peek():
            raise ValueError("Unexpected end of JSON")
        while True:
            try:
                val, end = self.decoder.raw_decode(self.buf, self.i)
                # A number touching the block boundary may continue in the next block.
                if end == len(self.buf) and not self.eof:
                    self.fill()
                    continue
            except json.JSONDecodeError:
                if self.eof:
                    raise
                self.fill()
                continue
            text = self.buf[self.i:end]
            self.i = end
            return val, text


def json_rows(stream, meta):
    parser = JSONStream(stream)
    parser.expect("{")
    metadata = []
    found = False
    while parser.peek() != "}":
        key, key_text = parser.value()
        parser.expect(":")
        if key == "standard_charge_information":
            if found:
                raise ValueError("Duplicate standard_charge_information")
            found = True
            parser.expect("[")
            index = 0
            while parser.peek() != "]":
                item, raw = parser.value()
                if not isinstance(item, dict):
                    raise ValueError("Expected a hospital billing item object")
                codes = []
                for info in item.get("code_information") or []:
                    value, typ = info.get("code"), info.get("type")
                    if value is not None and str(value).strip():
                        codes.append([str(value).strip(), str(typ).strip() or None if typ is not None else None])
                rates = item.get("standard_charges") or []
                has_charge = any(
                    any(money(rate.get(k)) for k in ("gross_charge","discounted_cash","minimum","maximum"))
                    or any(money(p.get("standard_charge_dollar")) for p in rate.get("payers_information") or [])
                    for rate in rates)
                yield index, codes, raw, has_charge
                index += 1
                if parser.peek() == "]":
                    break
                parser.expect(",")
            parser.expect("]")
        else:
            _, raw = parser.value()
            metadata.append(key_text + ":" + raw)
        if parser.peek() == "}":
            break
        parser.expect(",")
    parser.expect("}")
    if not found or parser.peek():
        raise ValueError("Missing billing items or trailing data in hospital JSON")
    meta.update(columns=None, metadata="{" + ",".join(metadata) + "}")


def csv_rows(stream, meta):
    reader = csv.reader(stream, strict=True)
    head = next(reader)
    legacy = ["CHARGE CODE/PACKAGE","CHARGE DESCRIPTION","Type","GROSS CHARGES","SELF PAY CASH PRICE",
              "MIN NEGOTIATED RATE","MAX NEGOTIATED RATE"]
    if head[:7] == legacy:
        meta.update(columns=head, metadata={"columns":[],"values":[]}, layout="eagleville-charges", first_row=2)
        for n,cells in enumerate(reader,start=2):
            code = cells[0].strip() if cells else ""
            yield n, [[code,head[0]]] if code else [], cells, any(money(x) for x in cells[3:] if x)
        return
    values, columns = next(reader), next(reader)
    meta.update(columns=columns, metadata={"columns":head, "values":values})
    keys = [c.strip().lower().replace(" ", "") for c in columns]
    by_name = {k:i for i,k in enumerate(keys)}
    code_ix = [(i, by_name.get(k + "|type")) for i,k in enumerate(keys) if re.fullmatch(r"code\|\d+",k)]
    if not code_ix:
        raise ValueError("No numbered billing-code fields in hospital CSV")
    dollars = [i for i,k in enumerate(keys) if k.startswith("standard_charge|") and k.split("|")[-1] in DOLLAR_KEYS]
    if not dollars:
        raise ValueError("No recognized published money fields in hospital CSV")
    for n, cells in enumerate(reader, start=4):
        size = len(cells)
        codes = []
        for idx, type_idx in code_ix:
            if idx < size and (code := cells[idx].strip()):
                typ = cells[type_idx].strip() or None if type_idx is not None and type_idx < size else None
                codes.append([code, typ])
        yield n, codes, cells, any(i < size and cells[i] and money(cells[i]) for i in dollars)


class Postings:
    def __init__(self):
        self.codes = {}
        self.uncoded = {"count":0,"shards":[]}

    @staticmethod
    def add(post, shard, count):
        post["count"] += count
        ranges = post["shards"]
        if ranges and ranges[-1][1] == shard - 1:
            ranges[-1][1] = shard
        else:
            ranges.append([shard, shard])

    def shard(self, n, counts, uncoded):
        for code, count in counts.items():
            if code not in self.codes:
                self.codes[code] = {"count":0,"shards":[]}
            self.add(self.codes[code], n, count)
        if uncoded:
            self.add(self.uncoded, n, uncoded)


class RowShards:
    def __init__(self, base):
        self.base = base
        (base / "rows").mkdir(parents=True)
        self.pending = []
        self.raw_size = 0
        self.postings = Postings()
        self.meta = {"row_count":0,"numeric_charge_rows":0,"shard_count":0,"max_shard_bytes":0,
                     "max_shard_gzip_bytes":0,"max_item_bytes":0,"oversize_indivisible_shards":0}
        self.payload_hash = hashlib.sha256()

    def row(self, n, codes, v, has_charge):
        encoded = compact({"n":n, "c":codes, "v":v})
        if self.pending and (self.raw_size + len(encoded) + 16 > MAX_RAW or len(self.pending) >= ROWS_PER_SHARD):
            self.flush()
        self.meta["row_count"] += 1
        self.meta["numeric_charge_rows"] += bool(has_charge)
        self.meta["max_item_bytes"] = max(self.meta["max_item_bytes"], len(encoded))
        self.payload_hash.update(encoded)
        self.payload_hash.update(b"\n")
        self.raw_size += len(encoded) + 1
        self.pending.append((encoded, {p[0] for p in codes}))

    def flush(self):
        if self.pending:
            self.emit(self.pending)
            self.pending, self.raw_size = [], 0

    def emit(self, items):
        raw = b'{"rows":[' + b",".join(row for row,_ in items) + b"]}"
        blob = gzip.compress(raw, compresslevel=3, mtime=0)
        if len(blob) > MAX_ZIP or len(raw) > MAX_RAW:
            if len(items) > 1:
                mid = len(items)//2
                self.emit(items[:mid])
                self.emit(items[mid:])
                return
            self.meta["oversize_indivisible_shards"] += 1
        n = self.meta["shard_count"]
        self.meta["max_shard_bytes"] = max(self.meta["max_shard_bytes"], len(raw))
        self.meta["max_shard_gzip_bytes"] = max(self.meta["max_shard_gzip_bytes"], len(blob))
        self.meta["shard_count"] += 1
        (self.base / "rows" / f"{n:06d}.json.gz").write_bytes(blob)
        counts, uncoded = Counter(), 0
        for _, codes in items:
            if codes:
                counts.update(codes)
            else:
                uncoded += 1
        self.postings.shard(n, counts, uncoded)

    def finish(self):
        self.flush()
        post = self.postings
        codes = sorted(post.codes)
        buckets = defaultdict(dict)
        for code in codes:
            buckets[hex_digest(code.encode())[:2]][code] = post.codes[code]
        for bucket, entries in buckets.items():
            gz_json(self.base / "codes" / (bucket + ".json.gz"), {"codes":entries})
        pages = 0
        for start in range(0,len(codes),CODE_PAGE):
            gz_json(self.base / "codes-page" / f"{pages:06d}.json.gz", {"codes":[[c,post.codes[c]["count"]] for c in codes[start:start+CODE_PAGE]]})
            pages += 1
        gz_json(self.base / "uncoded.json.gz", post.uncoded)
        self.meta.update(code_count=len(codes),code_page_count=pages,index_buckets=sorted(buckets),
                         uncoded_count=post.uncoded["count"],rows_sha256=self.payload_hash.hexdigest())
        gz_json(self.base / "meta.json.gz", self.meta)


def build_rows(source, raw, folder):
    writer = RowShards(folder)
    with ExitStack() as stack:
        binary = stack.enter_context(raw.open("rb"))
        signature = binary.read(8)
        binary.seek(0)
        if signature.startswith(b"PK"):
            archive = stack.enter_context(zipfile.ZipFile(binary))
            members = [n for n in archive.namelist() if n.lower().endswith((".json",".csv")) and not n.startswith("__MACOSX")]
            designated = source.get("archive_member")
            if designated is not None and designated in members:
                members = [designated]
            if len(members) != 1:
                raise ValueError(f"Expected one identified MRF in ZIP: {members}")
            binary = stack.enter_context(archive.open(members[0]))
            writer.meta["zip_member"] = members[0]
        stream = stack.enter_context(io.TextIOWrapper(binary,encoding=source.get("encoding","utf-8-sig"),newline=""))
        # Reopen ZIP member for the full parser after peeking; seek resets the text decoder.
        lead = stream.read(1024)
        stream.seek(0)
        fmt = "json" if lead.lstrip().startswith("{") else "csv"
        writer.meta.update(format=fmt,sha256=source["sha256"],version=BUILD_VERSION,source_bytes=raw.stat().st_size)
        for n, codes, v, has_charge in (json_rows if fmt=="json" else csv_rows)(stream,writer.meta):
            writer.row(n,codes,v,has_charge)
    writer.finish()
    return writer.meta


def verify(folder, expected_sha):
    meta = read_gz(folder / "meta.json.gz")
    if meta["sha256"] != expected_sha:
        raise ValueError("Source checksum differs from release manifest")
    postings = Postings()
    digest = hashlib.sha256()
    count = 0
    first = meta.get("first_row", 4 if meta["format"]=="csv" else 0)
    for shard in range(meta["shard_count"]):
        path = folder / "rows" / f"{shard:06d}.json.gz"
        raw = gzip.decompress(path.read_bytes())
        rows = json.loads(raw)["rows"]
        if not rows or (len(rows)>1 and (path.stat().st_size>MAX_ZIP or len(raw)>MAX_RAW)):
            raise ValueError(f"Invalid shard bounds {path}")
        counts, uncoded = Counter(), 0
        for r in rows:
            if r["n"] != first+count:
                raise ValueError(f"Missing or reordered source row {path}: {r['n']}")
            count += 1
            codes = {c for c,_ in r["c"]}
            if codes:
                counts.update(codes)
            else:
                uncoded += 1
            digest.update(compact(r))
            digest.update(b"\n")
        postings.shard(shard,counts,uncoded)
    if (meta["row_count"] != count or meta["rows_sha256"] != digest.hexdigest()
            or postings.uncoded != read_gz(folder / "uncoded.json.gz") or meta["uncoded_count"]!=postings.uncoded["count"]):
        raise ValueError(f"Row set or uncoded index mismatch: {folder}")
    published = {}
    for bucket in meta["index_buckets"]:
        data = read_gz(folder/"codes"/(bucket+".json.gz"))["codes"]
        if not all(hex_digest(c.encode())[:2]==bucket for c in data):
            raise ValueError(f"Wrong bucket {bucket}")
        published.update(data)
    if published != postings.codes or meta["code_count"]!=len(published):
        raise ValueError(f"Code postings mismatch: {folder}")
    pages = []
    for page in range(meta["code_page_count"]):
        part = read_gz(folder/"codes-page"/f"{page:06d}.json.gz")["codes"]
        if len(part)>CODE_PAGE:
            raise ValueError("Code page too long")
        pages.extend(part)
    if pages != [[c,published[c]["count"]] for c in sorted(published)]:
        raise ValueError("Code listing differs from postings")
    return {k:v for k,v in meta.items() if k not in {"metadata","columns","index_buckets"}} | {"column_count":len(meta["columns"] or [])}


def id_for(url):
    return hex_digest(url.encode())[:16]


def one_file(source, roots, output, confirm=False):
    sha = source["sha256"]
    target = output/PREFIX/"files"/sha
    receipts = output/"receipts"
    receipt = receipts/(sha+".json")
    if target.is_dir():
        if not confirm and receipt.is_file():
            prior = json.loads(receipt.read_text())
            if prior.get("builder_sha256") == sha_file(Path(__file__)):
                return prior["summary"]
        summary = verify(target,sha)
    else:
        names = [id_for(source["mrf_url"])+".raw",sha+".raw"]
        raw = next((root/n for root in roots for n in names if (root/n).is_file()),None)
        if raw is None or sha_file(raw)!=sha:
            raise ValueError(f"Missing or changed source bytes: {source['mrf_url']} ({sha})")
        staging = output/"staging"
        staging.mkdir(parents=True, exist_ok=True)
        stage = Path(tempfile.mkdtemp(prefix=sha[:10]+"-",dir=staging))
        try:
            build_rows(source,raw,stage)
            summary = verify(stage,sha)
            target.parent.mkdir(exist_ok=True, parents=True)
            stage.rename(target)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    receipts.mkdir(exist_ok=True,parents=True)
    receipt.write_bytes(compact({"summary":summary,"builder_sha256":sha_file(Path(__file__))})+b"\n")
    return summary


def manifests(paths):
    sources, ids = [], set()
    for path in paths:
        for s in json.loads(path.read_text()):
            ident = id_for(s["mrf_url"])
            if ident in ids:
                raise ValueError(f"Duplicate source-file URL or ID: {s['mrf_url']}")
            ids.add(ident)
            sources.append(s)
    return sources


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("output",type=Path)
    p.add_argument("--cache",type=Path,action="append",required=True)
    p.add_argument("--manifest",type=Path,action="append")
    p.add_argument("--jobs",type=int,default=3)
    p.add_argument("--verify",action="store_true",help="Read and verify all previously built shards and indexes again.")
    p.add_argument("--file",action="append",help="Stage selected file IDs. A partial build never writes the catalog.")
    args = p.parse_args()
    sources = manifests(args.manifest or [DEFAULT_MANIFEST])
    if args.file:
        sources = [s for s in sources if id_for(s["mrf_url"]) in args.file]
        if {id_for(s["mrf_url"]) for s in sources} != set(args.file):
            raise ValueError("Unknown file ID")
    unique = {s["sha256"]:s for s in sources if s.get("sha256")}
    checked = {}
    failures = []
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        tasks = {pool.submit(one_file,s,args.cache,args.output,args.verify):sha for sha,s in unique.items()}
        for future in as_completed(tasks):
            sha = tasks[future]
            try:
                checked[sha] = future.result()
                print(sha[:12],checked[sha]["row_count"],"rows",checked[sha]["shard_count"],"shards",flush=True)
            except Exception as exc:
                failures.append((sha,str(exc)))
                print("ERROR",sha,str(exc),flush=True)
    if failures:
        raise SystemExit(f"{len(failures)} source files failed; no catalog written")
    if args.file:
        return
    files = []
    for s in sources:
        sha = s.get("sha256")
        if not sha and not s.get("unavailable_reason"):
            raise ValueError(f"Missing coverage reason: {s['mrf_url']}")
        summary = checked[sha] if sha else {"format":None,"row_count":0,"shard_count":0,"uncoded_count":0,"numeric_charge_rows":0}
        files.append(dict(s,id=id_for(s["mrf_url"])) | summary)
    target = args.output/PREFIX/"catalog.json"
    target.parent.mkdir(parents=True,exist_ok=True)
    tmp = target.with_suffix(".next")
    tmp.write_bytes(compact({"version":1,"files":sorted(files,key=lambda r:r["id"])})+b"\n")
    os.replace(tmp,target)


if __name__=="__main__":
    main()
