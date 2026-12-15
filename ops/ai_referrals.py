"""Read aggregate Cloudflare browser page loads for complete UTC days. No raw referrers."""
import argparse
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SITE = ["thevalleydesk.org", "www.thevalleydesk.org"]
PROVIDERS = json.loads((ROOT / "src/lib/ai-sources.json").read_text())
ACCOUNT = json.loads((ROOT / "wrangler.jsonc").read_text())["account_id"]


def fetch(query, token):
    req = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
                                 headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
                                 data=json.dumps({"query": query}).encode())
    with urllib.request.urlopen(req, timeout=45) as response:
        answer = json.load(response)
    if answer.get("errors"):
        raise ValueError("Cloudflare rejected analytics query: " +
                         re.sub(r"[0-9a-f]{32}", "[id]", answer["errors"][0]["message"])[:180])
    accounts = answer["data"]["viewer"]["accounts"]
    if len(accounts) != 1:
        raise ValueError("Account aggregate unavailable")
    return accounts[0]


def read_chunk(start, stop, request):
    """Absence of a category is zero only on a day with observed page loads."""
    days = [(start + dt.timedelta(days=i)).isoformat() for i in range((stop - start).days)]
    if not 1 <= len(days) <= 7:
        raise ValueError("Expect one through seven UTC days")
    domains = [s for group in PROVIDERS.values() for s in group]
    if len(set(domains + SITE)) != len(domains) + len(SITE):
        raise ValueError("Ambiguous source list")
    selectors = {
        "loads": "",
        "external": ",refererHost_notin:" + json.dumps([""] + SITE),
        "internal": ",refererHost_in:" + json.dumps(SITE),
        "identified": ',refererHost_neq:""',
        "matched": ",refererHost_in:" + json.dumps(domains),
        **{key: ",refererHost_in:" + json.dumps(hosts) for key, hosts in PROVIDERS.items()},
    }
    base = (f'datetime_geq:"{start}T00:00:00Z",datetime_lt:"{stop}T00:00:00Z",'
            'requestHost_in:' + json.dumps(SITE))
    series = {day: {} for day in days}
    intervals = {}
    names = list(selectors)
    for offset in range(0, len(names), 8):
        group = names[offset:offset + 8]
        fields = " ".join(name + ":rumPageloadEventsAdaptiveGroups(limit:8,filter:{" +
                          base + selectors[name] + "}){count avg{sampleInterval} dimensions{date}}" for name in group)
        data = request('query {viewer {accounts(filter:{accountTag:"' + ACCOUNT + '"}){' + fields + '}}}')
        for name in group:
            if not isinstance(data.get(name), list):
                raise ValueError("Missing series: " + name)
            for row in data[name]:
                day, n = row["dimensions"]["date"], row["count"]
                if day not in series or name in series[day] or type(n) is not int or n < 0:
                    raise ValueError("Invalid or duplicate aggregate")
                if name == "loads":
                    interval = row["avg"]["sampleInterval"]
                    if type(interval) not in (float, int) or not math.isfinite(interval) or interval < 1:
                        raise ValueError("Invalid sample interval")
                    intervals[day] = interval
                series[day][name] = n
    result = []
    for day, raw in series.items():
        row = {k: raw.get(k, 0) for k in selectors}
        if (row["matched"] != sum(row[k] for k in PROVIDERS) or
                row["identified"] != row["internal"] + row["external"] or
                not row["matched"] <= row["external"] <= row["identified"] <= row["loads"]):
            raise ValueError("Inconsistent estimates on " + day + ". Recheck before reporting.")
        result.append({"day": day, "mean_load_sample_interval": intervals.get(day),
                       **(row if row["loads"] else {"loads": 0, **{k: None for k in selectors if k != "loads"}})})
    return result


def report(start, stop, request):
    if not start < stop <= dt.datetime.now(dt.timezone.utc).date():
        raise ValueError("Use complete UTC days with an exclusive end")
    rows = []
    cursor = start
    while cursor < stop:
        end = min(stop, cursor + dt.timedelta(days=7))
        rows.extend(read_chunk(cursor, end, request))
        cursor = end
    present = [r for r in rows if r["loads"]]
    sums = {k: sum(r[k] for r in present) if present else None for k in rows[0] if k not in ("day", "mean_load_sample_interval")}
    return {"schema": "tvd-browser-referrals-v1", "from": str(start), "until": str(stop),
            "retrieved_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
            "source": "Cloudflare rumPageloadEventsAdaptiveGroups", "hosts": SITE,
            "referrer_hosts": PROVIDERS, "days_with_data": len(present),
            "estimates": True, "max_query_days": 7,
            "totals_on_observed_days": sums, "days": rows}


def landings(start, stop, read):
    """Only observed days. A missing deployment, table or counter must never read as zero."""
    if not start < stop <= dt.datetime.now(dt.timezone.utc).date():
        raise ValueError("Use complete UTC days with an exclusive end")
    daily = []
    day = start
    while day < stop:
        # At most 9 providers x 4 signals x 9 sections x 2 activation states per date.
        rows = read(f"SELECT provider,signal,section,activation,arrivals FROM ai_landings WHERE day='{day.isoformat()}' "
                    "ORDER BY provider,signal,section,activation")
        measures = {mode: {"ai_referrer": 0, "tag_only": 0, "conflict": 0, "other_referrer": 0}
                    for mode in ("reported", "unknown")}
        for item in rows:
            provider, signal, n = item["provider"], item["signal"], item["arrivals"]
            if (provider not in {*PROVIDERS, "other"} or type(n) is not int or n <= 0 or
                    signal not in {"tag", "conflict", "both", "referrer"} or
                    (provider == "other" and signal in {"tag", "both"})):
                raise ValueError("Incompatible counter row")
            key = ("conflict" if signal == "conflict" else "tag_only" if signal == "tag" else
                   "other_referrer" if provider == "other" else "ai_referrer")
            measures[item["activation"]][key] += n
        daily.append({"day": day.isoformat(), "totals": measures if rows else None, "counts": rows})
        day += dt.timedelta(days=1)
    return {"schema": "tvd-worker-landings-v1", "from": str(start), "until": str(stop),
            "source": "the-valley-desk.ai_landings", "days": daily}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("start", type=dt.date.fromisoformat)
    parser.add_argument("stop", type=dt.date.fromisoformat, help="exclusive UTC end")
    parser.add_argument("--wrangler", action="store_true", help="use the local Wrangler session")
    parser.add_argument("--landings", action="store_true", help="read the optional Worker counters via Wrangler")
    args = parser.parse_args()
    if args.landings:
        from daily_d1 import D1
        db = D1(ROOT)
        print(json.dumps(landings(args.start, args.stop, lambda sql: db.rows(sql, "ai-landings")), indent=2))
        return
    if args.wrangler:
        import tomllib
        token = tomllib.loads((Path.home() / ".wrangler/config/default.toml").read_text())["oauth_token"]
    else:
        token = os.environ["CLOUDFLARE_API_TOKEN"]
    print(json.dumps(report(args.start, args.stop, lambda q: fetch(q, token)), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, TypeError, IndexError, RuntimeError) as exc:
        sys.exit("Referrals report unavailable. " + str(exc))
