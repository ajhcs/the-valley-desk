// Run after npm run build with node --import tsx/esm --test scripts/graphics/headings.browser.mjs.
// Install Playwright or set PLAYWRIGHT_MODULE to its local ESM entry point.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { graphics, graphicIndex, serveGraphic } = await import(process.cwd() + "/src/data/commons-editions.ts");
const { edition } = JSON.parse(readFileSync("graphics/edition.json"));
const origin = "https://offline.invalid";
const address = slug => origin + graphicIndex + "/" + slug + "/" + edition;

async function open(t, javaScriptEnabled) {
  const browser = await chromium.launch({ args: ["--disable-background-networking"] });
  t.after(() => browser.close());
  const page = await browser.newPage({
    javaScriptEnabled, serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 320, height: 800 },
  });
  page.setDefaultTimeout(5000);
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith(graphicIndex + "/")) {
      const response = serveGraphic(new Request(url), origin, undefined, {});
      return route.fulfill({ contentType: "text/html", status: response.status, body: await response.text() });
    }
    return route.fulfill({ path: "dist" + url.pathname });
  });
  return page;
}

test("every opening headline fits below the navigation when scripts cannot run", async t => {
  const page = await open(t, false);
  const broken = [];
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const { slug, title } of graphics) {
      await page.goto(address(slug));
      await page.evaluate(() => document.fonts.ready);
      const heading = page.locator("#graphic-opening h1");
      assert.equal(await heading.textContent(), title);
      const clear = await heading.evaluate(h => {
        const box = h.getBoundingClientRect();
        return box.top >= document.querySelector("#graphic-nav").getBoundingClientRect().bottom &&
          box.bottom <= document.querySelector(".graphic-answer").getBoundingClientRect().top &&
          box.height > 0 && box.left >= 0 && box.right <= innerWidth && h.scrollWidth <= h.clientWidth + 1;
      });
      if (!clear) broken.push({ slug, width });
    }
  }
  assert.deepEqual(broken, []);
});

test("the borrowing graphic fits long borrower names and repositions the legend after each change", async t => {
  const page = await open(t, true);
  await page.goto(address("hospital-borrowing"));
  await page.locator('html[data-ready="1"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const id of ["university-penn", "university-jefferson"]) {
    await page.locator("#who").click();
    await page.locator('.people .k-row[data-id="' + id + '"]').click();
    assert.equal(new URL(page.url()).searchParams.get("filer"), id);
    const bounds = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(document.querySelector("main h1"));
      return {
        right: text.getBoundingClientRect().right,
        gap: box("#say").top - box("main h1").bottom,
        clearance: box("#key").top - box("#say").bottom,
      };
    });
    assert.ok(bounds.right <= 321 && bounds.gap >= 0 && bounds.clearance >= 0, JSON.stringify({ id, ...bounds }));
  }
});

test("the year, display choices and county comparison controls remain distinct at 320 px", async t => {
  const page = await open(t, true);
  const show = async path => {
    await page.goto(path);
    await page.locator('html[data-ready="1"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  await show(address("where-the-money-goes"));
  const buttons = await page.locator("h1 button, .views button").all();
  assert.ok(buttons.length >= 3);
  for (const button of buttons) {
    const rect = await button.boundingBox();
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= 320);
  }
  for (const id of ["overdose", "hospshare"]) {
    await show(address("three-counties") + "?measure=" + id);
    for (const toggle of [false, true]) {
      if (toggle) await page.locator("#only").click();
      await page.locator('#pic .said.open[data-of="' + id + '"]').waitFor();
      const clear = await page.evaluate(() => {
        const rects = rule => [...document.querySelectorAll(rule)].map(el => el.getBoundingClientRect()).filter(r => r.width);
        const [button] = rects("#only .act");
        const summary = rects("#pic .said.open .unit");
        const [hospital] = rects("#pic .do.care .hit");
        return hospital.right <= innerWidth && summary.length > 0 && summary.every(line =>
          line.right <= innerWidth && (line.right + 8 <= button.left || line.bottom <= button.top));
      });
      assert.ok(clear, id);
    }
  }
});

test("the hospital comparison shows the weights it applied, before and after reload", async t => {
  const page = await open(t, true);
  const check = async (width, moved) => {
    await page.locator('html[data-ready="1"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(1, 1);
    const data = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const measures = ["MORT_30_AMI", "MORT_30_HF", "READM_30_AMI", "READM_30_HF"];
      const text = selector => document.querySelector(selector).textContent;
      const weights = measures.map(id => text('.weight[data-m="' + id + '"] b'));
      const scores = [".val", ".your"].map(id => text(id + '[data-use="heart"] b'));
      const box = el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      };
      const overlaps = (a, b) => Math.min(a.right, b.right) > Math.max(a.left, b.left) &&
        Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
      const controls = Array.from(document.querySelectorAll(".step button"), box);
      const crossed = Array.from(document.querySelectorAll(".weight b")).some(el =>
        controls.some(control => overlaps(box(el), control)));
      const outside = Array.from(document.querySelectorAll(".fig, .fig2, #turn, #undo")).some(el =>
        box(el).left < 0 || box(el).right > innerWidth);
      return { weights, scores, crossed, outside };
    });
    assert.deepEqual(data.weights, moved ? ["22%", "0%", "78%", "0%"] : Array(4).fill("25%"));
    assert.deepEqual(data.scores, moved ? ["86.6", "87.0"] : ["91.2", "63.2"]);
    assert.equal(new URL(page.url()).searchParams.get("weights"), moved ? "heart.22.0.78.0" : null);
    assert.ok(!data.crossed && !data.outside, JSON.stringify({ width, ...data }));
  };
  for (const width of [320, 640, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(address("hospital-outcomes") + "?with=facility:390195");
    await check(width, false);
    await page.locator("#turn").click();
    await check(width, true);
    await page.reload();
    await check(width, true);
    await page.locator("#undo").click();
    await check(width, false);
  }
});
