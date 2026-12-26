// After npm run build, run node --import tsx/esm --test scripts/graphics/affiliations.browser.mjs.
// Install Playwright or set PLAYWRIGHT_MODULE to its ESM entry point.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const { chromium, firefox, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { default: worker } = await import(process.cwd() + "/worker.js");
const origin = "https://offline.invalid";
const list = "/discover/works?kind=publication";
const id = "rowan-virtua-college";
const profile = "/discover/institution/" + id;
const selected = list + "&institution=" + id;

async function publications() {
  const sql = new DatabaseSync(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "affiliations-"));
  try {
    const python = (...args) => execFileSync("python3", ["-B", ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
    const first = JSON.parse(python("ops/research-fixture.py", "--institutions"));
    const second = { ...first, id: "fixture-college", name: "Fixture College", aliases: [], sites: [], outside: true };
    const third = { ...second, id, name: "Fixture University" };
    // A unique third affiliation below the fold makes the return destination unambiguous.
    const papers = python("ops/research-fixture.py", "--count", "12").trim().split("\n").map((line, i) => ({
      ...JSON.parse(line), published: new Date(Date.UTC(2026, 11, 1 - i)).toISOString().slice(0, 10),
      institutions: i === 9 ? [first.id, second.id, id] : [first.id], published_as: null, preprint_of: null,
    }));
    const input = join(dir, "papers.jsonl"), refs = join(dir, "refs.jsonl");
    for (const [path, rows] of [[input, papers], [refs, [first, second, third]]]) {
      writeFileSync(path, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    }
    for (const path of ["ops/directory-removals.sql", "migrations/0046_research_directory.sql"]) {
      sql.exec(readFileSync(path, "utf8"));
    }
    sql.exec(python("ops/load-research.py", "--publications", input, "--institutions", refs));
    sql.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const db = { prepare(statement) {
      const all = (...args) => ({ results: sql.prepare(statement).all(...args) });
      return { all, bind: (...args) => ({ all: () => all(...args) }) };
    } };
    const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db };
    const pages = new Map();
    for (const path of [list, profile, selected]) {
      const response = await worker.fetch(new Request(origin + path), env, {});
      assert.equal(response.status, 200, path);
      pages.set(origin + path, { headers: Object.fromEntries(response.headers), body: await response.text() });
    }
    return pages;
  } finally {
    sql.close();
    rmSync(dir, { recursive: true });
  }
}

const pages = await publications();
function offline(route) {
  const url = new URL(route.request().url());
  url.hash = "";
  if (pages.has(url.href)) return route.fulfill(pages.get(url.href));
  if (url.origin !== origin || !/^[a-z0-9.-]+\.(css|js|woff2|svg|png)$/.test(basename(url.pathname))) return route.abort();
  return route.fulfill({ path: join("dist", basename(url.pathname)) });
}

const focused = locator => locator.evaluate(element => element === document.activeElement);
async function filters(page) {
  const apply = page.locator("#research-filters .filter-submit");
  assert.ok(await apply.isVisible(), "Apply must remain visible");
  // Start outside the details so a visible but keyboard-inaccessible row fails.
  await page.locator('#research-form input[name="q"]').focus();
  for (let i = 0; i < 20 && !await focused(apply); i++) await page.keyboard.press("Tab");
  assert.ok(await focused(apply), "Tab must reach Apply from the search input");
  return (await page.locator("#research-filters").boundingBox()).height;
}

async function submit(page, scripts) {
  // Intercept the real GET and inspect its successful controls. The response
  // itself is a fixture, so only the outgoing request is under test here.
  const requested = [];
  await page.route(url => url.origin === origin && url.pathname === "/discover/works", route => {
    requested.push(new URL(route.request().url()).searchParams);
    return route.fulfill(pages.get(origin + list));
  });
  const query = page.locator('#research-form input[name="q"]');
  await query.fill("trial & follow-up");
  await page.locator("#research-filters .filter-submit").press("Enter");
  await page.waitForURL(url => url.searchParams.get("q") === "trial & follow-up");
  assert.equal(requested.length, 1);
  assert.deepEqual(requested[0].getAll("institution"), [id]);
  assert.deepEqual(requested[0].getAll("kind"), ["publication"]);
  // The new document starts with a native disclosure again on older browsers.
  const toggle = page.locator("#research-filters:not([open]) > summary");
  if (await toggle.isVisible()) await toggle.press("Enter");
  await page.locator('#research-filters select[name="institution"]').selectOption(id);
  if (!scripts) await page.locator("#research-filters .filter-submit").click();
  await page.waitForURL(url => url.searchParams.get("institution") === id && !url.searchParams.get("q"));
  assert.equal(requested.length, 2);
  assert.deepEqual(requested[1].getAll("institution"), [id]);
  assert.deepEqual(requested[1].getAll("kind"), ["publication"]);
}

async function affiliations(page, scripts) {
  const details = page.locator("details.more-institutions");
  const summary = details.locator("summary");
  const link = details.locator('a[href="' + profile + '"]');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fits());
  assert.equal(await details.getAttribute("open"), null);
  await summary.press("Enter");
  await page.keyboard.press("Tab");
  assert.ok(await focused(details.locator("a").first()));
  await page.keyboard.press("Tab");
  assert.ok(await focused(link));
  assert.ok(await fits());
  await summary.press("Space");
  assert.ok(await link.isHidden());

  await summary.click();
  await link.click();
  await page.waitForURL(origin + profile);
  const back = page.locator("[data-results-back]").first();
  assert.equal(await back.getAttribute("href"), scripts ? list + "#desk-return" : "/discover/works");
  if (scripts) {
    await back.click();
    await page.waitForURL(origin + list);
    assert.ok(await focused(link));
    assert.ok(await link.isVisible());
    await page.waitForFunction(() => {
      const rect = document.activeElement.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    });
  }
  await page.goto(origin + selected);
  assert.ok(await link.isVisible(), "selected affiliation is revealed by the server");
  assert.ok(await fits());
}

for (const engine of [chromium, firefox, webkit]) {
  test(engine.name() + " publication filters and affiliations", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    await t.test("wide filters without scripts or ::details-content", async t => {
      const page = await browser.newPage({ viewport: { width: 667, height: 375 }, javaScriptEnabled: false, serviceWorkers: "block" });
      t.after(() => page.close());
      page.setDefaultTimeout(5000);
      await page.route("**/*", offline);
      // Emulate a browser that discards this selector and rejects its feature query.
      let served = false;
      await page.route("**/directory.css", route => {
        served = true;
        const css = readFileSync("dist/directory.css", "utf8").replaceAll("::details-content", "::unsupported-pseudo");
        return route.fulfill({ contentType: "text/css", body: css });
      });
      await page.goto(origin + selected);
      assert.ok(served);
      const toggle = page.locator("#research-filters > summary");
      assert.ok(await toggle.isVisible(), "the fallback must offer an opener");
      await toggle.press("Enter");
      await filters(page);
      await submit(page, false);
    });
    await t.test("a delayed search script and rotation keep a focused filter open", async t => {
      const page = await browser.newPage({ viewport: { width: 375, height: 667 }, serviceWorkers: "block" });
      t.after(() => page.close());
      page.setDefaultTimeout(5000);
      await page.route("**/*", offline);
      const gate = Promise.withResolvers();
      await page.route("**/directory-search.js", async route => {
        await gate.promise;
        await offline(route);
      });
      await page.goto(origin + selected, { waitUntil: "commit" });
      const field = page.locator('#research-filters select[name="institution"]');
      try {
        await page.locator("#research-filters > summary").press("Enter");
        await field.focus();
        assert.ok(await focused(field));
        assert.equal(await page.locator("html.directory-js").count(), 0);
      } finally {
        gate.resolve();
      }
      await page.waitForLoadState();
      assert.equal(await page.locator("html.directory-js").count(), 1);
      assert.ok(await field.isVisible() && await focused(field), "the script must respect an open phone filter");
      for (const [width, height] of [[667, 375], [375, 667]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        assert.ok(await field.isVisible() && await focused(field), "rotation must preserve the focused filter");
      }
    });
    for (const width of [320, 768, 1440]) {
      let initialHeight;
      for (const javaScriptEnabled of [false, true]) {
        await t.test(width + "px with scripts " + (javaScriptEnabled ? "on" : "off"), async t => {
          const page = await browser.newPage({ viewport: { width, height: 800 }, javaScriptEnabled, serviceWorkers: "block" });
          t.after(() => page.close());
          page.setDefaultTimeout(5000);
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          await page.route("**/*", offline);
          await page.goto(origin + list);
          if (width === 768) {
            const height = await filters(page);
            t.diagnostic("Filter height " + height + "px");
            if (!javaScriptEnabled) initialHeight = height;
            else assert.ok(Math.abs(height - initialHeight) < 1, "scripts must preserve filter height");
          }
          await affiliations(page, javaScriptEnabled);
          if (width === 768) await submit(page, javaScriptEnabled);
          assert.deepEqual(errors, []);
        });
      }
    }
  });
}
