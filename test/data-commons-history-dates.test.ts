// CI uses fictional events. TVD_HISTORY_INPUT exercises the same assertions on the external review set,
// staged with the real loader. Expectations come from the cited sources, not from the output under test:
// - ChristianaCare's July 28, 2025 release only planned a mid-August opening of its new West Grove hospital
//   (https://news.christianacare.org/2025/07/christianacare-hospital-west-grove-to-open-mid-august-2025/);
//   its August 13 notice says the hospital had opened
//   (https://news.christianacare.org/2025/08/christianacare-hospital-west-grove-now-open/). No source gives the first day.
// - On January 1, 2011 Brandywine's 2008 maternity closure had no dated public source and Lourdes Willingboro had one.
// - Crozer-Chester's May 2, 2025 last patient was first reported on May 30, 2025.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker.js";
import { serveCommonsApi, type CommonsDb } from "../src/data/commons";
import { stateAt, type HistoryEvent, type HistoryStage } from "../src/data/commons-history";
import { historyView, siteHistory } from "../src/data/commons-history-view";

const origin = "https://thevalleydesk.org";
const input = process.env.TVD_HISTORY_INPUT;
const closure = input ? "closure:jennersville-2021" : "closure:example-change";
const emergency = input ? "emergency:jennersville-2021" : "emergency:example-change";
const westGrove = input ? "pa:51440101" : "pa:example-new";
const jennersville = input ? "pa:historical-jennersville" : "pa:example-original";
const unknown = input ? "maternity:brandywine-2008" : "maternity:unknown";
const mixed = input ? "maternity:lourdes-willingboro-2010" : "maternity:mixed";
const delayed = input ? "closure:crozer-chester-2025" : "closure:delayed";

type Reviewed = { event_id: string; decision: string; reviewed: Record<string, string>; stages: { knowable_from: string | null }[] } & Record<string, unknown>;
const dir = mkdtempSync(join(tmpdir(), "history-dates-"));
let sql: string;
let raw: string;
try {
  const source = input || join(dir, "examples.jsonl");
  if (!input) writeFileSync(source, execFileSync("python3", ["-B", "test/fixtures/history/cutoffs.py"]));
  raw = readFileSync(source, "utf8");
  execFileSync("python3", ["-B", "ops/commons_history.py", join(dir, "history.sql"), "--input", source]);
  sql = readFileSync(join(dir, "history.sql"), "utf8");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const reviewed: Reviewed[] = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));
const held = reviewed.filter(r => r.decision === "hold").map(r => r.event_id);
assert.equal(held.length, 3);
const db = new DatabaseSync(":memory:");
db.exec(readFileSync("migrations-data/0008_institutional_history.sql", "utf8"));
db.exec(sql);
const d1 = { prepare(statement: string) {
  const all = async (...args: unknown[]) => ({ results: db.prepare(statement).all(...(args as never[])) });
  return { all, bind: (...args: unknown[]) => ({ all: () => all(...args) }) };
} } as unknown as CommonsDb;
const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: d1 } as Record<string, unknown>;
test.after(() => db.close());

const api = (path: string) => serveCommonsApi(new Request(origin + "/api/data/v1" + path), { VALLEY_DATA_DB: d1 }, origin);
const event = async (id: string, asOf: string) => (await (await api(`/history/${encodeURIComponent(id)}?as_of=${asOf}`)).json()).event as HistoryEvent;
const list = async (query: string) => ((await (await api("/history?size=200&" + query)).json()).events as HistoryEvent[]).map((e) => e.event_id);
const reinstatement = (e: HistoryEvent) => e.stages.find((s) => s.stage === "reinstatement")!;
const summary = async (id: string, asOf: string) =>
  (await historyView(d1, new URLSearchParams({ event: id, as_of: asOf }))).content.match(/<p class="history-asof-result">(.+?)<\/p>/)![1]!.replace(/<[^>]*>/g, "");
const rpc = async (args: Record<string, unknown>) => {
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "query_history" };
  const response = await worker.fetch(new Request(origin + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "query_history", arguments: args, _meta: meta } }) }), env, {});
  return (await response.json()).result;
};

function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { rows.at(-1)!.push(field); field = ""; }
    else if (c === "\n") { rows.at(-1)!.push(field.replace(/\r$/, "")); field = ""; rows.push([]); }
    else field += c;
  }
  if (field || rows.at(-1)!.length) rows.at(-1)!.push(field);
  return rows.filter((r) => r.length > 1);
}

test("West Grove: the July 28 plan does not show the new hospital open on July 28 or August 1; the August 13 notice does", async () => {
  for (const id of [closure, emergency]) {
    const before = reinstatement(await event(id, "2025-07-28"));
    assert.equal(before.as_of_state, "planned", `${id} July 28`);
    assert.equal(before.as_of_public, false);
    assert.equal(before.as_of_plan_public, true);
    const first = reinstatement(await event(id, "2025-08-01"));
    assert.equal(first.as_of_state, "planned", `${id} August 1: a cutoff inside the month cannot show the opening`);
    assert.equal(first.as_of_public, false);
    assert.equal(first.knowable_from, "2025-08-13", "evidence that it opened is the August 13 notice, not the July 28 plan");
    assert.equal(first.planned?.knowable_from, "2025-07-28");
    for (const day of ["2025-08-12"]) assert.equal(reinstatement(await event(id, day)).as_of_state, "planned", `${id} ${day}`);
    for (const day of ["2025-08-13", "2025-08-14"]) {
      const s = reinstatement(await event(id, day));
      assert.equal(s.as_of_state, "occurred", `${id} ${day}`);
      assert.equal(s.as_of_public, true);
    }
    // No first day of service is invented: the opening stays dated to the month.
    assert.deepEqual([first.precision, first.date_low, first.date_high], ["month", "2025-08-01", "2025-08-31"]);
    assert.match(first.note ?? "", /[Tt]he sources do not give the first day/);
    assert.match(first.note ?? "", input ? /not a reopening of Jennersville Hospital/ : /not a reopening of Example Hospital/);
  }
  // Everything else in both histories (2021-2022) was public long before; only the reopening is not yet shown.
  assert.match(await summary(closure, "2025-08-01"), /^6 of 7 stages were public on August 1, 2025\. 1 was announced as planned but not yet shown to have happened\.$/);
  assert.match(await summary(emergency, "2025-08-01"), /^4 of 5 stages were public on August 1, 2025\. 1 was announced as planned but not yet shown to have happened\.$/);
  assert.match(await summary(closure, "2025-07-28"), /^6 of 7 /);
  assert.match(await summary(closure, "2025-08-13"), /^7 of 7 /);
  assert.match(await summary(emergency, "2025-08-13"), /^5 of 5 /);
});

test("West Grove stays distinct from the closed Jennersville Hospital in site timelines, exports and the assistant", async () => {
  const e = await event(closure, "2025-08-01");
  assert.equal(e.sites.find((s) => s.site_id === westGrove)?.role, "successor");
  assert.equal(reinstatement(e).site_id, westGrove);
  assert.ok(e.stages.filter((s) => s.stage !== "reinstatement").every((s) => s.site_id === jennersville));
  // West Grove's only own stage is the reopening, so until that was public its timeline shows neither history.
  for (const day of ["2023-01-01", "2025-07-28", "2025-08-01", "2025-08-12"]) assert.deepEqual(await list(`site=${westGrove}&as_of=${day}`), [], day);
  assert.deepEqual((await list(`site=${westGrove}&as_of=2025-08-13`)).sort(), [closure, emergency].sort());
  assert.deepEqual((await list(`site=${jennersville}&as_of=2025-08-01`)).sort(), [closure, emergency].sort());
  assert.deepEqual((await list(`site=${westGrove}`)).sort(), [closure, emergency].sort(), "the full retrospective timeline stays available");
  const page = (await historyView(d1, new URLSearchParams({ event: closure, as_of: "2025-08-01" }))).content;
  assert.match(page, /<li id="stage-7" data-state="planned">[\s\S]*?Later information[\s\S]*?Planned for August 2025 \(mid-August, with the exact date to follow a final state inspection\) · Plan public from July 28, 2025/);
  assert.match(page, /including information made public later; stages not public on August 1, 2025 are marked\./);
  assert.match(page, input ? /West Grove Now Open<\/a> <span>ChristianaCare · August 13, 2025 · [^<]*· Published after August 1, 2025<\/span>/ : /New site open<\/a> <span>Example · August 13, 2025 · [^<]*· Published after August 1, 2025<\/span>/);
  assert.match(page, input ? /<h1>Acute care hospital closure: Jennersville Hospital, West Grove<\/h1>/ : /<h1>Acute care hospital closure: Example Hospital<\/h1>/, "the title reads as words, not the change code");
  assert.ok(!/<h1>[a-z_]+<\/h1>/.test(page));
  const [header, ...rows] = parseCsv(await (await api(`/history/${encodeURIComponent(closure)}?format=csv&as_of=2025-08-01`)).text());
  const row = rows.find((r) => r[header!.indexOf("stage")] === "reinstatement")!;
  const cell = (name: string) => row[header!.indexOf(name)];
  assert.equal(cell("as_of_state"), "planned");
  assert.equal(cell("as_of_public"), "no");
  assert.equal(cell("as_of_plan_public"), "yes");
  assert.equal(cell("knowable_from"), "2025-08-13");
  assert.equal(cell("planned_knowable_from"), "2025-07-28");
  assert.deepEqual(cell("as_of_later_sources")!.split(";").sort(), ["src-11", "src-13"], "the opening's sources were not public on August 1");
  assert.match(cell("planned_citations")!, input ? /West Grove to Open Mid-August 2025\. ChristianaCare, 2025-07-28\./ : /New site planned\. Example, 2025-07-28\./);
  const mcp = await rpc({ event_id: closure, as_of: "2025-08-01" });
  assert.equal(mcp.isError, false);
  assert.equal(reinstatement(mcp.structuredContent.events[0]).as_of_state, "planned");
  assert.match(mcp.structuredContent.events[0].as_of_note, /including information made public after 2025-08-01/);
  const listed = await rpc({ site: westGrove, as_of: "2025-08-01" });
  assert.deepEqual(listed.structuredContent.events, []);
  assert.equal(await siteHistory(d1, "pa:not-a-site"), "");
});

test("January 1, 2011 and May 15, 2025 controls hold", async () => {
  const on2011 = await list("as_of=2011-01-01");
  assert.ok(!on2011.includes(unknown), "Brandywine's maternity closure had no dated public source");
  assert.ok(on2011.includes(mixed));
  assert.match(await summary(mixed, "2011-01-01"),
    /^1 of 2 stages were public on January 1, 2011\. 1 had happened but has no dated public source\.$/);
  assert.equal(await summary(unknown, "2011-01-01"), "0 of 1 stage was public on January 1, 2011. 1 had happened but has no dated public source.");
  assert.match(await summary(delayed, "2025-05-15"), /\d had happened but (?:was|were) not public until later\./,
    "stages that had happened but were not yet public are named");
  const crozer = await event(delayed, "2025-05-15");
  const last = crozer.stages.find((s) => s.stage === "last_patient")!;
  assert.deepEqual([last.date_low, last.knowable_from, last.as_of_state], ["2025-05-02", "2025-05-30", "not_yet_knowable"]);
  assert.equal((await event(delayed, "2025-05-30")).stages.find((s) => s.stage === "last_patient")!.as_of_state, "occurred");
});

test("a stage without a dated public source is never public, and is reported as such once it had certainly happened", async () => {
  const undated = reviewed.filter((r) => r.decision === "publish").flatMap((r) => r.stages.map((s, i) => [r.event_id, i] as const).filter(([, i]) => r.stages[i]!.knowable_from === null));
  assert.ok(undated.length > 0);
  for (const [id, i] of undated) {
    const s = (await event(id, "2026-12-13")).stages[i]!;
    assert.equal(s.as_of_state, "public_date_unknown", `${id} stage ${i + 1}`);
    assert.equal(s.as_of_public, false);
  }
});

test("each as_of summary names every stage exactly once, in a category its state belongs to", async () => {
  const all = (await (await api("/history?size=200")).json()).events as HistoryEvent[];
  const sentence: Record<string, RegExp> = {
    underway: /(\d+) of them (?:was|were) still under way\./,
    not_yet_knowable: /(\d+) had happened but (?:was|were) not public until later\./,
    public_date_unknown: /(\d+) had happened but (?:has|have) no dated public source\./,
    planned: /(\d+) (?:was|were) announced as planned but not yet shown to have happened\./,
    within_bounds: /(\d+) (?:was|were) dated only to a period that includes this day and not yet shown to have happened\./,
    after: /(\d+) had not yet happened\./,
    undated: /(\d+) (?:has|have) no date\./,
  };
  for (const day of ["2003-07-10", "2008-11-05", "2011-01-01", "2019-07-10", "2025-05-15", "2025-08-01", "2026-12-13"]) {
    for (const e of all) {
      const text = await summary(e.event_id, day);
      const states = e.stages.map((s) => stateAt(s, day));
      const n = (state: string) => states.filter((x) => x === state).length;
      const [, shown, total] = text.match(/^(\d+) of (\d+) stages? (?:was|were) public on /)!;
      assert.equal(Number(total), e.stages.length);
      assert.equal(Number(shown), n("occurred") + n("underway"), `${e.event_id} ${day}`);
      for (const [state, pattern] of Object.entries(sentence)) {
        const found = text.match(pattern);
        assert.equal(found ? Number(found[1]) : 0, n(state), `${e.event_id} ${day} ${state}: ${text}`);
      }
    }
  }
});

test("every as_of answer is consistent with the stage evidence, on each boundary and the days around it", async () => {
  const all = (await (await api("/history?size=200")).json()).events as HistoryEvent[];
  const shift = (day: string, by: number) => new Date(Date.parse(day + "T00:00:00Z") + by * 86_400_000).toISOString().slice(0, 10);
  const days = new Set<string>();
  for (const e of all) for (const s of e.stages)
    for (const d of [s.date_low, s.date_high, s.knowable_from, s.planned?.knowable_from]) if (d) for (const by of [-1, 0, 1]) days.add(shift(d, by));
  const publicAt = (s: HistoryStage, day: string) => Boolean(s.knowable_from && s.knowable_from <= day && s.date_low && s.date_low <= day);
  let checked = 0;
  for (const day of [...days].sort()) {
    const listed = new Set(await list("as_of=" + day));
    for (const e of all) {
      const states = e.stages.map((s) => stateAt(s, day));
      // A stage counts as public only on its own evidence, never a plan's, another stage's or a date range's.
      states.forEach((state, i) => {
        const s = e.stages[i]!;
        assert.equal(state === "occurred" || state === "underway", publicAt(s, day), `${e.event_id} stage ${i + 1} on ${day}`);
        if (s.date_kind === "point" && state === "occurred") assert.ok(s.knowable_from! <= day);
        if (state === "within_bounds" || state === "planned") assert.ok(!s.knowable_from || s.knowable_from > day);
      });
      assert.equal(listed.has(e.event_id), states.some((x) => x === "occurred" || x === "underway"), `${e.event_id} listed on ${day}`);
      checked++;
    }
  }
  assert.ok(checked > 1000);
});

test("a stage or service filter with as_of needs that same stage to be public; a later stage never qualifies an earlier one", async () => {
  const all = (await (await api("/history?size=200")).json()).events as HistoryEvent[];
  const shift = (day: string, by: number) => new Date(Date.parse(day + "T00:00:00Z") + by * 86_400_000).toISOString().slice(0, 10);
  const publicAt = (s: HistoryStage, day: string) => Boolean(s.knowable_from && s.knowable_from <= day && s.date_low && s.date_low <= day);
  for (const e of all) for (const s of e.stages) for (const d of [s.knowable_from, s.date_low]) {
    if (!d) continue;
    for (const by of [-1, 0, 1]) {
      const day = shift(d, by);
      const byStage = (await list(`stage=${s.stage}&as_of=${day}`)).includes(e.event_id);
      assert.equal(byStage, e.stages.some((x) => x.stage === s.stage && publicAt(x, day)), `${e.event_id} stage=${s.stage} on ${day}`);
      const byService = (await list(`service=${s.service}&as_of=${day}`)).includes(e.event_id);
      assert.equal(byService, e.stages.some((x) => x.service === s.service && publicAt(x, day)), `${e.event_id} service=${s.service} on ${day}`);
    }
  }
  assert.ok(!(await list("stage=reinstatement&as_of=2025-08-01")).includes(closure));
  assert.ok((await list("stage=reinstatement&as_of=2025-08-13")).includes(closure));
});

test("held records stay out of direct links, lists, exports, site timelines and the assistant; private review text never appears", async () => {
  const everything = await (await api("/history?size=200&format=csv")).text();
  const json = await (await api("/history?size=200")).text();
  for (const id of held) {
    assert.equal((await api("/history/" + encodeURIComponent(id))).status, 404, id);
    assert.equal((await api("/history/" + encodeURIComponent(id) + "?format=csv")).status, 404, id);
    assert.equal((await historyView(d1, new URLSearchParams({ event: id }))).status, 404, id);
    assert.equal((await rpc({ event_id: id })).isError, true, id);
    assert.ok(!everything.includes(id) && !json.includes(id), id);
  }
  // Staged inputs and API responses must exclude private notes.
  for (const r of reviewed) {
    assert.ok(!("register_event_id" in r) && !("decision_reason" in r), r.event_id);
    assert.deepEqual(Object.keys(r.reviewed), ["date"], r.event_id);
  }
  for (const word of ['"decision"', "decision_reason", '"method"', "register_event_id", "history-ed-event:"]) assert.ok(!json.includes(word), word);
  // With the private review notes at hand (HISTORY_REVIEW_NOTES=path), none of their text may reach any output.
  const notes = process.env.HISTORY_REVIEW_NOTES;
  if (!input) return;
  assert.ok(notes, "Set HISTORY_REVIEW_NOTES for the private check");
  for (const line of readFileSync(notes, "utf8").split("\n").filter(Boolean)) {
    const n = JSON.parse(line) as { event_id: string; register_event_id: string | null; decision_reason: string; reviewed: { by: string; method: string } };
    const page = held.includes(n.event_id) ? "" : (await historyView(d1, new URLSearchParams({ event: n.event_id, as_of: "2026-12-13" }))).content;
    for (const text of [n.decision_reason, n.reviewed.method, ...(n.register_event_id && n.register_event_id !== n.event_id ? [n.register_event_id] : [])]) {
      for (const [where, body] of [["json", json], ["csv", everything], ["page", page], ["staging input", raw]] as const)
        assert.ok(!body.includes(text), `${n.event_id}: private text in ${where}`);
    }
  }
});
