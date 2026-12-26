"""Probe the public directory independently of GitHub Actions. No credentials."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

URL = "https://thevalleydesk.org/discover/new"
# One ten-minute interval plus retry and scheduling headroom.
MAX_AGE = 13 * 60


def probe():
    try:
        result = subprocess.run(
            ["/usr/bin/curl", "--disable", "--silent", "--max-time", "15",
             "--max-filesize", "4194304", "--header", "Cache-Control: no-cache",
             "--write-out", "\n%{http_code}", URL],
            capture_output=True, timeout=18, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return "transport"
    if result.returncode:
        return "transport"
    body, _, status = result.stdout.rpartition(b"\n")
    if status != b"200":
        return "http"
    if b"directory temporarily unavailable" in body.lower():
        return "unavailable"
    if "What’s new".encode() not in body:
        return "missing_heading"
    return "up"


def read_last(path):
    try:
        value = json.loads(path.read_text())
        if (type(value["checked"]) is int and value["checked"] > 0
                and type(value["attempts"]) is int and 1 <= value["attempts"] <= 3
                and type(value["gap_before_check"]) is bool
                and value["result"] in ("up", "http", "missing_heading", "transport", "unavailable")):
            return value
    except FileNotFoundError:
        return None
    except (KeyError, TypeError, ValueError):
        pass
    return {"checked": 0, "result": "invalid"}


def stale(last, now):
    return last is None or not 0 <= now - last["checked"] <= MAX_AGE


def check(path, *, status_only=False):
    last = read_last(path)
    if status_only:
        if stale(last, time.time()):
            print("Missing or stale directory check")
            return 2
        print(json.dumps(last))
        return 0 if last["result"] == "up" else 1

    missed = last is not None and stale(last, time.time())
    if missed:
        print("<3>Directory monitor missed a scheduled check or lost valid state", flush=True)

    for attempt in range(1, 4):
        result = probe()
        if result == "up":
            break
        if attempt < 3:
            time.sleep(10)

    record = {"checked": int(time.time()), "result": result, "attempts": attempt,
              "gap_before_check": missed}
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        json.dump(record, tmp)
    os.replace(tmp.name, path)
    print(("<6>" if result == "up" else "<3>") + json.dumps(record))
    return 0 if result == "up" else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("state", type=Path, help="private file for the latest probe")
    parser.add_argument("--status", action="store_true", help="check freshness without a request")
    args = parser.parse_args()
    raise SystemExit(check(args.state, status_only=args.status))
