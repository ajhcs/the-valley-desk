export const ASK: Record<string, { all: Record<string, [string, RegExp, string[]?]> }>;
export const ASKS: string[];
export function tag<T extends { title: string; terms: string | null; type: string }>(row: T): T & { tags: Record<string, Record<string, string>> };
