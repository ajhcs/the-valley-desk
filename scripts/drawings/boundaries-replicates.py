"""Rebuild the Philadelphia road margins with python3 scripts/drawings/boundaries-replicates.py B17001_42.csv.zip > drawings/boundaries/replicates.json

Accept the original Census ZIP or the pinned 802-row extract. Both are local.
The display uses percentage points. Pair residuals use a fixed direction.
"""
import csv
import hashlib
import io
import json
import math
from pathlib import Path
import sys
import zipfile

source = "https://www2.census.gov/programs-surveys/acs/replicate_estimates/2024/data/5-year/140/B17001_42.csv.zip"
method = "https://www2.census.gov/programs-surveys/acs/replicate_estimates/2024/documentation/5-year/2020-2024_Variance_Replicate_Table_Documentation.pdf"
archive = "d0ce9ec38d90e8a269a7840bdfdc9500e1c1c18b81b763eadcd44ca94af5dc49"
extract = "6b51ae0e6f1fd6f7790ad37bfa5989281355b5685d269465714f699375f08bb9"
home = json.loads((Path(__file__).resolve().parents[2] / "drawings/boundaries/home.json").read_text())
ids = [t[0] for t in home["tracts"]]
data = Path(sys.argv[1]).read_bytes()
digest = hashlib.sha256(data).hexdigest()
if digest == archive:
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        data = z.read("140/B17001_42.csv")
elif digest != extract:
    raise ValueError("Unrecognized Census snapshot")
wanted = {"1400000US" + t for t in ids}
cells = {(r["GEOID"][9:], r["ORDER"]): r for r in csv.DictReader(io.StringIO(data.decode("utf-8-sig")))
         if r["GEOID"] in wanted and r["ORDER"] in ("1", "2")}


def margin(residuals):
    return 1.645 * math.sqrt(4 / 80 * math.fsum(v * v for v in residuals))


tracts, errors, pairs = {}, {}, {}
for t in ids:
    n, d = cells[t, "2"], cells[t, "1"]
    a, b = int(n["ESTIMATE"]), int(d["ESTIMATE"])
    if b >= 100:
        if not 0 < a < b:
            raise ValueError("Endpoint proportion requires a separate margin method")
        keys = [f"Var_Rep{i}" for i in range(1, 81)]
        for cell in (n, d):
            if round(margin(int(cell[k]) - int(cell["ESTIMATE"]) for k in keys)) != int(cell["MOE"]):
                raise ValueError("Replicates do not reproduce published count margin")
        errors[t] = [100 * (int(n[k]) / int(d[k]) - a / b) for k in keys]
    tracts[t] = [a, int(n["MOE"]) ** 2, b, int(d["MOE"]) ** 2, margin(errors[t]) if t in errors else None]
for i, j, _ in home["pairs"]:
    a, b = sorted((ids[i], ids[j]))
    pairs[a + "-" + b] = margin(x - y for x, y in zip(errors[a], errors[b])) if a in errors and b in errors else None
print(json.dumps(dict(source=source, method=method, sha256=archive, tracts=tracts, pairs=pairs), separators=(",", ":")))
