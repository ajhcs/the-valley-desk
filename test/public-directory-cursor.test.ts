import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { researchFeed, researchQuery, takeCursor } from "../src/ingest/public-directory-research";

test("a page read from a cursor holds the same listings as the page read by offset", async () => {
  const dir = mkdtempSync(join(process.cwd(), "node_modules", ".research-cursor-"));
  const sqlite = new DatabaseSync(":memory:");
  const queries: { sql: string; args: (number | string)[] }[] = [];
  const db = {
    prepare(sql: string) {
      const all = (...args: (number | string)[]) => {
        queries.push({ sql, args });
        return { results: sqlite.prepare(sql).all(...args) };
      };
      return { all: () => all(), bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
    },
  } as never;
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    const input = join(dir, "papers.jsonl"), refs = join(dir, "refs.json");
    writeFileSync(input, execFileSync("python3", ["ops/research-fixture.py", "--count", "700"], { maxBuffer: 1 << 28 }));
    writeFileSync(refs, execFileSync("python3", ["ops/research-fixture.py", "--institutions"]));
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--publications", input, "--institutions", refs], { encoding: "utf8", maxBuffer: 1 << 28 }));
    const institutions = (sqlite.prepare("SELECT record FROM research_institutions").all() as { record: string }[]).map((row) => JSON.parse(row.record));
    // Listings that share a date are ordered by id on both sides of a page break.
    sqlite.exec("UPDATE research_listings SET activity='2024-05-05', added='2024-05-05' WHERE rowid % 3 = 0");
    const ids = (result: Awaited<ReturnType<typeof researchQuery>>) => result.items.map((item) => (item.record as { id: string }).id);
    const get = (query: string, cursor?: { key: "after" | "before"; value: string }) => researchQuery(db, new URLSearchParams(query), institutions, undefined, cursor);

    // Without stored totals there is no page count to place a cursor in.
    assert.equal((await get("")).cursors, undefined);
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));

    const facets = sqlite
      .prepare("SELECT field,value,count(*) n FROM research_facets WHERE field IN ('institution','topic','county') GROUP BY field,value ORDER BY n DESC")
      .all() as { field: string; value: string; n: number }[];
    const large = `${facets[0].field}=${encodeURIComponent(facets[0].value)}`;
    const small = `${facets.at(-1)!.field}=${encodeURIComponent(facets.at(-1)!.value)}`;
    let walked = 0;
    const first24 = (await get("")).cursors!.last;

    // Sorting whole records held every earlier one in memory, so a deep page could exhaust the database.
    const everything = sqlite.prepare(`SELECT id FROM research_visible WHERE id IN (SELECT id FROM research_facets WHERE field=? AND value=?)
      ORDER BY activity DESC,id LIMIT 24 OFFSET 24`).all(facets[0].field, facets[0].value) as { id: string }[];
    for (const read of [() => get(large + "&page=2&date_from=2000"), () => researchFeed(db, new URLSearchParams(large + "&page=2&date_from=2000"), institutions)]) {
      queries.length = 0;
      const { items } = await read();
      assert.equal(items.length, 24);
      const { sql } = queries.at(-1)!;
      assert.match(sql, /FROM \(SELECT id FROM research_visible WHERE .* LIMIT (24|25|\?) OFFSET \?\) CROSS JOIN research_listings/, "only ids are sorted: " + sql);
    }
    assert.deepEqual(ids(await get(large + "&page=2&date_from=2000")), everything.map((row) => row.id));
    for (const base of ["", "kind=publication", "kind=project", "sort=added", large, large + "&kind=publication", large + "&sort=added", small, small + "&kind=publication"]) {
      const join = (page: number) => [base, page > 1 ? "page=" + page : ""].filter(Boolean).join("&");
      const first = await get(base);
      const pages = Math.max(1, Math.ceil(first.total / 24));
      const byOffset = [first];
      for (let page = 2; page <= pages; page++) byOffset.push(await get(join(page)));
      if (!first.items.length) continue;
      assert.ok(first.cursors, base + " gives cursors");

      // Forward from the first page.
      let here = first;
      for (let page = 2; page <= pages; page++) {
        queries.length = 0;
        here = await get(join(page), { key: "after", value: here.cursors!.last });
        assert.deepEqual(ids(here), ids(byOffset[page - 1]), `${base} page ${page} after`);
        assert.equal(here.page, page);
        assert.equal(queries.at(-1)!.args.at(-1), 0, "a cursor page skips no rows");
        if (base === "" || base === "kind=publication" || base === large) {
          const { sql, args } = queries.at(-1)!;
          const plan = (sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all(...args) as { detail: string }[]).map((row) => row.detail).join("; ");
          assert.match(plan, /SEARCH \w+ USING INDEX research_activity \(activity<\?\)/, `${base || "the whole directory"} starts at the cursor: ${plan}`);
        }
        walked++;
      }
      // The last page, then backward to the first.
      here = await get(base, { key: "before", value: "end" });
      assert.deepEqual(ids(here), ids(byOffset[pages - 1]), `${base} last page`);
      assert.equal(here.page, pages);
      for (let page = pages - 1; page >= 1; page--) {
        here = await get(join(page), { key: "before", value: here.cursors!.first });
        assert.deepEqual(ids(here), ids(byOffset[page - 1]), `${base} page ${page} before`);
      }
    }
    assert.ok(walked > 40, "the fixture spans many pages");

    // Orders without a dependable date, and searches, keep reading by offset.
    for (const query of ["sort=name", "q=fixture", large + "&label=verified"]) {
      const plain = await get(query + "&page=2");
      assert.equal(plain.cursors, undefined, query);
      assert.deepEqual(ids(await get(query + "&page=2", { key: "after", value: "2024-05-05~x" })), ids(plain), query);
    }

    // A cursor without a page past the first is ignored: the address would read as the landing page.
    assert.deepEqual(ids(await get("", { key: "after", value: first24 })), ids(await get("")));

    // A cursor past the end falls back to the page number.
    const second = await get("page=2");
    assert.deepEqual(ids(await get("page=2", { key: "after", value: "0000~x" })), ids(second));

    // Only well-formed cursors are taken, and they leave the query either way.
    const params = new URLSearchParams("kind=publication&page=3&after=2024-05-05~doi%3A10.1%2Fx&before=end");
    assert.deepEqual(takeCursor(params), { key: "after", value: "2024-05-05~doi:10.1/x" });
    assert.equal(params.toString(), "kind=publication&page=3");
    assert.equal(takeCursor(new URLSearchParams("after=%27%20OR%201~x")), undefined);
    assert.deepEqual(takeCursor(new URLSearchParams("before=end")), { key: "before", value: "end" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
