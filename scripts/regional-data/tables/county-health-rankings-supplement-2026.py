#!/usr/bin/env python3
"""Build county-health-rankings-supplement-2026.csv.gz. usage: county-health-rankings-supplement-2026.py RAW_FOLDER [OUT_FILE]  (standard library only; same bytes every run)"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import chr_tables as t  # noqa: E402

if __name__ == "__main__":
    body, n = t.build_supplement(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).with_name("county-health-rankings-supplement-2026.csv.gz")
    t.write(body, out)
    print(n, "rows", out.stat().st_size, "bytes", out)
