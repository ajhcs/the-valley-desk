// After npm run build, run node --import tsx/esm --test scripts/directory-retry.browser.mjs.
// All network traffic goes to local fixtures, including the cross-origin API check.
import assert from "node:assert/strict";
import { basename, join } from "node:path";
import test from "node:test";

const { chromium, firefox, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { default: worker } = await import(process.cwd() + "/worker.js");
const origin = "https://directory.invalid";
const client = "https://client.invalid";
const start = origin + "/discover/works?topic=Medical+imaging";
const query = "imaging & care";
const targets = { chromium, firefox, webkit };

async function offline(page, state) {
  page.setDefaultTimeout(7000);
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === client) return route.fulfill({ contentType: "text/html", body: "<p>API consumer</p>" });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/discover/works" || url.pathname === "/api/directory/listings") {
      const env = {
        DIRECTORY_PUBLIC_ENABLED: "true", PUBLIC_ORIGIN: origin,
        VALLEY_DESK_DB: { prepare(sql) { return { all: async () => {
          if (state.busy) throw new Error("D1_ERROR: Currently processing a long-running import");
          if (sql.includes("FROM research_listings")) throw new Error("Project table unavailable");
          return { results: [] };
        } }; } },
      };
      const response = await worker.fetch(new Request(url, { headers: request.headers() }), env, {});
      state.requests.push({ url, status: response.status, navigation: request.isNavigationRequest() });
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    }
    const name = basename(url.pathname);
    if (!/^[a-z0-9.-]+\.(css|js|woff2|svg|png)$/.test(name)) return route.abort();
    return route.fulfill({ path: join("dist", name) });
  });
}

for (const [name, engine] of Object.entries(targets)) {
  test(name + " offers one manual retry with the original query", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    for (const scripts of [true, false]) {
      const state = { busy: false, requests: [] };
      const page = await browser.newPage({ javaScriptEnabled: scripts, serviceWorkers: "block",
        viewport: { width: scripts ? 390 : 1280, height: 844 } });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await offline(page, state);
      assert.equal((await page.goto(start)).status(), 200);
      const input = page.locator("#directory-search");
      state.busy = true;
      await input.fill(query);
      if (!scripts) await input.press("Enter");
      const retry = page.getByRole("link", { name: scripts ? "Try this search again" : "Try this page again" });
      await retry.waitFor();
      assert.equal(await page.locator(".record-title").count(), 0);
      if (scripts) {
        assert.equal(await input.inputValue(), query);
        assert.ok(await input.evaluate(el => el === document.activeElement));
        const edited = page.getByRole("link", { name: "Search with these changes" });
        await input.fill("continued typing");
        assert.equal(new URL(await edited.getAttribute("href")).searchParams.get("q"), "continued typing");
        await input.fill(query);
        await page.waitForTimeout(400); // A second automatic search would have fired at 220 ms.
      }
      assert.deepEqual(state.requests.map(r => r.status), [200, 503]);
      const attempt = state.requests[1];
      assert.equal(attempt.navigation, !scripts);
      assert.equal(attempt.url.searchParams.get("q"), query);
      assert.equal(attempt.url.searchParams.get("topic"), "Medical imaging");
      state.busy = false;
      await (scripts ? page.locator("[data-directory-retry]") : retry).press("Enter");
      await page.locator("#directory-results .results-count").waitFor();
      assert.deepEqual(state.requests.map(r => r.status), [200, 503, 200]);
      assert.equal(state.requests[2].url.href, attempt.url.href);
      assert.ok(state.requests[2].navigation);
      assert.equal(await input.inputValue(), query);
      assert.deepEqual(errors, []);
      await page.close();
    }
  });

  test(name + " keeps the next page’s filters off a failed Back navigation", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const state = { busy: false, requests: [] };
    const page = await browser.newPage({ serviceWorkers: "block" });
    await offline(page, state);
    await page.goto(start);
    const input = page.locator("#directory-search");
    await input.fill("imaging");
    await page.waitForURL(url => url.searchParams.get("q") === "imaging");
    const edited = page.url();
    state.busy = true;
    await page.goBack();
    const retry = page.locator("[data-directory-retry]");
    await retry.waitFor();
    assert.equal(await retry.getAttribute("href"), start);
    assert.ok(await input.isHidden());
    assert.ok(await page.locator(".filters-aside").isHidden());
    assert.equal(await page.locator(".record-title").count(), 0);
    assert.deepEqual(state.requests.map(r => r.status), [200, 200, 503]);
    state.busy = false;
    await page.goForward();
    await page.locator("#directory-results .results-count").waitFor();
    assert.equal(page.url(), edited);
    assert.equal(await input.inputValue(), "imaging");
    assert.ok(await input.isVisible());
    assert.deepEqual(state.requests.map(r => r.status), [200, 200, 503, 200]);
  });

  test(name + " keeps a newer edit when an old request fails and can clear a filter", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const state = { busy: false, requests: [] };
    const page = await browser.newPage({ serviceWorkers: "block" });
    await offline(page, state);
    await page.goto(start);
    state.busy = true;
    const input = page.locator("#directory-search");
    const retry = page.locator("[data-directory-retry]");
    await input.fill(query);
    await retry.waitFor();
    for (const selector of [".filter-sheet-toolbar span", ".option-count", ".selected-count"]) {
      assert.ok(await page.locator(selector).first().evaluate(el => el.hidden));
    }
    const resume = Promise.withResolvers();
    await page.route("**/discover/works?**", async route => {
      // Hold the older response until the input has changed.
      await resume.promise;
      await route.fulfill({ status: 503, headers: { "Retry-After": "30" }, body: "" });
    }, { times: 1 });
    await input.fill("first");
    const requested = page.waitForRequest(r => new URL(r.url()).searchParams.get("q") === "first");
    try {
      await input.press("Enter");
      await requested;
      await input.fill("second");
    } finally { resume.resolve(); }
    await page.waitForTimeout(400);
    assert.equal(new URL(await retry.getAttribute("href")).searchParams.get("q"), "second");
    assert.equal(await page.locator("#directory-results").getAttribute("aria-busy"), null);
    assert.equal(state.requests.length, 2);

    state.busy = false;
    await page.goto(start);
    state.busy = true;
    await page.locator(".reset-link").click();
    await retry.waitFor();
    assert.equal(new URL(await retry.getAttribute("href")).searchParams.has("topic"), false);
    assert.ok(await input.isHidden());
    assert.ok(await page.locator(".filters-aside").isHidden());
    assert.deepEqual(state.requests.map(r => r.status), [200, 503, 200, 503]);
  });

  test(name + " exposes backoff to a separate site", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ serviceWorkers: "block" });
    await offline(page, { busy: true, requests: [] });
    await page.goto(client);
    const result = await page.evaluate(async url => {
      const r = await fetch(url);
      return [r.status, r.headers.get("Retry-After"), await r.json()];
    }, origin + "/api/directory/listings");
    assert.equal(result[0], 503);
    assert.match(result[1], /^(3\d|4[0-5])$/);
    assert.deepEqual(result[2], { error: "directory_unavailable" });
  });
}
