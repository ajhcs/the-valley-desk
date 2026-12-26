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
    body: '<div class="drawing" data-drawing="studies" data-from="/studies"><p><a id="fallback" href="?records">Records</a></p></div><button id="outside">Outside</button>' }));
  await page.goto("https://offline.invalid/");
  await page.evaluate(() => {
    const cohort = { dictionary: ["Multiple myeloma", "HIV infection", "Stroke"], studies: [
      ["early", "2012-02-16", "2026-12-01", [0], "TERMINATED"],
      ["conditions", "2001-08-31", "2026-12-01", [1], null],
      ["recent", "2023-09-06", "2026-12-01", [1], null],
      ["older", "2019-09-06", "2026-12-01", [2], null],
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
  await page.keyboard.press("Tab");
  assert.equal(await active(), "fallback");
  await finish(0);
  await page.locator('[data-ready="1"]').waitFor();
  assert.equal(await active(), "fallback");
  await page.keyboard.press("Tab");
  assert.equal(await active(), "view-recruiting");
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
  // A reader can inspect the dated registrations before expanding the list.
  // Keep a tall disclosure open above the toggle, close to the viewport edge.
  await summary.press("Enter");
  await page.locator("details[open] li a").waitFor();
  await page.locator("details[open] ol").evaluate(list => { list.style.height = "240px"; });
  const recent = rows.first().locator("summary");
  assert.match(await recent.innerText(), /1 in 2021–2025/);
  await recent.press("Enter");
  assert.equal(await rows.first().locator("li a").innerText(), "recent");
  await toggle.focus();
  await toggle.evaluate(el => scrollBy(0, el.getBoundingClientRect().top - 100));
  const original = await toggle.elementHandle();
  await page.keyboard.press("Enter");
  assert.equal(await rows.count(), 79);
  assert.equal(await active(), "all-conditions");
  assert.ok(await toggle.evaluate(onScreen));
  assert.ok(await original.evaluate(el => el === document.activeElement));
  assert.equal(await page.locator("details[open]").count(), 2);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Space");
  assert.equal(await rows.count(), 8);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("details[open]").count(), 2);
  await page.goBack();
  await rows.nth(78).waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  // History can remove a group while focus is inside its list.
  const extra = page.locator("#more-conditions summary");
  await extra.press("Enter");
  const link = page.locator("#more-conditions li a");
  await link.waitFor();
  await link.focus();
  await page.goForward();
  await rows.nth(8).waitFor({ state: "detached" });
  assert.equal(await active(), "all-conditions");
  assert.ok(await toggle.evaluate(onScreen));
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("details[open]").count(), 2);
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

test("drawing space lasts only while waiting, even when the script never arrives", async t => {
  const assets = await buildDrawings(["studies","finances"]);
  const browser = await chromium.launch({ args: ["--disable-background-networking"] });
  t.after(() => browser.close());
  for (const [name, width, height, expected] of [
    ["studies",390,844,1008], ["studies",1440,950,752],
    ["finances",1440,950,940], ["finances",1024,720,720],
  ]) {
    const css = assets.find(a => a.name === "drawing-" + name + ".css").source;
    const markup = `<style>${css}</style><div class="drawing" data-drawing="${name}"><p><a href="?records">Records</a></p></div>`;
    for (const javaScriptEnabled of [false,true]) {
      const page = await browser.newPage({ viewport: { width, height }, javaScriptEnabled, reducedMotion: "reduce" });
      await page.setContent(markup);
      const host = page.locator(".drawing");
      const size = async () => (await host.boundingBox()).height;
      await page.keyboard.press("Tab");
      assert.ok(await page.locator("a:focus").count());
      if (javaScriptEnabled) {
        assert.equal(await size(), expected);
        assert.match(await host.evaluate(el => getComputedStyle(el,"::after").content), /Loading/);
        await host.evaluate(el => { el.dataset.ready = "error"; });
        assert.ok(await size() < 100);
        await host.evaluate(el => { delete el.dataset.ready; });
        assert.equal(await size(), expected);
        await page.evaluate(() => document.getAnimations().forEach(a => a.finish()));
      }
      assert.ok(await size() < 100);
      assert.ok(await page.locator("a:focus").count());
      await page.close();
    }
  }
});
