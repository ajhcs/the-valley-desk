import { createRequire } from "node:module";
import path from "node:path";
import { mkdir } from "node:fs/promises";

const [out, ...requested] = process.argv.slice(2);
if (!out || !requested.length || requested.some(quarter => !/^20\d{2}-Q[1-4]$/.test(quarter))) {
  throw new Error("usage: fetch-mef.mjs CACHE YYYY-QN [YYYY-QN ...]");
}
const quarterLabels = {
  Q1: ["01/01", "03/31"],
  Q2: ["04/01", "06/30"],
  Q3: ["07/01", "09/30"],
  Q4: ["10/01", "12/31"]
};
const require = createRequire(path.join(process.env.PLAYWRIGHT_FROM || process.cwd(), "noop.js"));
const { chromium } = require("playwright");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ downloadsPath: path.resolve(out) });
try {
  const context = await browser.newContext({ acceptDownloads: true });
  for (const quarter of new Set(requested)) {
    const page = await context.newPage();
    await page.goto("https://340bopais.hrsa.gov/ReportsMedicaidExclusionFile", { waitUntil: "networkidle", timeout: 60_000 });
    const [year, ordinal] = quarter.split("-");
    const [start, end] = quarterLabels[ordinal];
    const label = `${start}/${year} - ${end}/${year}`;
    const picker = page.getByRole("combobox");
    await page.waitForFunction(() => /\d{2}\/\d{2}\/\d{4}/.test(document.querySelector('input[role="combobox"]')?.value || ""), undefined, { timeout: 15_000 });
    if ((await picker.inputValue()).replace(/\s+/g, " ").trim() !== label) {
      const option = page.getByRole("option", { name: label, exact: true });
      const toggle = page.getByRole("button", { name: "Open or close the drop-down window", exact: true });
      for (let attempt = 0; attempt < 3 && !(await option.isVisible()); attempt++) {
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await option.waitFor({ state: "visible", timeout: 3_000 }).catch(error => {
          if (attempt === 2) throw error;
        });
      }
      await option.click();
      await page.waitForFunction(expected => document.querySelector('input[role="combobox"]')?.value.replace(/\s+/g, " ").trim() === expected, label, { timeout: 6000 });
    }
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 90_000 }),
      page.getByRole("button", { name: "Download", exact: true }).click()
    ]);
    const name = download.suggestedFilename();
    if (!/^[\w .-]+\.(xlsx|csv|zip)$/i.test(name)) throw new Error(`Unexpected name ${name}`);
    await download.saveAs(path.resolve(out, `medicaid-${quarter}-${name}`));
    console.log(quarter, name);
    await page.close();
  }
} finally {
  await browser.close();
}
