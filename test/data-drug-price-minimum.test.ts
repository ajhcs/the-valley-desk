import assert from "node:assert/strict";
import test from "node:test";
import { limitOverview, limitRegional, minimumPublishers } from "../src/data/drug-price-minimum";

// D135: three publishers at least, otherwise the count and no median anywhere.
const columns = ["rank", "code", "neg_min", "neg_median", "neg_max", "neg_publishers", "cash_median", "cash_publishers"];
const overview = () => ({
  figures: { drugs_with_negotiated: 3, negotiated_below_1: ["A"], negotiated_median_drug: "1.00" },
  drugs: { columns, rows: [[1, "A", "0.5", "0.9", "1.2", 2, "3", 5], [2, "B", "0.8", "1.1", "1.4", 3, "4", 1], [3, "C", "0.9", "1.3", "1.5", 8, null, null]] },
  by_county: { "42017": { negotiated: { A: ["0.9", 2], B: ["1.1", 3] } } },
});

test("the minimum is three publishers", () => assert.equal(minimumPublishers, 3));

test("an overview row below the minimum keeps its count and loses median, lowest and highest", () => {
  const out = limitOverview(overview()) as ReturnType<typeof overview>;
  const [a, b, c] = out.drugs.rows;
  assert.deepEqual([a![2], a![3], a![4], a![5]], [null, null, null, 2]);
  assert.deepEqual([a![6], a![7]], ["3", 5], "the cash figure has five publishers and stays");
  assert.deepEqual([b![3], b![6], b![7]], ["1.1", null, 1], "cash with one publisher goes, negotiated with three stays");
  assert.equal(c![3], "1.3");
  assert.deepEqual(out.by_county["42017"]!.negotiated.A, [null, 2]);
  assert.deepEqual(out.by_county["42017"]!.negotiated.B, ["1.1", 3]);
});

test("the band figures follow the drugs that still show a median", () => {
  const f = (limitOverview(overview()) as ReturnType<typeof overview>).figures as Record<string, unknown>;
  assert.equal(f.drugs_with_negotiated, 2);
  assert.deepEqual(f.negotiated_below_1, []);
  assert.equal(f.negotiated_median_drug, "1.2000");
});

test("a drug's regional kinds lose their figures below the minimum", () => {
  const out = limitRegional({ limit_basis: ["asp"], negotiated: { publishers: 2, median_ratio: "1", min_ratio: "1", max_ratio: "1" }, cash: { publishers: 3, median_ratio: "2", min_ratio: "1", max_ratio: "3" } }) as Record<string, unknown>;
  assert.deepEqual(out.negotiated, { publishers: 2 });
  assert.deepEqual((out.cash as Record<string, unknown>).median_ratio, "2");
  assert.deepEqual(out.limit_basis, ["asp"]);
});

test("a missing or invalid county count cannot authorize a median", () => {
  const result = limitOverview({ by_county: { "42101": { negotiated: {
    A: ["3.50", null], B: { median: "3.50", publishers: 3.5 }, C: ["3.50", "three"],
  } } } });
  assert.deepEqual(result.by_county, { "42101": { negotiated: {
    A: [null, null], B: { median: null, publishers: 3.5 }, C: [null, "three"],
  } } });
});
