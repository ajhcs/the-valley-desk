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
    sql.prepare("INSERT INTO datasets VALUES(?,?,'Publisher','https://example.org/sites',NULL,'','','places','2026-12-01',NULL,5,'r')").run(id, "Hospitals");
    const place = sql.prepare("INSERT INTO places VALUES(?,?,?,'Hospital','1 Main St','Town','19000','42091',?,?,'','{}')");
    place.run(id, "51290101", "LOWER PROVIDENCE", 39.95, -75.16);
    place.run(id, "197201", "SUBURBAN COMMUNITY HOSPITAL", 39.95, -75.16);
    place.run(id, "nearby", "Third listing", 39.951, -75.16);
    place.run(id, "distant", "Fourth listing", 40.20, -75.40);
    place.run(id, "unmapped", "No coordinates", null, null);
    const db = { prepare(statement) {
      const all = async (...args) => ({ results: sql.prepare(statement).all(...args) });
      return { all, bind: (...args) => ({ all: () => all(...args) }) };
    } };
    const response = await serveCommonsPage(new Request(origin + "/discover/data?places=" + id), { VALLEY_DATA_DB: db }, origin);
    assert.equal(response.status, 200);
    return await response.text();
  } finally { sql.close(); }
}

async function openMap(browser, body, viewport, javaScriptEnabled = true, delayScript = false) {
  const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce", viewport, javaScriptEnabled });
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/discover/data") return route.fulfill({ contentType: "text/html", body });
    if (!/^\/[a-z0-9.-]+\.(css|js|woff2|svg|png)$/.test(url.pathname)) return route.abort();
    if (delayScript && url.pathname === "/commons-sites.js") return route.fulfill({ contentType: "text/javascript", body: "" });
    return route.fulfill({ path: "dist" + url.pathname });
  });
  await page.goto(origin + "/discover/data?places=regional:pa-hospitals-2025");
  return page;
}

// Inspect the native fragment landing before any screenshot or action can scroll the pin.
async function checkPin(page, pin) {
  await page.locator(pin + ":target:focus").waitFor();
  const state = await page.locator(pin).evaluate(link => {
    const dot = link.querySelector("circle");
    const style = getComputedStyle(dot);
    const rect = dot.getBoundingClientRect();
    const scale = dot.getScreenCTM().a;
    const edge = parseFloat(style.strokeWidth) * scale / 2;
    const map = link.ownerSVGElement.getBoundingClientRect();
    // The center can belong to a later dot. The selected ring must still be exposed.
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    // Firefox includes the stroke in the bounding box. Test midway through it.
    const r = parseFloat(style.r) * scale;
    const ring = [[x - r, y], [x + r, y], [x, y - r], [x, y + r]];
    return {
      visible: dot.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        ring.some(([px, py]) => document.elementFromPoint(px, py) === dot) &&
        x - r - edge >= Math.max(0, map.left) && x + r + edge <= Math.min(innerWidth, map.right) &&
        y - r - edge >= Math.max(0, map.top) && y + r + edge <= Math.min(innerHeight, map.bottom),
      highlighted: r > dot.r.baseVal.value * scale && style.stroke !== "none" &&
        style.stroke !== style.fill && edge >= 1,
      top: rect.top, bottom: rect.bottom, edge
    };
  });
  assert.ok(state.visible && state.highlighted, pin + " " + JSON.stringify(state));
}

for (const engine of [chromium, firefox, webkit]) {
  test(engine.name() + " exposes the overlapping map destination and returns without JavaScript", async t => {
    const body = await hospitals();
    const browser = await engine.launch();
    t.after(() => browser.close());
    for (const [width, height] of [[320, 838], [1440, 940], [740, 320], [1024, 320], [667, 280]]) {
      const page = await openMap(browser, body, { width, height }, false);
      const row = page.locator('li[data-site-key="51290101"]');
      const link = row.locator('a[href^="#pin-"]');
      const pin = await link.getAttribute("href");
      await link.focus();
      await page.keyboard.press("Enter");
      await checkPin(page, pin);
      assert.ok(await page.getByText("Addresses without a visible pin come first.").isVisible());
      await page.keyboard.press("Enter");
      await row.and(page.locator(":target:focus")).waitFor();
      assert.ok(await row.evaluate(item => {
        const r = item.querySelector("strong").getBoundingClientRect();
        return item.contains(document.elementFromPoint(r.left + 1, r.top + r.height / 2));
      }), "Address hidden at " + width);
      // Selecting the center should return to the same address even when a
      // different site was drawn on top of it. Clearing restores every link.
      await link.press("Enter");
      await checkPin(page, pin);
      const point = await page.locator(pin + " circle").boundingBox();
      await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
      await row.and(page.locator(":target:focus")).waitFor();
      await link.press("Enter");
      const reset = page.getByRole("link", { name: "Show all locations" });
      await reset.click();
      assert.equal(await page.locator('.service-pair svg a:visible').count(), 4);
      assert.equal(await reset.count(), 0);
      await page.close();
    }
  });

  test(engine.name() + " preserves an active reset when the chooser loads late and accepts ring taps", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await openMap(browser, await hospitals(), { width: 1440, height: 940 }, true, true);
    const locate = page.locator('li[data-site-key="51290101"] a[href^="#pin-"]');
    const pin = await locate.getAttribute("href");
    await locate.press("Enter");
    const reset = page.getByRole("link", { name: "Show all locations" });
    await reset.focus();
    await page.addScriptTag({ path: "dist/commons-sites.js" });
    assert.ok(await reset.evaluate(e => e === document.activeElement));
    await page.keyboard.press("Enter");
    await page.locator("svg.has-site-chooser").waitFor();

    // Put a neighboring center over the selected dot's outer ring, just
    // beyond the usual pointer radius. Both entries must be actionable.
    await locate.press("Enter");
    const link = page.locator(pin + ":target:focus");
    await link.waitFor();
    const tap = await link.evaluate(a => {
      const map = a.ownerSVGElement;
      map.style.width = "558px";
      map.style.maxHeight = "none";
      map.scrollIntoView({ block: "center" });
      const dot = a.querySelector("circle");
      const matrix = map.getScreenCTM();
      const at = new DOMPoint(dot.cx.baseVal.value, dot.cy.baseVal.value).matrixTransform(matrix);
      const x = Math.ceil(at.x + Math.max(6, matrix.a * 4 + 1) + .1);
      const id = document.querySelector('li[data-site-key="distant"]').id;
      const neighbor = map.querySelector('a[href="#' + id + '"] circle');
      map.append(neighbor.parentElement);
      neighbor.setAttribute("cx", String(dot.cx.baseVal.value + (x - at.x) / matrix.a));
      neighbor.setAttribute("cy", String(dot.cy.baseVal.value));
      return { x, y: Math.round(at.y), inside: x - at.x < 7 * matrix.a };
    });
    assert.ok(tap.inside);
    await page.mouse.click(tap.x, tap.y);
    const choices = page.getByRole("dialog").getByRole("link");
    await choices.first().waitFor();
    const names = await choices.allTextContents();
    assert.ok(names.some(name => name.includes("LOWER PROVIDENCE")));
    assert.ok(names.some(name => name.includes("Fourth listing")));
  });

  test(engine.name() + " keeps adjacent and overlapping site choices distinct", async t => {
    const body = await hospitals();
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await openMap(browser, body, { width: 320, height: 800 });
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
    await checkPin(page, await locate("197201").getAttribute("href"));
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
