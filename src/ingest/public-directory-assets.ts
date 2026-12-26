const assetPrefix = "/_directory-assets/";
const versionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const directoryAssets = new Set([
  "directory-chrome.css", "directory.css", "theme.js", "directory-theme.js",
  "commons.css", "commons-coverage.css", "commons-catalog.css", "commons-sites.css", "commons-sites.js", "commons-finance.css",
  "commons-measure.css", "commons-explorer.css", "commons-explorer.js", "commons-reviewed-records.css", "commons-infections.css", "commons-history.css",
  "commons-hospital-directory.css", "commons-340b.css",
  "commons-pricing.css", "commons-filings.css", "commons-filings.js", "filing-index.js", "filing-names.js",
  "webmcp.js", "directory-feedback.js", "directory-search.js", "directory-charts.js",
  "desk-home.css", "desk-impact.css", "desk-answers.css", "desk-hospitals.css", "desk-directory.css", "desk-records.css",
  "desk-profiles.css", "desk-profiles.js", "desk-actions.js",
  // Built from drawings/ by scripts/drawings/build.mjs. The stylesheets name the fonts beside them.
  "drawing-studies.js", "drawing-studies.css", "drawing-journals.js", "drawing-journals.css",
  "commons-graphics.css", "commons-answers.css",
  "drawing-finances.js", "drawing-finances.css", "drawing-papers.js", "drawing-papers.css", "drawing-boundaries.js", "drawing-boundaries.css",
  "desk-plex-400.woff2", "desk-plex-500.woff2", "desk-plex-600.woff2",
  // Directory-only subsets from public/. See desk-plex-licenses.txt for both OFL notices.
  "desk-plex-ext-400.woff2", "desk-plex-ext-600.woff2",
  "desk-plex-serif-500.woff2", "desk-plex-serif-600.woff2",
  "desk-plex-serif-ext-500.woff2", "desk-plex-serif-ext-600.woff2",
]);

/** Files whose name holds a mark of their contents (scripts/drawings/build.mjs). They outlast a Worker version, so they carry none. */
const markedAsset = /^boundaries-[a-z0-9-]+\.[0-9a-f]{8}\.json$/;

export function directoryAssetPath(name: string, version?: string) {
  if (markedAsset.test(name)) return assetPrefix + name;
  return version && versionPattern.test(version) ? assetPrefix + version + "/" + name : "/" + name;
}

/** An immutable URL is only served from the Worker version that owns its bytes. */
export async function serveDirectoryAsset(
  request: Request,
  url: URL,
  assets: { fetch(request: Request): Promise<Response> },
  currentVersion?: string,
) {
  if (!url.pathname.startsWith(assetPrefix)) return;
  const rest = url.pathname.slice(assetPrefix.length), marked = markedAsset.test(rest);
  const [version, name, ...extra] = marked ? [currentVersion, rest] : rest.split("/");
  if (!marked && (extra.length || !versionPattern.test(version!) || !directoryAssets.has(name))) return;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD", "cache-control": "no-store" } });
  }
  const path = "/" + name;
  // A page served just before a deployment can still load the asset via its stable URL.
  if (version !== currentVersion) {
    return new Response(null, { status: 307, headers: { location: path, "cache-control": "no-store" } });
  }
  const response = await assets.fetch(new Request(new URL(path, url), request));
  if (response.status !== 200 && response.status !== 304) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(response.body, { status: response.status, headers });
}
