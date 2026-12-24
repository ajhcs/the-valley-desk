import registry from "../content/public-directory-institutions.json";

/** What the institution reference says about each entry, read from the same file the Worker is deployed with. */
export type InstitutionFacts = {
  id: string;
  name: string;
  /** The kind from the reviewed names list: university, school, campus, unit, health system, hospital ... */
  level: string;
  parent: string | null;
  /** True when the institution also has sites outside the region, so its counts here are partial. */
  outside: boolean;
  former: { name: string; until: string }[];
  joined?: { to: string; date: string };
};

const facts = new Map(
  (registry as unknown as (Omit<InstitutionFacts, "former"> & { former?: InstitutionFacts["former"] })[]).map((entry) => [
    entry.id,
    { ...entry, former: entry.former ?? [] } as InstitutionFacts,
  ]),
);

export const institutionFacts = (id: string) => facts.get(id);

/** The words that say a count covers only the regional part of an institution. */
export const regionScope = "papers from its sites in the region";

/** Shown wherever a name with sites outside the region is counted. */
export const outsideNote = (id: string) => (facts.get(id)?.outside ? regionScope : "");

const levelNames: Record<string, string> = {
  university: "University",
  school: "School of a university",
  campus: "Campus of a hospital",
  unit: "Unit of a system or university",
  "health system": "Health system",
  hospital: "Hospital",
  institute: "Research institute",
  foundation: "Foundation or society",
  company: "Company",
  government: "Government agency",
};
export const levelName = (level?: string) => (level && levelNames[level]) || "";

/** A member shows under its parent, not beside it: a school under its university, a hospital under its health system. */
export const parentOf = (id: string) => facts.get(id)?.parent ?? null;
export const isMember = (id: string) => !!parentOf(id);

/**
 * Orders institution choices so each member follows its parent, and marks members and
 * partial counts. Choices that are not in the reference keep their place among the top level.
 */
export function groupedInstitutions(choices: [string, string][]): [string, string][] {
  const byName = (a: [string, string], b: [string, string]) => a[1].localeCompare(b[1]);
  const present = new Set(choices.map(([id]) => id));
  const label = (id: string, name: string, depth: number) =>
    "\u00a0\u00a0".repeat(depth) + name + (outsideNote(id) ? " (its sites in the region)" : "");
  const children = new Map<string, [string, string][]>();
  const roots: [string, string][] = [];
  for (const choice of choices) {
    const parent = parentOf(choice[0]);
    if (parent && present.has(parent)) children.set(parent, [...(children.get(parent) ?? []), choice]);
    else roots.push(choice);
  }
  const out: [string, string][] = [];
  const walk = (choice: [string, string], depth: number) => {
    out.push([choice[0], label(choice[0], choice[1], depth)]);
    for (const child of (children.get(choice[0]) ?? []).sort(byName)) walk(child, depth + 1);
  };
  for (const root of roots.sort(byName)) walk(root, 0);
  return out;
}
