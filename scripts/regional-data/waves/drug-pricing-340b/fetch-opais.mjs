// Save the HRSA 340B OPAIS "Covered Entity Daily Export (JSON)" zip into a directory.
// The Reports page is a Blazor app that streams the file after a button press and
// exposes no stable download URL, so a headless browser presses the button.
// Usage: PLAYWRIGHT_FROM=<dir containing node_modules/playwright> browser-env node fetch-opais.mjs OUT_DIR
import { createRequire } from "node:module";
import path from "node:path";

const out = process.argv[2];
if (!out) throw new Error("usage: fetch-opais.mjs OUT_DIR");
const require = createRequire(path.join(process.env.PLAYWRIGHT_FROM || process.cwd(), "noop.js"));
const { chromium } = require("playwright");

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await page.goto("https://340bopais.hrsa.gov/Reports", { waitUntil: "networkidle", timeout: 120_000 });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 600_000 }),
    page.getByRole("button", { name: "Covered Entity Daily Export (JSON)", exact: true }).click(),
  ]);
  const name = download.suggestedFilename();
  if (!/^340B_CoveredEntityJson_Daily_\d{8}_\d{6}\.zip$/.test(name)) throw new Error("unexpected file name " + name);
  await download.saveAs(path.join(out, name));
  console.log(name);
} finally {
  await browser.close();
}
