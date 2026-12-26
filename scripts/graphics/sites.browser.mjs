// After npm run build, run node --import tsx/esm --test scripts/graphics/sites.browser.mjs.
// Install Playwright or set PLAYWRIGHT_MODULE to its ESM entry point.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
const { chromium, firefox, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { serveCommonsPage } = await import(process.cwd() + "/src/data/commons.ts");
const origin = "https://offline.invalid";

async function hospitals() {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
    const id = "regional:pa-hospitals-2025";
    sql.prepare("INSERT INTO datasets VALUES(?,?,'Publisher','https://example.org/sites',NULL,'','','places','2026-12-01',NULL,4,'r')").run(id, "Hospitals");
    const place = sql.prepare("INSERT INTO places VALUES(?,?,?,'Hospital','1 Main St','Town','19000','42091',?,?,'','{}')");
    place.run(id, "51290101", "LOWER PROVIDENCE", 39.95, -75.16);
    place.run(id, "197201", "SUBURBAN COMMUNITY HOSPITAL", 39.95, -75.16);
    place.run(id, "nearby", "Third listing", 39.951, -75.16);
    place.run(id, "distant", "Fourth listing", 40.20, -75.40);
    const db = { prepare(statement) {
      const all = async (...args) => ({ results: sql.prepare(statement).all(...args) });
      return { all, bind: (...args) => ({ all: () => all(...args) }) };
    } };
    const response = await serveCommonsPage(new Request(origin + "/discover/data?places=" + id), { VALLEY_DATA_DB: db }, origin);
    assert.equal(response.status, 200);
    return await response.text();
  } finally { sql.close(); }
}

for (const engine of [chromium, firefox, webkit]) {
  test(engine.name() + " keeps adjacent and overlapping site choices distinct", async t => {
    const body = await hospitals();
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 320, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/discover/data") return route.fulfill({ contentType: "text/html", body });
      if (!/^\/[a-z0-9.-]+\.(css|js|woff2|svg|png)$/.test(url.pathname)) return route.abort();
      return route.fulfill({ path: "dist" + url.pathname });
    });
    await page.goto(origin + "/discover/data?places=regional:pa-hospitals-2025");
    const row = key => page.locator('li[data-site-key="' + key + '"]');
    const locate = key => row(key).getByRole("link", { name: /on map/i });
    const dialog = page.getByRole("dialog");
    const closed = dialog.getByRole("link", { name: /SUBURBAN COMMUNITY HOSPITAL/ });
    const other = dialog.getByRole("link", { name: /LOWER PROVIDENCE/ });
    const focus = locator => locator.evaluate(e => e === document.activeElement);
    const dot = async key => page.locator(await locate(key).getAttribute("href"));
    const pin = await dot("197201");
    await pin.evaluate(e => e.ownerSVGElement.scrollIntoView({ block: "center" }));
    const box = await pin.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await dialog.waitFor();
    assert.equal(await dialog.getByRole("link").count(), 3);
    assert.match(await closed.innerText(), /Closed June 30, 2025/);
    assert.doesNotMatch(await other.innerText(), /Closed/);
    await other.click();
    assert.ok(await focus(row("51290101")));
    await locate("197201").press("Enter");
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await focus(pin));
    await page.keyboard.press("Enter");
    await closed.press("Enter");
    assert.ok(await focus(row("197201")));
    await locate("distant").press("Enter");
    await page.keyboard.press("Enter");
    assert.ok(await focus(row("distant")));
    assert.equal(await dialog.count(), 0);
  });
}
