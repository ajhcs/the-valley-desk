// Run from the project root with Playwright installed or PLAYWRIGHT_MODULE set.
import assert from "node:assert/strict";
import test from "node:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { buildDrawings } = await import(process.cwd() + "/scripts/drawings/build.mjs");

test("a pending study view retires its old controls and stale reads cannot clobber focus or details", async t => {
  const script = (await buildDrawings(["studies"])).find(a => a.name === "drawing-studies.js").source;
  const browser = await chromium.launch({ args: ["--disable-background-networking"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  page.setDefaultTimeout(3000);
  await page.route("**/*", route => route.fulfill({ contentType: "text/html",
    body: '<div class="drawing" data-drawing="studies" data-from="/studies"></div><button id="outside">Outside</button>' }));
  await page.goto("https://offline.invalid/");
  await page.evaluate(() => {
    const cohort = { dictionary: ["Multiple myeloma", "HIV infection"], studies: [
      ["early", "2012-02-16", "2026-12-01", [0], "TERMINATED"],
      ["conditions", "2001-08-31", "2026-12-01", [1], null],
      ["recent", "2023-09-06", "2026-12-01", [1], null],
    ] };
    window.pending = [];
    window.fetch = url => new Promise(resolve => pending.push(status => resolve({
      ok: status === 200, status, json: async () => url.endsWith("cohorts") ? cohort : { studies: [] },
    })));
  });
  const finish = (index, status = 200) => page.evaluate(([i, code]) => pending.splice(i, 1)[0](code), [index, status]);
  const click = id => page.locator("#" + id).click();
  const summary = page.locator("summary").first();
  const active = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
  await page.addScriptTag({ content: script });
  await finish(0);
  await click("view-early");
  assert.equal(await page.locator("select").count(), 0);
  await finish(0);
  await click("finished");
  assert.equal(await active(), "finished");
  await click("view-conditions");
  assert.equal(await summary.count(), 0);
  assert.equal(await active(), "view-conditions");
  await page.keyboard.press("Tab");
  assert.equal(await active(), "outside");
  await finish(0);
  assert.equal(await active(), "outside");
  const onScreen = el => el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < innerHeight;
  assert.ok(await page.locator("#outside").evaluate(onScreen));
  const rows = page.locator(".condition");
  const toggle = page.locator("#all-conditions");
  assert.doesNotMatch(await page.locator(".app").innerText(), /\[object /);
  assert.equal(await rows.count(), 8);
  assert.equal(await rows.first().locator("h3").innerText(), "HIV and AIDS");
  const recent = rows.first().locator("summary");
  assert.match(await recent.innerText(), /1 in 2021–2025/);
  await recent.press("Enter");
  assert.equal(await rows.first().locator("li a").innerText(), "recent");
  await toggle.press("Enter");
  assert.equal(await rows.count(), 79);
  assert.equal(await active(), "all-conditions");
  assert.ok(await toggle.evaluate(onScreen));
  await toggle.press("Enter");
  assert.equal(await rows.count(), 8);
  await click("view-recruiting");
  assert.equal(await summary.count(), 0);
  await click("view-conditions");
  assert.equal(await page.evaluate(() => pending.length), 2);
  await finish(1);
  await summary.press("Enter");
  const item = page.locator("details[open] li a");
  await item.waitFor();
  await finish(0, 503);
  assert.equal(await item.textContent(), "conditions");
  assert.equal(await active(), "SUMMARY");
  await click("view-early");
  await click("view-recruiting");
  await finish(1);
  await finish(0);
  assert.equal(await active(), "view-recruiting");
  assert.equal(await page.locator("select").count(), 3);
  await click("view-early");
  await finish(0, 503);
  await page.getByText("Study comparison unavailable.", { exact: false }).waitFor();
  await click("view-early");
  await finish(0);
  assert.equal(await active(), "view-early");
  assert.equal(await page.locator("#finished").count(), 1);
});
