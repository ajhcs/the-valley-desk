export type Rate = { p: number | null; moe: number | null; n: number; d: number; ok: boolean };
export type Border = { a: number; b: number; key: string; ca: string; cb: string; kind: string; miles: number; apart: boolean; name: string };
export type Pair = { b: Border; key: string; hi: number; lo: number; H: Rate; L: Rate; gap: number | null; d: number; m: number | null; test: string; rank: number; tied: boolean };
export const MEASURES: Record<string, { name: string; dataset: string; ages: Record<string, string>; cells(age: string): { num: string[]; den: string[] } }>;
export const MOST: number;
export function opensOn(what: string, age: string): boolean;
export function ratesOf(answer: { n: number[]; nv: number[]; d: number[]; dv: number[] }): Rate[];
export function eligible(all: Rate[], borders: Border[], county: string, kind: string): Pair[];
