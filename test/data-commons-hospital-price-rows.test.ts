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

test("rank columns preserve sparse row values, code quirks, gaps and untouched JSON strings", async () => {
  const { zstdCompressSync } = await import("node:zlib");
  const { columnRowPart } = await import("../src/data/hospital-price-columns");
  const csv = [
    4, [2, 2, 4, 1], [[["a\"b/é", null]], [], [["01", "CPT"]]], [1, 0, [2, 1, 2, 2]],
    true, [[0, ""], [1, "0.010", [3, "7.23%"]], [2, ["0.00", "0"], [0, 0, 1, 0, 0]], [3, ["first", "2", "3", "4", "5"]]], 5,
  ];
  const check = (data: unknown, selected: Partial<{ code: string; uncoded: boolean; format: "csv" | "json"; columns: number | null }> = {},
    inflatedOffset = 0) => {
    const content = Buffer.from(JSON.stringify(data));
    return columnRowPart(zstdCompressSync(content), {
      code: "", uncoded: false, format: "csv", columns: 4,
      inflatedBytes: content.length + inflatedOffset, expectedRows: 5, ...selected,
    });
  };
  const part = check(csv, { code: 'a"b/é' });
  assert.deepEqual([part.number(0), part.number(1), part.number(2)], [4, 8, 11]);
  assert.deepEqual(part.items(0, 2), [
    { n: 4, c: [['a"b/é', null]], v: ["", "0.010", "0.00", "first"] },
    { n: 8, c: [['a"b/é', null]], v: ["", "7.23%", "0", "3"] },
  ]);
  assert.deepEqual(part.items(-1)[0]!.v, ["", "0.010", "0.00", "5"]);
  assert.deepEqual(check(csv, { code: "01" }).items(0), [
    { n: 9, c: [["01", "CPT"]], v: ["", "0.010", "0.00", "4"] },
  ]);
  assert.equal(check(csv, { code: "1" }).length, 0);
  assert.equal(check(csv, { uncoded: true }).number(0), 5);
  const json = csv.slice();
  const raw = '{ "minimum": "0.000", "rate": "1.05%", "negotiated": [1, 2] }';
  json[4] = false;
  json[5] = [0, raw];
  assert.equal(check(json, { format: "json", columns: null }).items(1, 2)[0]!.v, raw);
  for (const [slot, invalid] of [[0, Number.MAX_SAFE_INTEGER], [1, [3, 1, 2, 2]], [3, [0, -1]], [6, 3]] as const) {
    const malformed = csv.slice();
    malformed[slot] = invalid;
    assert.throws(() => check(malformed));
  }
  assert.throws(() => check(csv, { columns: 3 }));
  assert.throws(() => check(csv, {}, -1));
  assert.throws(() => check(csv, {}, 1));
});

test("production packing and Worker selection distinguish null defaults, null exceptions, and empty strings", async () => {
  const { packPriceBlock } = await import("../scripts/regional-data/hospital-full-prices/price-block.mjs");
  const { columnRowPart } = await import("../src/data/hospital-price-columns");
  const fixture: { rows: Item[] } = { rows: Array.from({ length: 20 }, (_, index) => ({
    n: 20 + index,
    c: index === 1 || index === 17 ? [["001", null]] : [],
    v: [index === 17 ? "" : null, index === 1 ? null : "", index === 17 ? null : "0.010"],
  })) };
  const { packed, inflatedLength } = packPriceBlock(fixture, true);
  const part = columnRowPart(packed, { code: "001", uncoded: false, format: "csv", columns: 3,
    inflatedBytes: inflatedLength, expectedRows: fixture.rows.length });
  assert.deepEqual(part.items(0), [fixture.rows[1], fixture.rows[17]]);
});
