import { secondary } from "../shared/page.js";

// The edition is loaded only when someone asks for an insurer or an individual plan.
// Keep the compressed rows grouped by payer. Expand only the requested drug or insurer.
let index;
async function pricing() {
  if (index) return index;
  const read = await secondary("pricing");
  const names = new Map(read("names").map(d => [d.code, d]));
  const limits = new Map(read("limits").map(f => [f.file, new Map(f.amounts.split("|").map(value => value.split(":")))]));
  return index = { names, limits, lines: read("lines") };
}

function* prices(row, drug) {
  const raw = "|" + row.prices;
  if (drug && !raw.includes("|" + drug + ":")) return;
  for (const part of row.prices.split("|")) {
    if (drug && !part.startsWith(drug + ":")) continue;
    const [code, ratio, amounts] = part.split(":");
    if (ratio > 0) yield { code, ratio: Number(ratio), amounts: Number(amounts) };
  }
}

export async function plansOf(drug, files, groups) {
  const { lines, limits } = await pricing();
  const rows = [];
  for (const row of lines) {
    if (!files.has(row.file) || (groups && !groups.includes(row.line))) continue;
    for (const p of prices(row, drug)) {
      const usd = p.ratio * limits.get(row.file)?.get(drug);
      if (usd > 0) rows.push({ file: row.file, ccn: files.get(row.file), payer: row.payer,
        plan: row.plan, line: row.line, amounts: p.amounts, usd });
    }
  }
  return rows.sort((a, b) => a.usd - b.usd);
}

export async function insurerRates(id, files) {
  const { lines, limits } = await pricing();
  const pools = new Map();
  for (const row of lines) {
    if (!files.has(row.file) || row.id !== id || row.line === "unknown") continue;
    for (const p of prices(row)) {
      const usd = p.ratio * limits.get(row.file)?.get(p.code);
      if (!(usd > 0)) continue;
      const ccn = files.get(row.file), key = ccn + "|" + p.code;
      if (!pools.has(key)) pools.set(key, { ccn, drug: p.code, values: [] });
      pools.get(key).values.push(usd);
    }
  }
  return Array.from(pools.values(), ({ ccn, drug, values }) => ({ ccn, drug, d: values.join(",") }));
}

export async function drugsFor({ files, name, plan, type }) {
  const { lines, names } = await pricing();
  const drugs = new Map();
  for (const row of lines) {
    if (!files.includes(row.file) || row.payer !== name || row.plan !== plan || row.type !== type) continue;
    for (const { code, ratio } of prices(row)) {
      const d = drugs.get(code);
      drugs.set(code, { code, name: names.get(code)?.name, low: Math.min(d?.low ?? ratio, ratio), high: Math.max(d?.high ?? ratio, ratio) });
    }
  }
  return Array.from(drugs.values()).sort((a, b) => names.get(a.code)?.rank - names.get(b.code)?.rank);
}
