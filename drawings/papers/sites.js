// Which institution of the drawing a clinical study's site belongs to, by the site's name in the registry. Only scripts/drawings/sites.mjs runs this,
// to make sites.json from the names file; the server matches with that, so no browser loads the names.
import { all, find, normal, rollup } from "../shared/names.js";
import { PUBLISHERS } from "./publishers.js";

const under = (name) => { const id = find(name, { source: "trials" }), up = id && rollup(id, "trials"); return up && Object.hasOwn(PUBLISHERS, up) ? up : ""; };
/** { institution: [names as normal() writes them] } */
export function sites() {
  const names = new Set(all.flatMap((e) => [e.name, e.short, ...e.spellings.map((s) => s.text), ...(e.former ?? []).map((x) => x.name), ...(e.official ? [e.official.name] : [])]).map(normal).filter(Boolean)), out = {};
  for (const name of [...names].sort()) { const to = under(name); if (to) (out[to] ??= []).push(name); }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
