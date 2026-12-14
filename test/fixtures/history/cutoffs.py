"""Fictional cases for public CI. Run the same checks on the private input before release."""
import json


def sample(event_id, stages, *, hold=False, successor=False):
    sites = [dict(site_id="pa:example-original", name="Example Hospital", role="affected", roster_match=False)]
    if successor:
        sites.append(dict(site_id="pa:example-new", name="New Example Hospital", role="successor", roster_match=False))
    else:
        sites[0]["site_id"] = "pa:example-" + event_id.split(":")[1]
        for stage in stages:
            stage["site_id"] = sites[0]["site_id"]
    sources = {}
    for stage in stages:
        for part in [stage, stage["planned"]]:
            if part is None:
                continue
            for sid in part["source_ids"]:
                sources[sid] = dict(source_id=sid, title={"src-11": "New site open", "src-12": "New site planned"}.get(sid, "Test notice"),
                                    url=f"https://example.org/fixture/{sid}", publisher="Example",
                                    published=None if sid == "src-13" else part["knowable_from"],
                                    locator="Paragraph 1", retrieved="2026-01-01", access="open")
    return dict(event_id=event_id, category=event_id.split(":")[0], change="acute_care_hospital_closure",
                summary="Fictional service changes for date tests.", county_fips=["42029"], sites=sites,
                decision="hold" if hold else "publish", organizations=[], competing_evidence=[], stages=stages,
                sources=list(sources.values()), related_research=[], reviewed={"date": "2026-01-01"})


def point(index, day, public, kind="service_change"):
    return dict(stage=kind, service="inpatient", site_id="pa:example-original", date_kind="point",
                date_start=day, date_end=day, precision="day", knowable_from=public, status="confirmed",
                source_ids=[f"src-{index}"], planned=None, evidence_reports_occurrence=None, note=None)


def examples():
    for category, n in [("closure", 6), ("emergency", 4)]:
        stages = [point(i, f"2021-0{i}-01", f"2021-0{i}-03") for i in range(1, n + 1)]
        opening = point(11, "2025-08-01", "2025-08-13", "reinstatement")
        opening.update(site_id="pa:example-new", date_end="2025-08-31", precision="month",
                       source_ids=["src-11", "src-13"], evidence_reports_occurrence="The new hospital is open.",
                       note="The sources do not give the first day. This is not a reopening of Example Hospital.",
                       planned=dict(date_start="2025-08-01", date_end="2025-08-31", precision="month",
                                    knowable_from="2025-07-28", source_ids=["src-12"],
                                    note="mid-August, with the exact date to follow a final state inspection"))
        yield sample(f"{category}:example-change", stages + [opening], successor=True)
    yield sample("maternity:unknown", [point(1, "2008-12-01", None)])
    yield sample("maternity:mixed", [point(1, "2009-12-03", "2009-12-04", "announcement"), point(2, "2010-04-01", None)])
    yield sample("closure:delayed", [point(1, "2025-05-02", "2025-05-30", "last_patient")])
    for year in range(2000, 2016):
        # A verified interval and a point with year precision behave differently inside the same year.
        interval = point(1, f"{year}-01-01", f"{year}-02-10", "other")
        interval.update(date_kind="interval", date_end=f"{year}-07-01")
        uncertain = point(2, f"{year}-01-01", None)
        uncertain.update(precision="year", date_end=f"{year}-12-31")
        yield sample(f"closure:range-{year}", [interval, uncertain])
    for i in range(3):
        yield sample(f"closure:withheld-{i}", [point(1, "2001-01-01", None)], hold=True)


if __name__ == "__main__":
    for record in examples():
        print(json.dumps(record))
