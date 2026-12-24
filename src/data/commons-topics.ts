/**
 * One short topic list over the topic words the publishers use. The stored `measures.topic` keeps the
 * publisher's own word; this map is applied where measures are read, so no loaded row changes.
 * A word that is not listed is its own topic.
 */
const groups: Record<string, string[]> = {
  "Health outcomes": ["Health Outcomes", "Health outcomes", "Health Status", "Chronic Health Conditions"],
  "Mental health": ["Mental Health"],
  "Infectious disease": ["Infectious Health Conditions", "Infectious disease"],
  "Mortality": ["Mortality", "Mortality and Life Expectancy"],
  "Injury and overdose": ["Injury and violence mortality", "Gun Violence and Other Injuries", "Overdose"],
  "Prevention": ["Prevention", "Preventative Care", "Immunization"],
  "Health behaviors": ["Health Risk Behaviors", "Smoking and Tobacco Use"],
  "Social determinants": ["Health-Related Social Needs", "Social Determinants of Health", "Social determinants", "Food access"],
  "Environment and climate": ["Climate and Environment", "Climate and health", "Environmental health"],
  "Births and child health": ["Births", "Maternal, Infant, and Child Health"],
  "Population and households": ["Population", "American Community Survey"],
};
const toGroup = new Map<string, string>();
for (const [group, words] of Object.entries(groups)) for (const word of words) toGroup.set(word.toLowerCase(), group);

/** The list topic for a publisher's word. */
export const topicGroup = (raw: string) => (raw && toGroup.get(raw.toLowerCase())) || raw;

/** The list topic, with the publisher's own word beside it when that differs. */
export const topicLine = (raw: string) => {
  const group = topicGroup(raw);
  return raw && group !== raw ? `${group} (publisher: ${raw})` : raw;
};

/** Every publisher word that belongs to a list topic (a publisher word asks for its own topic). */
export function topicWords(topic: string): string[] {
  const group = topicGroup(topic);
  const words = groups[group] ?? [];
  return [...new Set([...words, group, topic])];
}

/** Counts by publisher word, merged into counts by list topic. Largest names first on a tie of counts. */
export function mergeTopics<T extends { topic: string; n: number }>(rows: T[]): { topic: string; n: number }[] {
  const merged = new Map<string, number>();
  for (const row of rows) {
    if (!row.topic) continue;
    const group = topicGroup(row.topic);
    merged.set(group, (merged.get(group) ?? 0) + row.n);
  }
  return [...merged].map(([topic, n]) => ({ topic, n })).sort((a, b) => a.topic.localeCompare(b.topic));
}

/**
 * One line under a name that looks like another measure but means something else. Matched on the
 * measure label (and id), written from the publishers' own definitions and release notes.
 */
const lookAlikes: [RegExp, string][] = [
  [/^Premature Death$/, "Years of life lost before age 75, per 100,000 people. Not the death rate counted under 'Premature Age-Adjusted Mortality'."],
  [/^Premature Age-Adjusted Mortality$/, "Deaths before age 75, per 100,000 people. Not the years of life lost counted under 'Premature Death'."],
  [/^Uninsured$/, "People under 65 without health insurance. 'Uninsured Adults' and 'Uninsured Children' count narrower groups."],
  [/^Uninsured Adults$/, "Adults without health insurance. 'Uninsured' counts everyone under 65."],
  [/^Uninsured Children$/, "Children without health insurance. 'Uninsured' counts everyone under 65."],
  [/^Years of potential life lost to age 75$/, "Philadelphia's own count of life years lost before 75. County Health Rankings 'Premature Death' is a separate measure."],
  [/^Feeling socially isolated/i, "From 2022 survey answers. CDC renamed this measure 'Loneliness' in its 2025 release, which uses 2023 answers."],
  [/^Loneliness/i, "From 2023 survey answers. CDC's 2024 release called this measure 'Feeling socially isolated' and used 2022 answers."],
];
export function lookAlike(label: string, id = ""): string {
  return lookAlikes.find(([pattern]) => pattern.test(label) || pattern.test(id))?.[1] ?? "";
}
