"""Meanings for NDCs that the current FDA directory and RxNorm no longer list.

build.py calls an NDC `unlisted` when no reading of it is in the current or
excluded FDA NDC Directory, the RxNorm Current Prescribable Content release
or an ASP crosswalk. Most such codes are packages that were discontinued
before those releases. Two public sources still describe many of them:

  fda_unfinished    the FDA NDC Directory "unfinished drugs" files (current and
                    excluded): bulk ingredients and drugs for further processing.
  rxnav_ndcstatus   NLM RxNav getNDCStatus with history, which keeps NDCs that
                    RxNorm once linked to a concept, with that concept's name,
                    and RxNav historystatus for the concept's ingredients.

Both are pinned in ../drugs/sources-ndc-extra.json. The FDA archives are
checked by byte count and SHA-256 as vocab.checked does. RxNav answers are
cached privately, one file per request; the pin records a digest of the
cache manifest so a rebuild proves it read the same answers.

Interface (as for the other vocab_extra modules, except that NDC needs no
classify: build.py already gives each NDC one outcome):

  SYSTEMS = {"NDC"}
  load(raw_root, sources=None) -> obj
  resolve(obj, ndc11) -> meaning dict, or None when no pinned source knows it

An RxNav meaning carries the concept name only when the answer's source
list includes RxNorm or a U.S. government source (VANDF, MTHSPL, MTHFDA).
Otherwise its name comes from a proprietary drug compendium, and the meaning
holds only the RxCUIs, the RxNorm ingredients and the source abbreviations.

Fetching is separate and needs the network:

  python3 -B ndc_history.py fetch NEED.json CACHE_DIR     # NEED.json: a JSON list of 11-digit NDCs
  python3 -B ndc_history.py manifest CACHE_DIR            # prints the digest to pin

At most ten requests a second are sent, with a generic User-Agent. Standard
library only.
"""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
SOURCES = HERE.parent / "drugs" / "sources-ndc-extra.json"
SYSTEMS = frozenset({"NDC"})

RXNAV = "https://rxnav.nlm.nih.gov/REST"
USER_AGENT = "Mozilla/5.0 (compatible; public-data-research-client)"
MIN_INTERVAL = 0.11  # seconds between requests: under ten a second
NDC11 = re.compile(r"[0-9]{11}")
RXCUI = re.compile(r"[0-9]{1,9}")
PLACEHOLDER_NAMES = frozenset({"PROPRIETARY", "UNKNOWN", "NOT AVAILABLE", "N/A"})  # compounding-source stand-ins, not names
# Sources whose concept names are RxNorm or U.S. government text. An ALIEN answer listed only by
# other vocabularies (GS, MMSL, MMX, NDDF: proprietary drug compendia) carries their names, which
# are never returned: resolve() then gives only RxCUIs and RxNorm ingredient names.
NAME_SOURCES = frozenset({"RXNORM", "VANDF", "MTHSPL", "MTHFDA"})


def load_sources(path=SOURCES):
    return json.loads(Path(path).read_text())["sources"]


def checked(raw_root, source):
    """Return the archive path after verifying bytes and SHA-256 (as vocab.checked does)."""
    path = Path(raw_root) / source["path"]
    data = path.read_bytes()
    if len(data) != source["bytes"] or sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{source['id']}: archive differs from sources-ndc-extra.json")
    return path


def member(archive, pattern):
    names = [n for n in archive.namelist() if re.search(pattern, n, re.I)]
    if len(names) != 1:
        raise ValueError(f"expected one member matching {pattern!r}, found {names}")
    return names[0]


def _hyphenated11(code):
    """5-4-2 11-digit string for a hyphenated FDA package code, else None."""
    parts = code.strip().split("-")
    pads = {(5, 4, 2): (0, 0, 0), (4, 4, 2): (1, 0, 0), (5, 3, 2): (0, 1, 0), (5, 4, 1): (0, 0, 1)}
    if len(parts) != 3 or not all(p.isdigit() and p.isascii() for p in parts):
        return None
    lengths = tuple(len(p) for p in parts)
    if lengths not in pads:
        return None
    return "".join("0" * pad + part for pad, part in zip(pads[lengths], parts))


def read_unfinished(raw_root, source):
    """({ndc11: product_id}, {product_id: fields}) from one FDA unfinished-drugs archive."""
    with ZipFile(checked(raw_root, source)) as z:
        pk = z.read(member(z, r"^unfinished_packages?(_excluded)?\.txt$")).decode("latin-1").splitlines()
        pr = z.read(member(z, r"^unfinished_products?(_excluded)?\.txt$")).decode("latin-1").splitlines()
    packages, products = {}, {}
    head = pk[0].split("\t")
    for line in pk[1:]:
        f = dict(zip(head, line.split("\t")))
        ndc = _hyphenated11(f.get("NDCPACKAGECODE", ""))
        if ndc:
            packages.setdefault(ndc, f["PRODUCTID"])
    head = pr[0].split("\t")
    keep = ("NONPROPRIETARYNAME", "DOSAGEFORMNAME", "LABELERNAME", "SUBSTANCENAME", "ACTIVE_NUMERATOR_STRENGTH",
            "ACTIVE_INGRED_UNIT", "MARKETINGCATEGORYNAME", "PRODUCTTYPENAME")
    for line in pr[1:]:
        f = dict(zip(head, line.split("\t")))
        products[f["PRODUCTID"]] = {k.lower(): f.get(k, "").strip() for k in keep} | {"listing": source["listing"]}
    if len(packages) < 1000:
        raise ValueError(f"{source['id']}: only {len(packages)} packages read")
    return packages, products


# RxNav cache ------------------------------------------------------------------

def status_path(cache, ndc11):
    return Path(cache) / "ndcstatus" / ndc11[:5] / f"{ndc11}.json"


def history_path(cache, rxcui):
    return Path(cache) / "historystatus" / f"{rxcui}.json"


def manifest(cache):
    """(count, sha256) over every cached answer: sorted relative paths with their SHA-256."""
    cache = Path(cache)
    lines = []
    for path in sorted(cache.rglob("*.json")):
        lines.append(f"{path.relative_to(cache).as_posix()} {sha256(path.read_bytes()).hexdigest()}")
    return len(lines), sha256(("\n".join(lines) + "\n").encode()).hexdigest()


def read_status(cache, ndc11):
    """The cached getNDCStatus answer for one NDC, or None when it was never fetched."""
    path = status_path(cache, ndc11)
    if not path.exists():
        return None
    return json.loads(path.read_bytes()).get("ndcStatus") or {}


def read_history(cache, rxcui):
    path = history_path(cache, rxcui)
    if not path.exists():
        return None
    return json.loads(path.read_bytes()).get("rxcuiStatusHistory") or {}


def history_ingredients(record):
    """Sorted [(rxcui, name)] of a concept's ingredients from a historystatus answer.

    Derived ingredient concepts are used when present, else the base
    ingredients of the definitional features. Retired concepts often have neither.
    """
    record = record or {}
    out = {}
    for item in (record.get("derivedConcepts") or {}).get("ingredientConcept") or ():
        rx, name = str(item.get("ingredientRxcui") or ""), (item.get("ingredientName") or "").strip()
        if RXCUI.fullmatch(rx) and name:
            out[rx] = name
    if not out:
        for item in (record.get("definitionalFeatures") or {}).get("ingredientAndStrength") or ():
            rx, name = str(item.get("baseRxcui") or ""), (item.get("baseName") or "").strip()
            if RXCUI.fullmatch(rx) and name:
                out[rx] = name
    return sorted(out.items())


def status_rxcuis(status):
    """RxCUIs an NDC status names: the current one, then each history entry's active and original RxCUI."""
    found = []
    for rx in [status.get("rxcui")] + [h.get(k) for h in status.get("ndcHistory") or () for k in ("activeRxcui", "originalRxcui")]:
        rx = str(rx or "")
        if RXCUI.fullmatch(rx) and rx not in found:
            found.append(rx)
    return found


class History:
    def __init__(self, raw_root, sources):
        self.sources = sources
        self.packages, self.products = {}, {}
        self.cache = None
        for s in sources:
            if s["kind"] == "fda_ndc_unfinished":
                packages, products = read_unfinished(raw_root, s)
                for ndc, pid in packages.items():
                    self.packages.setdefault(ndc, (pid, s["id"]))
                for pid, fields in products.items():
                    self.products.setdefault(pid, fields)
            elif s["kind"] == "rxnav_ndcstatus":
                cache = Path(raw_root) / s["path"]
                count, digest = manifest(cache)
                if count != s["answers"] or digest != s["manifest_sha256"]:
                    raise ValueError(f"{s['id']}: cache differs from sources-ndc-extra.json ({count}, {digest})")
                self.cache, self.rxnav_source = cache, s["id"]


def load(raw_root, sources=None):
    return History(raw_root, load_sources() if sources is None else sources)


def resolve(obj, ndc11):
    """Meaning for one 11-digit NDC from the pinned extra sources, or None.

    The FDA unfinished-drugs listing is tried first. RxNav counts only when
    it reports that RxNorm (or a source RxNorm reads) once linked the NDC to
    a concept: status ACTIVE, OBSOLETE or ALIEN with a named RxCUI.
    """
    if not NDC11.fullmatch(ndc11 or ""):
        return None
    hit = obj.packages.get(ndc11)
    if hit:
        pid, source = hit
        product = obj.products.get(pid)
        if product and (product.get("nonproprietaryname") or product.get("substancename")):
            return {"source": source, "fda_unfinished_product": pid, "name": product.get("nonproprietaryname") or product["substancename"],
                    "substances": product.get("substancename") or None, "listing": product["listing"]}
    if obj.cache is None:
        return None
    status = read_status(obj.cache, ndc11)
    if not status or status.get("status") not in ("ACTIVE", "OBSOLETE", "ALIEN"):
        return None
    rxcuis = status_rxcuis(status)
    name = (status.get("conceptName") or "").strip()
    if not rxcuis or not name or name.upper() in PLACEHOLDER_NAMES:
        return None
    ingredients = {}
    for rx in rxcuis:
        for irx, iname in history_ingredients(read_history(obj.cache, rx)):
            ingredients[irx] = iname
    sources = (status.get("sourceList") or {}).get("sourceName") or []
    sources = sorted(sources) if isinstance(sources, list) else [sources]
    if not NAME_SOURCES & set(sources):
        name = None  # a compendium name: cached privately, never passed on
    return {"source": obj.rxnav_source, "rxnav_status": status["status"], "rxcui": rxcuis[0], "name": name,
            "concept_status": status.get("conceptStatus") or None,
            "ingredients": [{"rxcui": rx, "name": n} for rx, n in sorted(ingredients.items())],
            "listed_by": sources,
            "history": [{k: h.get(k) or None for k in ("originalRxcui", "activeRxcui", "startDate", "endDate")}
                        for h in status.get("ndcHistory") or ()]}


# Fetching -------------------------------------------------------------------------

class _Limiter:
    """Spaces request starts at least MIN_INTERVAL apart across threads."""

    def __init__(self):
        self.lock, self.next = threading.Lock(), 0.0

    def wait(self):
        with self.lock:
            now = time.monotonic()
            start = max(now, self.next)
            self.next = start + MIN_INTERVAL
        if start > now:
            time.sleep(start - now)


def _get(url, limiter):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    for attempt in range(5):
        limiter.wait()
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read()
            json.loads(body)
            return body
        except Exception as error:  # network or a non-JSON answer: back off and retry
            if attempt == 4:
                raise
            print(f"retry {url}: {error}", file=sys.stderr, flush=True)
            time.sleep(2 ** attempt)


def _write(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(body)
    tmp.replace(path)


def fetch(ndcs, cache, threads=8):
    """Fill the cache for each NDC (status with history) and for each RxCUI they name (historystatus)."""
    cache, limiter = Path(cache), _Limiter()
    for ndc in ndcs:
        if not NDC11.fullmatch(ndc):
            raise ValueError(f"not an 11-digit NDC: {ndc!r}")

    def one(job):
        path, url = job
        if not path.exists():
            _write(path, _get(url, limiter))

    jobs = [(status_path(cache, n), f"{RXNAV}/ndcstatus.json?" + urllib.parse.urlencode({"ndc": n, "history": "1"}))
            for n in ndcs]
    with ThreadPoolExecutor(threads) as pool:
        for i, _ in enumerate(pool.map(one, jobs), 1):
            if i % 1000 == 0:
                print(f"{i}/{len(jobs)} status answers", file=sys.stderr, flush=True)
    rxcuis = set()
    for ndc in ndcs:
        status = read_status(cache, ndc) or {}
        if status.get("status") in ("ACTIVE", "OBSOLETE", "ALIEN"):
            rxcuis.update(status_rxcuis(status))
    jobs = [(history_path(cache, rx), f"{RXNAV}/rxcui/{rx}/historystatus.json") for rx in sorted(rxcuis, key=int)]
    with ThreadPoolExecutor(threads) as pool:
        list(pool.map(one, jobs))
    return manifest(cache)


def main(argv):
    if len(argv) == 4 and argv[1] == "fetch":
        ndcs = json.loads(Path(argv[2]).read_text())
        count, digest = fetch(sorted(set(ndcs)), argv[3])
        print(json.dumps({"answers": count, "manifest_sha256": digest}))
    elif len(argv) == 3 and argv[1] == "manifest":
        count, digest = manifest(argv[2])
        print(json.dumps({"answers": count, "manifest_sha256": digest}))
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
