import names from "../content/public-directory-software-names.json";
import { projectPath } from "./public-directory-data";

type Entry = {
  owner: string;
  relation?: "fork" | "based-on" | "same" | "same-name" | "forked-by";
  to?: string;
  name?: string;
  by?: { to: string; name: string }[];
};
const entries = names as Record<string, Entry>;
const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const link = (id: string, name: string) => `<a href="${esc(projectPath({ id }))}">${esc(name)}</a>`;

/**
 * Software names that appear on more than one listing: the account that owns each, and how the
 * listings relate. Only what a repository page states is called a fork or a basis; two listings with
 * one name and no stated link are shown with each other's owner and left uncalled.
 */
export function repeatedName(id: string) {
  const entry = entries[id];
  if (!entry) return undefined;
  const line = entry.relation === "fork" ? `Fork of ${link(entry.to!, entry.name!)}`
    : entry.relation === "based-on" ? `Based on ${link(entry.to!, entry.name!)}, as its description says`
    : entry.relation === "same" ? `The same repository as ${link(entry.to!, entry.name!)}`
    : entry.relation === "same-name" ? `The same name is also listed as ${link(entry.to!, entry.name!)}`
    : entry.relation === "forked-by" ? `Forked by ${entry.by!.map((fork) => link(fork.to, fork.name)).join(", ")}`
    : "";
  return { owner: entry.owner, line };
}
