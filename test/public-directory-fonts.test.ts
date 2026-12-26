import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { noProjects } from "../src/ingest/public-directory-data";
import { renderDirectoryPage } from "../src/ingest/public-directory-page";
import { directoryAssetPath, serveDirectoryAsset } from "../src/ingest/public-directory-assets";

test("directory fonts stay on the page origin and follow stylesheet versioning", async () => {
  const origin = "https://example.org";
  const version = "bd85879c-a28e-4f7c-9ce1-0dfa872e3d9e";
  const page = renderDirectoryPage({
    kind: "research", title: "Research", summary: "Search", path: "/discover/data", content: "<p>Example</p>",
  }, noProjects, origin, undefined, {}, version);
  assert.doesNotMatch(page, /fonts\.(googleapis|gstatic)\.com/);
  const sheet = directoryAssetPath("directory.css", version);
  assert.ok(page.includes('href="' + sheet + '"'));
  const css = readFileSync("public/directory.css", "utf8");
  const names = [...css.matchAll(/url\((desk-plex-[\w-]+\.woff2)\)/g)].map(m => m[1]);
  assert.equal(new Set(names).size, 8);
  for (const name of names) {
    const url = new URL(name, origin + sheet);
    assert.equal(url.pathname, directoryAssetPath(name, version));
    const assets = { async fetch(req: Request) {
      assert.equal(new URL(req.url).pathname, "/" + name);
      const path = /^desk-plex-\d+/.test(name)
        ? "drawings/shared/fonts/" + name.replace("desk-plex-", "ibm-plex-sans-latin-").replace(".woff2", "-normal.woff2")
        : "public/" + name;
      const font = readFileSync(path);
      assert.equal(font.subarray(0, 4).toString(), "wOF2");
      return new Response(font);
    } };
    const hit = await serveDirectoryAsset(new Request(url), url, assets, version);
    assert.equal(hit?.status, 200);
    assert.match(hit.headers.get("cache-control") ?? "", /immutable/);
    const stale = await serveDirectoryAsset(new Request(url), url, assets, "next");
    assert.equal(stale?.status, 307);
    assert.equal(stale.headers.get("location"), "/" + name);
  }
});
