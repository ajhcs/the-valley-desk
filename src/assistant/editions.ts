import { answers, answerMatcher, publication } from "../data/commons-answers";
import { graphics, record } from "../data/commons-editions";

// Use the public API serializers. Each dated reconstruction is a distinct
// citation, even when a later edition answers the same question.
export function findEditions(origin: string, args: Record<string, string | number | undefined>) {
  const q = String(args.q ?? "").trim();
  const matches = answerMatcher(q);
  const records = [
    ...(args.kind === "graphic" ? [] : answers).flatMap(a => a.evidence.filter(e => !q || matches(e)).reverse().map(e => {
      const { question, ...entry } = publication(a, e, origin);
      return { ...entry, kind: "answer", title: question, latest: entry.url === origin + a.permanent };
    })),
    ...(args.kind === "answer" ? [] : graphics).map(g => {
      const { opening_answer, data, manifest, ...entry } = record(g, origin);
      return {
        ...entry, kind: "graphic", answer: opening_answer,
        files: [{ name: "edition.json", url: data }, { name: "manifest.json", url: manifest }],
      };
    }),
  ];
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return records.filter(r => {
    if ((args.kind && args.kind !== r.kind) || (args.id && args.id !== r.id) || (args.edition && args.edition !== r.edition)) return false;
    if (r.kind === "answer") return true;
    const text = [r.id, r.title, r.answer, r.scope, r.source.name, "topic" in r ? r.topic : ""].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}
