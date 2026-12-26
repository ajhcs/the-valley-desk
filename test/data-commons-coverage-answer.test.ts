import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { serveDataAnswer } from "../src/data/commons-answers";

const root = "/discover/data/answers";
const path = root + "/county-coverage/2025";
const dir = "public/data-answers/county-coverage/2025/";
const get = (url: string, method = "GET") => serveDataAnswer(new Request("https://example.org" + url, { method }), "https://example.org", "test", { commons: true });

test("edition links, source notice, study years and dataset metadata remain available without scripts", async () => {
  assert.match(await get(root).text(), /county-coverage\/2025/);
  for (const url of [path, root + "/county-coverage"]) {
    const page = await get(url).text();
    assert.match(page, /38\.6%<\/strong> 95% confidence interval 32\.5%–44\.3%/);
    assert.match(page, /measureid=SLEEP&amp;datavaluetypeid=AgeAdjPrv&amp;year=2022/);
    assert.match(page, /release=regional%3Acdc-swc5-untb%402026-12-21-f70494f4bc185220/);
    assert.match(page, /does not imply endorsement/);
    const dataset = JSON.parse(page.match(/<script id="directory-schema"[^>]*>(.*?)<\/script>/s)![1]!);
    assert.equal(dataset["@type"], "Dataset");
    assert.equal(dataset.temporalCoverage, "2022/2023");
    assert.equal(dataset.distribution.length, 4);
    for (const d of dataset.distribution) assert.ok(readFileSync("public" + new URL(d.contentUrl).pathname).length);
  }
  assert.equal(get(path + "?county=34007&county=42017").status, 400);
  assert.equal(get(path + "?indicator=other").status, 400);
  assert.equal(get(path + "/more").status, 404);
  assert.equal(get(path, "POST").status, 405);
  assert.equal(await get(path, "HEAD").text(), "");
});

test("all 720 county lookups match the downloadable grid, including 350 explicit gaps", async () => {
  const grid = readFileSync(dir + "grid.csv", "utf8").trim().split(/\r?\n/).slice(1);
  assert.equal(grid.length, 720);
  let gaps = 0;
  for (const line of grid) {
    const [indicator, form, year, county, , , , value, low, high, status] = line.split(",");
    const url = path + `?indicator=${indicator}&county=${county}&form=${form}`;
    const page = await get(url).text();
    const answer = page.split('class="answer-value">')[1]!.split("</p>")[0]!;
    assert.ok(page.includes(`${year} survey · County FIPS ${county}`));
    if (status === "reported") {
      assert.equal(answer, `<strong>${value}%</strong> 95% confidence interval ${low}%–${high}%`, url);
      assert.ok(page.includes("CDC observation"));
    } else {
      gaps++;
      assert.match(answer, /Unavailable/);
      assert.doesNotMatch(page, /CDC observation|Desk release record/);
      assert.deepEqual([value, low, high], ["", "", ""]);
    }
  }
  assert.equal(gaps, 350);
});

test("public release checksums include every downloadable format", () => {
  const files = readFileSync(dir + "SHA256SUMS.txt", "utf8").trim().split("\n");
  assert.equal(files.length, 12);
  for (const row of files) {
    const [hash, name] = row.split("  ");
    assert.equal(createHash("sha256").update(readFileSync(dir + name)).digest("hex"), hash);
  }
});
