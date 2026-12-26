// Preserve the publisher's full cause label, including modifiers and exclusions.
export function select(name, params, read) {
  if (name !== "cause" && name !== "whole") return;
  if (!params?.cause || Object.keys(params).length !== 1) throw new Error("Choose one cause of death.");
  return read(name).filter(row => row.c === params.cause);
}
