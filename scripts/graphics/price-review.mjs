// Keep the original and the December 26 date review available by their exact hashes.
// The checked-in edition.json files reproduce the latter from the archived database.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { deepStrictEqual, ok } from "node:assert/strict";

const read = path => readFileSync(new URL("../../graphics/" + path, import.meta.url), "utf8");
const sha = text => createHash("sha256").update(text).digest("hex");
const { edition, priceReview } = JSON.parse(read("edition.json"));
const { previous_sha256 } = JSON.parse(read("corrections.json"));
const original = JSON.parse(read("pricing/original.json"));
const text = read("pricing/review.json");
const review = JSON.parse(text);
const prefix = "/graphic-resources/" + edition + "/";
export const date = priceReview.date;
export const affected = slug => priceReview.graphics.includes(slug);
export const changes = { path: prefix + "pricing/plan-review-" + date + ".json", bytes: Buffer.byteLength(text), sha256: sha(text) };
ok(review.edition === edition && date === review.review && changes.sha256 === priceReview.sha256);
deepStrictEqual(Object.keys(review.assets).sort(), [...priceReview.graphics, "pricing"].sort());

// Rewriting all the JSON would change unrelated numbers such as 1431.0 to 1431.
// Each edit identifies an exact row by table, offset and contents in the parent file.
export function applyRows(source, patch) {
  const pack = JSON.parse(source);
  ok(sha(source) === patch.previous_sha256 && pack.query_sha256 === patch.query_sha256, "unexpected price edition");
  function replace(before, after) {
    // JavaScript writes 30.0 as 30. If the exact text is missing, use the spelling in the file.
    if (!source.includes(before)) {
      const spelled = before.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?<=[,[]-?\d+)(?=[,\]\\])/g, "(?:\\.0)?");
      before = source.match(new RegExp(spelled))?.[0] ?? before;
    }
    const start = source.indexOf(before);
    ok(start >= 0 && start === source.lastIndexOf(before), "expected one exact price row");
    source = source.slice(0, start) + after + source.slice(start + before.length);
  }
  if (patch.original_query_sha256) {
    replace(patch.query_sha256, patch.original_query_sha256);
    pack.query_sha256 = patch.original_query_sha256;
  }
  for (const [table, edits] of Object.entries(patch.tables)) {
    const { rows, columns } = pack.tables[table];
    let limit = rows.length;
    for (const [index, before, after] of edits.toReversed()) {
      if (before === null) {
        // Add a row ahead of the original row at this index, or at the end.
        ok(Number.isInteger(index) && index >= 0 && index <= limit && rows.length);
        ok(Array.isArray(after) && after.length === columns.length);
        limit = index;
        const end = index === rows.length, beside = JSON.stringify(rows[end ? index - 1 : index]);
        replace(beside, end ? beside + "," + JSON.stringify(after) : JSON.stringify(after) + "," + beside);
        rows.splice(index, 0, after);
        continue;
      }
      ok(Number.isInteger(index) && index >= 0 && index < limit);
      limit = index;
      deepStrictEqual(rows[index], before);
      if (after === null) {
        const value = JSON.stringify(before);
        if (rows.length === 1) replace(value, "");
        else replace(index === rows.length - 1 ? "," + value : value + ",", "");
        rows.splice(index, 1);
      } else {
        ok(Array.isArray(after) && after.length === columns.length);
        replace(JSON.stringify(before), JSON.stringify(after));
        rows[index] = after;
      }
    }
  }
  if (patch.pooled) {
    ok(pack.graphic === "system-prices" && patch.pooled.sql.includes("r.kind = 'negotiated'"));
    const rows = pack.tables.prices.rows;
    const extra = patch.pooled.rows;
    ok(extra.length && extra.every(r => r.length === 3 && r[1] === "negotiated"));
    ok(!rows.some(r => r[1] === "negotiated"));
    const last = JSON.stringify(rows.at(-1));
    replace(last + "]", last + "," + extra.map(r => JSON.stringify(r)).join(",") + "]");
    rows.push(...extra);
  }
  deepStrictEqual(JSON.parse(source), pack);
  ok(sha(source) === patch.sha256, "corrected price table hash mismatch");
  return source;
}

export function priceFiles(slug, name, source) {
  if (!Object.hasOwn(original, slug)) return { name, source };
  const path = old => name.replace(".json", "-" + old + ".json");
  const prior = applyRows(source, original[slug]);
  ok(sha(prior) === previous_sha256["/" + name], "unexpected original table");
  const history = [{ name: path("original"), source: prior }];
  const patch = review.assets[slug];
  if (!patch) return { name, source, history };
  history.push({ name: path("review-2026-12-26"), source });
  return { name: path("review-" + date), source: applyRows(source, patch), alias: name, history };
}

export function checksums(slug) {
  if (!affected(slug)) return;
  return { [slug]: review.assets[slug].sha256, pricing: review.assets.pricing.sha256 };
}

export function addChanges(add) {
  add(changes.path.slice(1), text);
}
