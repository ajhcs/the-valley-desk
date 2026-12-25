// Who each Form 990 filer is, in local names. scripts/drawings/filers.mjs runs this over the names file and writes filers.json, which the server reads: a reader's page gets only its own filers.
import { show, find, entity, former, sources, comparableFiler, filerRole } from "../shared/names.js";

const filer = (ein) => entity(find(`filing-organization:${ein}`)), curly = (t) => t.replaceAll("'", "’");
/** Whom a return is for, by the name used today. A university that files for its hospital stays the filer. */
const owners = (ein) => (filer(ein).relations ?? []).filter((r) => r.relation === "files for").map((r) => entity(r.to));
const lead = (ein) => owners(ein).find((e) => e.kind === "university") ?? owners(ein)[0];
const filedAs = (ein) => curly(filer(ein).name).replace(/\.$/, "");
/** Parents, national bodies and a university are named for what filed, not for the hospitals under them; so is Main Line Hospitals, which leaves out Riddle. */
const nameOf = (ein) => (comparableFiler(ein) && ein !== "231352160" ? curly(show(lead(ein).id).replace(" (former)", "")) : filedAs(ein).replace(/, (Inc|LLC)$/, ""));
/** What a return covers where its filer is not simply one hospital. */
const COVERS = {
  208065139: "Covers hospitals in many states; Roxborough is among them", 351443425: "The national parent of Trinity Health’s hospitals", 362193608: "Covers every Shriners hospital in the country", 510103684: "Covers hospitals mostly in Delaware", 231352213: "Covers hospitals mostly outside the nine counties",
  231352651: "Covers the university, not Jefferson Health", 231396794: "Covers this filer to June 2012; Einstein Healthcare Network files after that", 883155785: "Covers this filer alone, before the hospital opened", 232201344: "Covers Tower Health’s hospitals, some outside the nine counties", 236000204: "Covers Wills Eye; the city files as its trustee",
};
const coversOf = (ein) => COVERS[ein] ?? (filerRole(ein) === "parent" ? "A parent’s return, not to be added to its hospitals’ returns" : null);
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] ?? "");

export function card(ein) {
  const e = lead(ein), up = (e.relations ?? []).find((r) => r.relation === "part of" || r.relation === "joined"), parent = up && entity(up.to), names = comparableFiler(ein) ? former(e.id) : [], /* the old names of a system or hospital are not those of a parent or a national body */ school = e.kind === "university";
  // A filer whose name the names file also gives to the parent may be the parent itself, so the two are not set apart.
  const same = parent && [parent.name, ...parent.spellings.map((x) => x.text)].some((t) => t.toLowerCase() === filer(ein).name.toLowerCase());
  return {
    name: nameOf(ein), filer: filedAs(ein), school, group: /\bGroup\b/.test(filer(ein).name), told: coversOf(ein) ?? undefined, own: comparableFiler(ein), many: owners(ein).length > 2,
    whole: school ? `Covers the whole ${curly(e.name)}, with the ${listed(owners(ein).filter((o) => o !== e).map((o) => curly(o.name)))}` : undefined,
    parent: parent && { name: curly(parent.name), short: curly(parent.short), from: up.from, url: sources[up.source]?.url, same: !!same }, names: names.map((n) => ({ name: curly(n.name), until: n.until, url: sources[n.source]?.url })),
  };
}
/** The sites a return can be for, by Medicare number. */
export const places = (all) => Object.fromEntries(all.flatMap((e) => e.ids.filter((i) => i.startsWith("ccn:")).map((i) => [i.slice(4), [curly(e.name), curly(e.short)]])));
export const filers = (all) => Object.fromEntries(all.filter((e) => e.kind === "filer" && e.relations?.length).map((e) => e.ids.find((i) => i.startsWith("ein:"))?.slice(4)).filter((ein) => ein && filer(ein)).sort().map((ein) => [ein, card(ein)]));
