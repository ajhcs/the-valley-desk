import institutions from "../content/public-directory-institutions.json";
import { browsePath, counties } from "./public-directory-data";
import { datasetsPath } from "./public-directory-research";
import type { DirectoryNav } from "./public-directory-page";

const words = (value: string) => value.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
const normalize = (value: string) => words(value).join(" ");
const aliases = institutions.flatMap((entry) =>
  [...new Set([entry.name, entry.id, ...entry.aliases].map(normalize))].map((alias) => ({ alias, entry })),
).sort((a, b) => b.alias.length - a.alias.length);

const kinds = [
  { kind: "study", label: "Clinical studies", pattern: /\b(?:(?:clinical )?(?:studies|study|trials?))\b/g },
  { kind: "publication", label: "Publications", pattern: /\b(?:publications?|papers?|articles?)\b/g },
  { kind: "project", label: "Research software", pattern: /\b(?:(?:research )?software(?: projects?)?|repositories|repository|repos?)\b/g },
  { kind: "dataset", label: "Datasets", pattern: /\b(?:datasets?|data sets?)\b/g },
] as const;

// Remove question scaffolding while retaining medically meaningful words such as "short" and "type".
const questionWords = new Set("a an the s what which who where how many much is are does do did can could would have has there i we me us please find show list give see looking look for search compare comparing across by in near around within between vs versus at from of to with than about on and or county counties regional local data chart map maps rates rate".split(" "));
const latestWords = /\b(?:newest|latest|most recent|recent)\b/g;

export function interpretQuestion(query: string, nav: DirectoryNav) {
  let subject = ` ${normalize(query)} `
    .replace(/\b(?:the )?delaware valley\b/g, " ")
    .replace(/\bphilly\b/g, "philadelphia")
    .replace(/\b(?:people (?:live|living)|populations)\b/g, "population")
    .replace(/\bforecasts\b/g, "forecast");
  const research = new URLSearchParams();
  const visible = { project: true, publication: !!nav.publications, study: !!nav.studies, dataset: !!nav.datasets };
  const matchedKinds = kinds.filter(({ pattern }) => subject.search(pattern) !== -1);
  const available = matchedKinds.filter(({ kind }) => visible[kind]);
  const unavailable = matchedKinds.filter(({ kind }) => !visible[kind]).map(({ label }) => label);
  for (const { kind, pattern } of matchedKinds) {
    subject = subject.replace(pattern, " ");
    if (matchedKinds.length === 1 && visible[kind] && kind !== "dataset" && (kind !== "project" || nav.publications)) research.set("kind", kind);
  }
  // Consume full names first, before "Children's Hospital of Philadelphia" becomes a county match.
  for (const { alias, entry } of aliases) {
    const phrase = ` ${alias} `;
    if (!subject.includes(phrase)) continue;
    subject = subject.replaceAll(phrase, " ");
    const value = nav.publications ? entry.id : entry.name;
    if (!research.getAll("institution").includes(value)) research.append("institution", value);
  }
  const located = counties.filter(({ name }) => {
    const pattern = new RegExp(`\\b${name.toLowerCase()}(?: county)?\\b`, "g");
    if (subject.search(pattern) < 0) return false;
    subject = subject.replace(pattern, " ");
    research.append("county", name.toLowerCase());
    return true;
  });
  if (subject.search(latestWords) !== -1) {
    research.set("sort", "activity");
    subject = subject.replace(latestWords, " ");
  }
  const topic = words(subject).filter((word) => !questionWords.has(word));
  if (topic.length) research.set("q", topic.join(" "));
  const base = available.length === 1 && available[0]!.kind === "dataset" ? datasetsPath : browsePath;
  const researchPath = research.size ? `${base}?${research}` : base;
  const alternatives = matchedKinds.length < 2 ? [] : available.map(({ kind, label }) => {
    const params = new URLSearchParams(research);
    if (kind !== "dataset" && (kind !== "project" || nav.publications)) params.set("kind", kind);
    const path = kind === "dataset" ? datasetsPath : browsePath;
    return { title: label, href: params.size ? `${path}?${params}` : path };
  });
  const years = topic.filter((word) => /^(?:19|20)\d{2}$/.test(word));
  const period = years.length === 1 ? years[0] : undefined;
  const terms = topic.filter((word) => word !== period);
  return { text: terms.join(" "), terms, period, counties: located, researchPath, alternatives, unavailable,
    researchFirst: matchedKinds.length > 0 || research.has("institution") };
}
