"""Give every observed code exactly one outcome and attach its published meaning.

Usage:
  python3 -B build.py RAW_ROOT OCCURRENCES.jsonl.gz PRIVATE_OUT [--check]

RAW_ROOT holds the archives pinned in sources.json. OCCURRENCES comes from
observe.py. Repository outputs are written to out/ next to this script;
--check compares them with a fresh build instead. The per-occurrence outcome
list is written to PRIVATE_OUT, which must not exist.
"""

import argparse
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path

from normalize import (HCPCS_SYSTEMS, LOCAL_SYSTEMS, OUTCOMES, UNVERIFIABLE_SYSTEMS, hcpcs_shape, ms_drg,
                       ndc_candidates, resolve_ndc, revenue_code)
import vocab
from vocab_extra import cms_groupers, icd, licensed

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
WINDOW = ("2025-01-01", "2026-12-15")
LISTED_SYSTEMS = ("CPT", "HCPCS", "MS-DRG", "NDC", "ICD10CM", "ICD10PCS", "APC", "HIPPS", "CMG", "TRIS-DRG",
                  "APR-DRG", "RC", "CDT")
# Systems checked by the modules in vocab_extra/, each with its own pins (vocab_extra/sources-<name>.json).
EXTRA = {"icd": icd, "cms_groupers": cms_groupers, "licensed": licensed}
DRG_OVERRIDES = cms_groupers.drg_overrides()


def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def in_effect(start, end, day):
    """True when [start, end] (None = open) contains day, or overlaps WINDOW when day is None."""
    lo, hi = (day, day) if day else WINDOW
    return (start is None or start <= hi) and (end is None or end >= lo)


def quarter_range(quarter):
    year, month = int(quarter[:4]), int(quarter[5:7])
    end_month = month + 2
    last = {3: 31, 6: 30, 9: 30, 12: 31}[end_month]
    return f"{quarter}-01", f"{year}-{end_month:02d}-{last}"


class Vocabulary:
    def __init__(self, raw):
        self.icd, self.groupers, self.licensed = icd.load(raw), cms_groupers.load(raw), licensed.load(raw)
        self.sources = vocab.load_sources()["sources"]
        self.hcpcs, self.hcpcs_snapshots, self.drg = {}, {}, {}
        self.limits = defaultdict(dict)
        self.asp_quarters = defaultdict(set)
        self.awp_limited = defaultdict(set)  # code → quarters whose limit is a share of AWP
        self.crosswalk = defaultdict(lambda: defaultdict(list))
        self.fda_packages, self.fda_products = {}, {}
        for s in self.sources:
            kind = s["kind"]
            if kind == "hcpcs":
                snapshot = vocab.read_hcpcs(raw, s)
                self.hcpcs_snapshots[s["effective_from"][:7]] = snapshot
                for code, rec in snapshot.items():
                    self.hcpcs[code] = rec | {"source": s["id"]}  # display text from the latest quarter
            elif kind == "asp_limits":
                quarter = s["effective_from"][:7]
                for code, value in vocab.read_asp_limits(raw, s).items():
                    self.limits[code][quarter] = value
                    self.asp_quarters[code].add(quarter)
                for code in vocab.read_asp_awp_codes(raw, s):
                    self.awp_limited[code].add(quarter)
            elif kind == "asp_crosswalk":
                quarter = s["effective_from"][:7]
                for hcpcs, ndc, *terms in vocab.read_asp_crosswalk(raw, s):
                    self.crosswalk[(hcpcs, ndc)][tuple(terms)].append(quarter)
                    self.asp_quarters[hcpcs].add(quarter)
            elif kind == "ms_drg":
                self.drg[s["version"]] = {"from": s["effective_from"], "to": s["effective_to"],
                                          "drgs": vocab.read_table5(raw, s)["drgs"], "source": s["id"]}
            elif kind == "rbcs":
                self.rbcs, self.rbcs_families = vocab.read_rbcs(raw, s)
            elif kind == "fda_ndc":
                packages, products, _ = vocab.read_fda(raw, s, s["listing"])
                for ndc, pid in packages.items():
                    self.fda_packages.setdefault(ndc, pid)  # the current listing is read first
                for pid, fields in products.items():
                    self.fda_products.setdefault(pid, fields)
            elif kind == "rxnorm":
                self.rx = vocab.read_rxnorm(raw, s)
        self.crosswalk_ndc = defaultdict(set)
        for hcpcs, ndc in self.crosswalk:
            self.crosswalk_ndc[ndc].add(hcpcs)
        self.listed_ndc = set(self.fda_packages) | set(self.rx["ndc"]) | set(self.crosswalk_ndc)
        self.older_drgs = self._older_drgs()

    def _older_drgs(self):
        """MS-DRG numbers in the repository's v35–v43 weight table, used only to tell retired from unlisted."""
        path = HERE.parent / "hospital-payers" / "cms-ms-drg-weights.csv"
        return {f"{int(line.split(',')[1]):03d}" for line in path.read_text().splitlines()[1:]}

    def hcpcs_quarters(self, code):
        """Quarters whose snapshot lists the code as in effect at some time in that quarter."""
        out = []
        for quarter, snapshot in sorted(self.hcpcs_snapshots.items()):
            rec = snapshot.get(code)
            if rec:
                qs, qe = quarter_range(quarter)
                if (rec["added"] or qs) <= qe and (rec["terminated"] or qe) >= qs:
                    out.append(quarter)
        return out

    def hcpcs_in_effect(self, code, day):
        """Judge a dated file by the snapshot for its quarter (clamped to the pinned range); an undated one by any quarter."""
        quarters = sorted(self.hcpcs_snapshots)
        if day is None:
            return any(in_effect(*quarter_range(q), None) for q in self.hcpcs_quarters(code))
        quarter = day[:5] + f"{(int(day[5:7]) - 1) // 3 * 3 + 1:02d}"
        quarter = max((q for q in quarters if q <= quarter), default=quarters[0])  # the snapshot in force on that day
        rec = self.hcpcs_snapshots[quarter].get(code)
        return rec is not None and in_effect(rec["added"], rec["terminated"], day)

    def drg_versions_at(self, day):
        return [v for v, t in self.drg.items() if in_effect(t["from"], t["to"], day)]

    def asp_in_effect(self, code, day):
        return any(in_effect(*quarter_range(q), day) for q in self.asp_quarters.get(code, ()))


def classify(v, system, code, day):
    """Return (outcome, key) for one occurrence. key is None for local, malformed and unresolved codes."""
    if system in LOCAL_SYSTEMS:
        return "local", None
    if system in HCPCS_SYSTEMS:
        kind, text = hcpcs_shape(code)
        if kind == "malformed":
            return "malformed", None
        if kind == "level1_padded":
            kind = "level1"
        if kind == "cdt":
            return "unverifiable", "CDT:" + text
        if kind == "level2":
            if text not in v.hcpcs:
                return "unlisted", "HCPCS:" + text
            return ("valid" if v.hcpcs_in_effect(text, day) else "not_in_effect"), "HCPCS:" + text
        rec = v.rbcs.get(text)
        if rec is None and text not in v.asp_quarters:
            # RBCS has no codes added after 2025 and no Category II codes, so absence proves nothing.
            return "unverifiable", "CPT:" + text
        live = (rec is not None and in_effect(rec["added"], rec["ended"], day)) or v.asp_in_effect(text, day)
        return ("valid" if live else "not_in_effect"), "CPT:" + text
    if system == "NDC":
        outcome, ndc, _ = resolve_ndc(code, v.listed_ndc)
        return outcome, ("NDC:" + ndc if ndc else None)
    if system in icd.SYSTEMS:
        return icd.classify(v.icd, system, code, day)
    if system == "DRG":
        # Plain 'DRG' holds MS-DRG numbers and, in one rehabilitation file, IRF HIPPS codes.
        route = cms_groupers.route_drg(code)
        if route == "CMG":
            return cms_groupers.classify(v.groupers, "CMG", code, day)
        if route is None:
            return "malformed", None
        system = "MS-DRG"
    if system in cms_groupers.SYSTEMS:
        return cms_groupers.classify(v.groupers, system, code, day)
    if system in ("APR-DRG", "CDT"):
        return licensed.classify(v.licensed, system, code, day)
    if system == "MS-DRG":
        drg = ms_drg(code)
        if drg is None:
            return "malformed", None
        if any(drg in v.drg[ver]["drgs"] for ver in v.drg_versions_at(day)):
            return "valid", "MS-DRG:" + drg
        if any(drg in t["drgs"] for t in v.drg.values()) or drg in v.older_drgs:
            return "not_in_effect", "MS-DRG:" + drg
        return "unlisted", "MS-DRG:" + drg
    if system == "RC":
        rc = revenue_code(code)
        return ("unverifiable", "RC:" + rc) if rc else ("malformed", None)
    if system in UNVERIFIABLE_SYSTEMS:
        text = code.strip().upper()
        return ("unverifiable", f"{system}:{text}") if text else ("malformed", None)
    return "unknown_system", None


def limits(v, code):
    return {q: {"dosage": d, "limit": lim} for q, (d, lim) in sorted(v.limits[code].items())} if code in v.limits else None


def meaning(v, key, refs):
    """Meaning for one listed code. Shared labels go to refs and are cited by id."""
    system, code = key.split(":", 1)
    out = {}
    if system in ("HCPCS", "CPT"):
        rb = v.rbcs.get(code)
        if rb:
            out["rbcs"] = rb["id"]
            refs["rbcs"][rb["id"]] = v.rbcs_families[rb["id"]]
            if system == "CPT":
                out |= {"added": rb["added"], "ended": rb["ended"]}
        rec = v.hcpcs.get(code) if system == "HCPCS" else None
        if rec:
            out |= {"descriptor": rec["long"], "short_descriptor": rec["short"], "source": rec["source"],
                    "in_effect_quarters": v.hcpcs_quarters(code)}
        if limits(v, code):
            out["asp_payment_limits"] = limits(v, code)
    elif system == "NDC":
        pid = v.fda_packages.get(code)
        if pid and pid in v.fda_products:
            out["fda_product"] = pid
            refs["fda_products"][pid] = v.fda_products[pid]
        elif pid:
            out["fda_listed_without_product"] = True
        rx = sorted(v.rx["ndc"].get(code, ()))
        if rx:
            out["rxcui"] = rx
            ingredients = sorted(set().union(*(v.rx["ingredients"](c) for c in rx)))
            out["ingredients"] = ingredients
            for c in rx + ingredients:
                refs["rxnorm"][c] = {"tty": v.rx["tty"].get(c), "name": v.rx["name"].get(c)}
        if code in v.crosswalk_ndc:
            out["asp_hcpcs"] = sorted(v.crosswalk_ndc[code])
    elif system == "MS-DRG":
        out["versions"] = {ver: t["drgs"][code] for ver, t in sorted(v.drg.items()) if code in t["drgs"]}
    elif system in ("ICD10CM", "ICD10PCS"):
        out = icd.meaning(v.icd, key)
    elif system in ("APC", "HIPPS", "CMG", "TRIS-DRG"):
        out = cms_groupers.meaning(v.groupers, key)
    elif system in ("APR-DRG", "RC", "CDT"):
        out = licensed.meaning(v.licensed, key)
    return out


def build(raw, occurrences_path, private_out):
    v = Vocabulary(raw)
    listing = json.loads((HERE / "price-files.json").read_text())
    dates = {f["id"]: f["updated"] for f in listing["files"]}
    receipt = json.loads(Path(occurrences_path).with_suffix(".receipt.json").read_text())
    body = gzip.decompress(Path(occurrences_path).read_bytes())
    if sha256(body).hexdigest() != receipt["output_sha256"]:
        raise SystemExit("occurrence file differs from its receipt")

    codes, distinct = {}, defaultdict(set)
    by_system = defaultdict(lambda: {"occurrences": 0, "rows": 0, "outcomes": Counter(), "outcome_rows": Counter()})
    by_file, ndc_shapes, padded, total, private = defaultdict(Counter), Counter(), Counter(), Counter(), []
    overridden = 0
    headers = defaultdict(lambda: {"occurrences": 0, "rows": 0, "keys": set()})  # valid ICD-10-CM codes not billable that day
    for line in body.decode().splitlines():
        occ = json.loads(line)
        system, code, rows, file_id = occ["system"], occ["code"], occ["rows"], occ["file"]
        # A few files put revenue codes or supply lines under plain 'DRG'; each override is pinned with evidence
        # in vocab_extra/cms_groupers.md.
        override = DRG_OVERRIDES.get((file_id, code)) if system == "DRG" else None
        outcome, key = override[:2] if override else classify(v, system, code, dates[file_id])
        overridden += bool(override)
        if outcome not in OUTCOMES:
            raise AssertionError(outcome)
        total["occurrences"] += 1
        total["rows"] += rows
        s = by_system[system or "(none)"]
        s["occurrences"] += 1
        s["rows"] += rows
        s["outcomes"][outcome] += 1
        s["outcome_rows"][outcome] += rows
        by_file[file_id][outcome] += 1
        if key:
            distinct[(system or "(none)", outcome)].add(key)
        if system == "NDC":
            ndc_shapes[ndc_candidates(code)[0] + ":" + outcome] += 1
        elif system in HCPCS_SYSTEMS and hcpcs_shape(code)[0] == "level1_padded":
            padded[outcome] += 1
        private.append(dumps({"file": file_id, "system": system, "code": code, "rows": rows, "outcome": outcome, "key": key}))
        header = outcome == "valid" and bool(key) and key.startswith("ICD10CM:") and icd.billable(v.icd, key, dates[file_id]) is False
        if header:
            h = headers[system or "(none)"]
            h["occurrences"], h["rows"] = h["occurrences"] + 1, h["rows"] + rows
            h["keys"].add(key)
        if key and key.split(":", 1)[0] in LISTED_SYSTEMS:
            c = codes.setdefault(key, {"files": set(), "rows": 0, "reported_as": Counter(), "outcomes": Counter(),
                                       "not_billable": 0})
            c["not_billable"] += header
            c["files"].add(file_id)
            c["rows"] += rows
            c["reported_as"][system] += 1
            c["outcomes"][outcome] += 1

    # The partition: each occurrence has exactly one outcome, and outcome totals close for occurrences and rows.
    for s in by_system.values():
        assert sum(s["outcomes"].values()) == s["occurrences"] and sum(s["outcome_rows"].values()) == s["rows"]
    assert sum(s["occurrences"] for s in by_system.values()) == total["occurrences"] == receipt["occurrences"]
    assert total["occurrences"] == len(private)

    refs = {"rbcs": {}, "fda_products": {}, "rxnorm": {}}
    code_lines = []
    for key in sorted(codes):
        c = codes[key]
        system, code = key.split(":", 1)
        code_lines.append(dumps({"key": key, "files": len(c["files"]), "occurrence_rows": c["rows"],
                                 "reported_as": dict(c["reported_as"]), "outcomes": dict(c["outcomes"]),
                                 **({"valid_not_billable": c["not_billable"]} if c["not_billable"] else {}),
                                 **meaning(v, key, refs)}))

    observed = {k.split(":", 1)[1] for k in codes if k.startswith(("HCPCS:", "CPT:"))}
    observed_ndc = {k.split(":", 1)[1] for k in codes if k.startswith("NDC:")}
    edge_lines = []
    for (hcpcs, ndc), terms in sorted(v.crosswalk.items()):
        if hcpcs not in observed and ndc not in observed_ndc:
            continue
        edge_lines.append(dumps({"from": ("HCPCS:" if hcpcs[0].isalpha() else "CPT:") + hcpcs, "to": "NDC:" + ndc,
                                 "terms": [{"quarters": sorted(qs), "hcpcs_dosage": t[0], "pkg_size": t[1], "pkg_qty": t[2],
                                            "bill_units": t[3], "bill_units_pkg": t[4]} for t, qs in sorted(terms.items())]}))

    summary = {
        "version": 1,
        "inputs": {
            "sources": [{"id": s["id"], "sha256": s["sha256"]} for s in v.sources],
            "extra_sources": {name: [{"id": s["id"], "sha256": s["sha256"]} for s in module.load_sources()]
                              for name, module in sorted(EXTRA.items())},
            "price_files_sha256": sha256((HERE / "price-files.json").read_bytes()).hexdigest(),
            "occurrences_sha256": receipt["output_sha256"],
            "files_read": len(receipt["files_read"]), "files_missing": receipt["files_missing"],
            "undated_window": list(WINDOW),
            "older_ms_drg_table_sha256": sha256((HERE.parent / "hospital-payers" / "cms-ms-drg-weights.csv").read_bytes()).hexdigest(),
        },
        "totals": {"occurrences": total["occurrences"], "rows": total["rows"], "listed_codes": len(codes),
                   "plain_drg_overrides": overridden,
                   "crosswalk_edges": len(edge_lines)},
        "by_outcome": dict(sorted(sum((s["outcomes"] for s in by_system.values()), Counter()).items())),
        "by_system": {k: {"occurrences": s["occurrences"], "rows": s["rows"],
                          "outcomes": dict(sorted(s["outcomes"].items())),
                          "outcome_rows": dict(sorted(s["outcome_rows"].items())),
                          "distinct_codes": {o: len(distinct[(k, o)]) for o in sorted(s["outcomes"]) if (k, o) in distinct},
                          # A header code (a category with more specific codes under it) is a real, current code,
                          # so it is valid; it cannot be billed, which this counts on each file's date.
                          **({"valid_not_billable": {"occurrences": headers[k]["occurrences"], "rows": headers[k]["rows"],
                                                     "codes": len(headers[k]["keys"])}} if k in headers else {})}
                      for k, s in sorted(by_system.items())},
        "ndc_shapes": dict(sorted(ndc_shapes.items())),
        "cpt_zero_filled": dict(sorted(padded.items())),
        "by_file": {k: dict(sorted(c.items())) for k, c in sorted(by_file.items())},
    }
    outputs = {
        "codes.jsonl": "\n".join(code_lines) + "\n",
        "edges.jsonl": "\n".join(edge_lines) + "\n",
        "rbcs.json": json.dumps(dict(sorted(refs["rbcs"].items())), indent=1, ensure_ascii=False, sort_keys=True) + "\n",
        "rxnorm.json": json.dumps(dict(sorted(refs["rxnorm"].items())), indent=1, ensure_ascii=False, sort_keys=True) + "\n",
        "fda-products.jsonl": "\n".join(dumps({"id": k} | {f: x for f, x in p.items() if x})
                                        for k, p in sorted(refs["fda_products"].items())) + "\n",
        "summary.json": json.dumps(summary, indent=2, ensure_ascii=False) + "\n",
    }
    if private_out:
        private_out.write_bytes(gzip.compress(("\n".join(private) + "\n").encode(), mtime=0))
    return outputs


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("raw", type=Path)
    cli.add_argument("occurrences", type=Path)
    cli.add_argument("private_out", type=Path)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    if args.private_out.exists():
        raise SystemExit("private output exists; choose a new path")
    outputs = build(args.raw, args.occurrences, args.private_out)
    OUT.mkdir(exist_ok=True)
    for name, text in outputs.items():
        target = OUT / name
        if args.check:
            if not target.exists() or target.read_text() != text:
                raise SystemExit(f"{name} differs from a fresh build")
        elif not target.exists() or target.read_text() != text:
            target.write_text(text)
    print(json.dumps(json.loads(outputs["summary.json"])["by_outcome"]))
    print("checked" if args.check else "wrote", ", ".join(outputs))


if __name__ == "__main__":
    main()
