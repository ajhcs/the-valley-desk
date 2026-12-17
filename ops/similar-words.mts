/**
 * The words each record is compared on, from the code the pages use. Reads one JSON array of
 * [rowid, kind, record fields] per line and writes [rowid, full-text query, key] for the records
 * that have enough distinctive words. Used by ops/similar_lists.py.
 */
import { createInterface } from "node:readline";
import { similarKey, similarMatch, similarText } from "../src/ingest/public-directory-discover";

for await (const line of createInterface({ input: process.stdin })) {
  const [rowid, kind, fields] = JSON.parse(line);
  // SQL returns null for a field the record does not have.
  const record = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null));
  const { title, terms } = similarText({ kind, record } as unknown as Parameters<typeof similarText>[0]);
  const match = similarMatch(title, terms);
  if (match) process.stdout.write(JSON.stringify([rowid, match, await similarKey(match)]) + "\n");
}
