import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The page script needs a browser, so read its ID functions out of it.
const source = readFileSync("graphics/water-sampling/data.js", "utf8"), from = source.indexOf("const KIND ="), to = source.indexOf("export const placeOf"), rest = source.indexOf("/** Our sample IDs leave out");
const { shortId, clean, recordUrl, opensTwo } = new Function(`${source.slice(from, source.indexOf("\nconst near")).concat("\n", source.slice(rest)).replaceAll("export ", "")}\nreturn { shortId, clean, recordUrl, opensTwo };`)() as {
  shortId: (id: string) => string; clean: (r: Record<string, string>) => Record<string, string>; recordUrl: (id: string) => string; opensTwo: (id: string) => boolean };
const { columns, rows } = JSON.parse(readFileSync("graphics/water-sampling/edition.json", "utf8")).tables.records as { columns: string[]; rows: string[][] };
const ids = rows.map((r) => r[columns.indexOf("id")]!), where = (id: string) => new URL(recordUrl(id)).searchParams.get("where");
const start = "20200102-0930", block = "00000000000000";

test("a sample's link finds the state's record without naming its collector", () => {
  assert.ok(from > 0 && to > from);
  assert.equal(where(`${start}-${block}-LCHEM-UNKNOWN-1234567`), `SAMPLE_SID LIKE '${start}-%-${block}-LCHEM-UNKNOWN-1234567'`);
  assert.equal(where(`${start}-${block}-LCHEM-UNKNOWN~2`), `SAMPLE_SID LIKE '${start}-%-${block}-LCHEM-UNKNOWN'`);
  assert.equal(where(`${start}-MI-REACH`), `SAMPLE_SID LIKE '${start}-%-MI-REACH'`);
  assert.ok(ids.every((id) => shortId(id) === id && /^SAMPLE_SID LIKE '\d{8}-\d{4}-%-[^%']+'$/.test(where(id)!)));
});

test("a link that opens both samples of a pair says so, and only those do", () => {
  const shared = new Map<string, number>();
  for (const id of ids) { const w = where(id)!; shared.set(w, (shared.get(w) ?? 0) + 1); }
  for (const id of ids) if (shared.get(where(id)!)! > 1) assert.ok(opensTwo(id));
  assert.equal(new Set(ids.filter(opensTwo).map((id) => where(id))).size, ids.filter((id) => id.includes("~")).length);
  assert.match(readFileSync("graphics/water-sampling/main.js", "utf8"), /D\.opensTwo\(x\.id\)/);
});

test("an earlier table left in a browser's cache shows no login", () => {
  for (const login of ["XTESTER", "X-TESTER", "X_TESTER", "X TESTER", "XTESTER-0123", "XTESTER2"]) {
    const id = `${start}-${login}-${block}-LCHEM-UNKNOWN-1234567`, r = clean({ id, name: "Test Creek", loc: login });
    assert.deepEqual(r, { id: `${start}-${block}-LCHEM-UNKNOWN-1234567`, name: "Test Creek", loc: "" });
    assert.equal(where(id), where(r.id!)); assert.doesNotMatch(recordUrl(id), /TESTER/i);
    assert.equal(clean({ id, name: "Test Creek", loc: "Tester Road bridge" }).loc, "Tester Road bridge");
  }
  assert.equal(shortId(`${start}-XTESTER-MI-REACH`), `${start}-MI-REACH`);
  assert.equal(shortId(`${start}--${block}-HABT-REACH`), `${start}--${block}-HABT-REACH`.replace("--", "-"));
  for (const odd of [`${start}-XTESTER-${block}-OTHER-UNKNOWN`, `${start}-XTESTER-${block}-mi-UNKNOWN`, `${start}-XTESTER-${block}-MI-OTHER`, `${start}-XTESTER-MI~2`, `${start}-XTESTER`, `${start}-XTESTER-${block}-MI-UNKNOWN `, `${start}-X\nTESTER-${block}-MI`]) {
    assert.deepEqual(clean({ id: odd, name: "Test Creek", loc: "XTESTER" }), { id: "", name: "Test Creek", loc: "" }, "an ID in an unknown form is left out");
    assert.equal(recordUrl(odd), "");
  }
  assert.match(source, /near\(w, r\)\) : rows\)\.map\(clean\)/);
});
