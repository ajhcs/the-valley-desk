"""Regenerate both editions offline from independently checked, dated public facts."""
import csv
import json
from pathlib import Path

here = Path(__file__).resolve().parent
output = here.parents[3] / "public/data-answers/overdoses"
question = "Did Philadelphia record fewer unintentional overdose deaths in 2023 and again in 2024?"
publisher = "Philadelphia Department of Public Health"
early, late = "2025-04-29", "2026-05-11"
annual = dict(key="annual", title="2022–2023 annual surveillance report", publisher=publisher,
              url="https://www.substanceusephilly.com/s/2022_2023-SUPHR-Annual-Surveillance-Report_final.pdf#page=30",
              locator="Pages 5 and 30", announced=early,
              sha256_checked="65a24d9d5a8b5d479ef8e54d72b8b926c8fc542a7821ce003961b66299bac6d1")
statement = dict(key="statement", title="City announcement of the surveillance reports", publisher=publisher,
                 url="https://www.phila.gov/2025-04-29-health-department-releases-reports-on-overdose-crisis/",
                 locator="Opening paragraph and list of reports", published=early)
article = dict(key="follow-up", title="City findings for 2024", publisher=publisher,
               url="https://www.phila.gov/2026-05-11-unintentional-drug-overdose-fatalities-in-philadelphia-in-2024/",
               locator="Key takeaways, opening summary and technical note 1", published=late)


def edition(day):
    later = day == late
    record_id = "philadelphia-unintentional-overdose-2024@" + day
    common = dict(record_id=record_id, evidence_through=day, place="Philadelphia PA",
                  population="Unintentional drug overdose deaths occurring in Philadelphia")
    records = []
    before = None
    for year, deaths, source in [(2022, 1413, annual), (2023, 1310, annual),
                                 (2024, 1069 if later else None, article if later else statement)]:
        change = None if before is None or deaths is None else deaths - before
        records.append(dict(year=year, count=deaths, unit="deaths", change_count=change,
                            change_percent=None if change is None else round(100 * change / before, 1),
                            status="reported" if deaths is not None else "direction_only_preliminary",
                            direction=None if year == 2022 else "decrease", ref=source["key"], url=source["url"]))
        before = deaths
    return dict(**common, question=question, reviewed="2026-12-26", status="reconstruction",
                answer=("Philadelphia recorded 1,069 unintentional drug overdose deaths in 2024, 241 fewer than in 2023. "
                        "That was the second annual decline in a row." if later else
                        "Philadelphia recorded 103 fewer unintentional drug overdose deaths in 2023 than in 2022. "
                        "Preliminary figures suggested another decline in 2024. The city gave no 2024 total in its announcement."),
                answerability=dict(direction_supported=True, exact_2024_city_count=later,
                                   can_compute_both_changes=later,
                                   two_declines="reported" if later else "preliminary_second_decline"),
                method="Subtract the previous year’s count. Divide that difference by the previous count for the percentage change, rounded to one decimal. Blank values and nulls never mean zero.",
                limits="This reconstruction uses selected dated city sources. The dates do not establish when totals first became public. Counts alone cannot establish changes in mortality rates or causes of a decline.",
                rows=records, sources=[annual, statement] + ([article] if later else []))


def main():
    editions = [edition(day) for day in (early, late)]
    for data in editions:
        folder = output / data["evidence_through"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "answer.json").write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
        context = {k: data[k] for k in ("record_id", "evidence_through", "place", "population")}
        with (folder / "counts.csv").open("w", newline="", encoding="utf8") as stream:
            writer = csv.DictWriter(stream, fieldnames=[*context, *data["rows"][0]], lineterminator="\n")
            writer.writeheader()
            writer.writerows({**context, **row} for row in data["rows"])
    (here / "editions.json").write_text(json.dumps(editions, indent=2, ensure_ascii=False) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
