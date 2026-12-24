# Reviewed hospital service-change events

`reviewed-events.jsonl` holds one reviewed record per regional hospital service change: an emergency department, maternity unit or inpatient hospital closing, moving or converting, plus a few test cases of other kinds of institutional history (an acquisition, a name change, an insurer network dispute and a change in what a financial filing covers). Each line follows [`event.schema.json`](event.schema.json). The file stays in private storage, including holds and records awaiting approval. Every stage cites its sources.

## What a record says

- **Sites** are linked to the public hospital roster (`../hospital-coverage/roster/sites.jsonl`) when the place is in it (`roster_match: true`). Older hospitals with no roster entry keep `site_id: null` and the name the sources use. Roles: `affected`, `receiving`, `predecessor`, `successor`, `context`.
- **Stages** separate the announcement, the actual service change, the last patient, the Medicare provider termination, property sale, contract succession, reinstatement and name change. Each stage has its own service, dates, precision, status and sources.
  - Four dates stay apart: when a stage was announced (its own `announcement` stage), when it was planned to take effect (`planned`), when it actually happened (`date_start`..`date_end`), and when evidence that it happened became public (`knowable_from`).
  - `precision` is `day`, `month` or `year`. Month and year stages span the whole interval (for example 2015-01-01 to 2015-12-31). A day stage can span several days when sources disagree on the day.
  - `date_kind` is `point` or `interval`. A `point` happened once, on a day known only to lie within its dates, so a date inside that range does not show that it had happened yet. An `interval` (exact days only) was under way throughout, for example an ambulance stationed outside a closed emergency department.
  - `status`: `confirmed` (a primary or contemporaneous source states it), `reported` (a secondary source or one indirect source), `disputed` (sources disagree).
  - `source_ids` cite evidence that the stage happened. A source published before the stage's first possible day can only announce a plan, so it is cited under `planned`, never here.
  - `knowable_from` is the earliest publication date among the stage's own sources, or null when none is dated. For CMS Provider of Services files it is the date data.cms.gov lists for the first file showing the termination. CMS re-posted files from before 2021 later, so for older terminations this date is later than when the information first became public.
  - `evidence_reports_occurrence` is required for a `point` stage whose `knowable_from` falls before the last day of its dates, and allowed nowhere else. Evidence published while a stage could still be ahead may describe a plan, so a person states here what the cited evidence reports as already done. Without that statement the record fails validation.
  - `planned` is null or the intended or expected date given in advance (`date_start`, `date_end`, `precision`, `knowable_from`, `source_ids`, `note`). A plan never shows that a stage happened, began or was completed.
- **Competing evidence** keeps disagreements and superseded plans, with how each was resolved or why it remains open.
- **Sources** are summarized in our own words. `access: open` means we can link and state the facts. `link-only` marks paywalled or reuse-limited sources that we link but do not reproduce.
- **Related research** only lists studies that name a hospital as a study site (`site_relationship`). Such a study is not evidence that the event happened and says nothing about current access.

## Sources and dating

Each stage is dated from its cited sources, preferring state agencies, CMS, the hospital or system, court filings, then local news. An archived copy is cited when the original page is no longer available. Review notes are kept privately outside the repository: the private identifiers, the reasoning behind each decision, the reviewer and method, and short quotes (at most two sentences per source). Private release checks compare decisions with the separate log.

## Decisions

`decision` is a recommendation; the release call is made separately.

- `publish`: site, role, service and dates supported by the cited sources; at least one confirmed stage; only facts and links.
- `hold`: not ready for release, for example an unresolved conflict about the core fact or a doubt about permission.
- `reject`: unsupported, outside the nine counties, a duplicate, or not a change of the stated kind.

The loader (`ops/commons_history.py`) stages only `publish` records and does not publish the decision; held and rejected records are counted and never staged. The loader refuses private review fields as unknown fields, and it rejects text that names a private identifier or describes the private review.

## Checks

```sh
python3 -B -m unittest discover -s scripts/regional-data/history
```

Public CI uses fictional examples. For the real records, follow the [private verification and release procedure](../../../ops/regional-commons.md#what-stays-private). The test validates every line against the schema with the standard library only. It also checks that:

- every stage and competing claim cites a listed source, and every listed source is cited;
- roster matches exist in the roster;
- dates are ISO and consistent with their precision;
- `knowable_from` equals the earliest cited publication date, for a stage and for its plan;
- no stage cites as evidence a source published before the stage could have happened, and no plan cites a source published after;
- intervals have exact first and last days;
- a point stage whose evidence was published before the last day of its dates states what that evidence reports (`evidence_reports_occurrence`), and no other stage does;
- the file carries no private review fields, and no record's text names a private identifier or describes the private review;
- the editorial holds stay held;
- published records are in the nine counties, have an affected site and have a confirmed stage.

`npm run test:regional-data` runs it.

## Publishers

`publishers.json` gives one name and one kind for each publisher spelling in the reviewed events (88 spellings, 77 publishers). The loader writes the one name to `history_sources.publisher`.
