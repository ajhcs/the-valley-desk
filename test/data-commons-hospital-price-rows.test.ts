import assert from "node:assert/strict";
import test from "node:test";
import { rowPart, type Item } from "../src/data/hospital-price-rows";

const rows: Item[] = [
  { n: 4, c: [["99213", "CPT"]], v: ["99213", "CPT", "Visit, \"office\"", "12.50"] },
  { n: 5, c: [], v: ["", "", "text with {\"n\":9,\"c\":[[\"99213\",\"CPT\"]],\"v\":[]}", "},{"] },
  { n: 7, c: [["J1", "HCPCS"], ["99213", null]], v: ["a\\", "{ \"n\":", "]}", "{"] },
  { n: 8, c: [["99213A", "99213"]], v: ["99213", "Ünïcode ☃ \u2028", "\t\n", "{}"] },
  { n: 12, c: [["a\"b/é", "LOCAL"]], v: JSON.stringify({ code: "99213", v: [{ n: 4, c: [["99213"]] }, "\\\""] }) },
  { n: 13, c: [["99213", "CPT"]], v: "" },
];
const codes = ["", "99213", "J1", "99213A", "CPT", "a\"b/é", "n", "v", "none", "9921"];
const picked = (all: Item[], code: string, uncoded: boolean) =>
  all.filter(r => code ? r.c.some(([v]) => v === code) : uncoded ? !r.c.length : true);

function same(text: string, label: string) {
  const all = (JSON.parse(text) as { rows: Item[] }).rows;
  for (const code of codes) for (const uncoded of code ? [false] : [false, true]) {
    const want = picked(all, code, uncoded), part = rowPart(text, code, uncoded), where = label + " " + code + uncoded;
    assert.equal(part.length, want.length, where);
    assert.deepEqual(part.items(0), want, where);
    assert.deepEqual(want.map((_, i) => part.number(i)), want.map(r => r.n), where);
    assert.deepEqual(part.items(1, 2), want.slice(1, 2), where);
  }
}

/** The length of the longest text handed to JSON.parse. */
function longestParse(t: { mock: typeof test.mock }, run: () => void) {
  const parse = t.mock.method(JSON, "parse");
  run();
  const longest = Math.max(0, ...parse.mock.calls.map(call => String(call.arguments[0]).length));
  parse.mock.restore();
  return longest;
}

test("picking rows out of a part gives what parsing all of it gives", () => {
  const compact = JSON.stringify({ rows });
  same(compact, "compact");
  // Each order, so quotes, brackets and braces sit beside every kind of row boundary.
  for (let i = 1; i < rows.length; i++) same(JSON.stringify({ rows: [...rows.slice(i), ...rows.slice(0, i)] }), "from " + i);
  same(JSON.stringify({ rows: [] }), "empty");
  same(JSON.stringify({ rows: rows.slice(0, 1) }), "one row");
  // The same data as another writer could lay it out.
  same(JSON.stringify({ rows }, null, 2), "indented");
  same(compact.replaceAll('},{"n":', '}, {"n":'), "space between rows");
  same(compact.replaceAll('},{"n":', '} ,{"n":'), "space after a row");
  same(compact.replace('},{"n":7', '},{ "n":7'), "one spaced row");
  same(compact.replace('"c":[["J1"', '"c": [ ["J1"'), "spaced codes");
  same(compact.replace(',"v":["99213","CPT"', ' , "v" : ["99213","CPT"'), "spaced values");
  same(compact.replaceAll("]}", "] }") + "\n", "space before a brace");
  same(JSON.stringify({ rows: rows.map(({ n, c, v }) => ({ c, v, n })) }), "other key order");
  same(JSON.stringify({ rows: rows.map(({ n, c, v }) => ({ n, v, c })) }), "values first");
  same(compact.replace("99213", "\\u00399213"), "escaped digit");
  same(compact.replaceAll("é", "\\u00e9"), "escaped letter");
  same(JSON.stringify({ rows, more: [] }), "another key");
  same(JSON.stringify({ rows: [{ ...rows[0], more: [{ n: 1 }] }, ...rows.slice(1)] }), "nested object");
});

test("a part in the stored layout is not parsed whole", t => {
  const many = Array.from({ length: 500 }, (_, i): Item => ({ n: i, c: [[String(i % 250), "CPT"]], v: ["1", "x".repeat(50)] }));
  const text = JSON.stringify({ rows: many });
  const one = longestParse(t, () => assert.equal(rowPart(text, "7").items(0).length, 2));
  assert.ok(one < 200, "parsed " + one);
  const spaced = longestParse(t, () => assert.equal(rowPart(text.replaceAll('},{"n"', '}, {"n"'), "7").items(0).length, 2));
  assert.ok(spaced > text.length, "parsed " + spaced);
});

test("a part cut short at any point is refused", () => {
  const text = JSON.stringify({ rows });
  for (let end = 0; end < text.length; end++) for (const code of ["", "99213", "none"]) {
    assert.throws(() => rowPart(text.slice(0, end), code), SyntaxError, `${end} ${code}`);
  }
});

test("an otherwise valid selected row cannot hide malformed code syntax in a matching row", () => {
  const damaged = '{"rows":[{"n":1,"c":[["A","CPT"]],"v":["safe"]},{"n":2,"c":[["A","CPT"],],"v":["bad header"]},{"n":3,"c":[["A","CPT"]],"v":["safe end"]}]}';
  assert.throws(() => rowPart(damaged, "A").items(0, 1), SyntaxError);
});
