import zlib from "node:zlib";
import type { Item, RowPart } from "./hospital-price-rows";

export const columnInflateLimit = 8 * 1024 * 1024;
export const columnRowLimit = 5_000;
export const columnPricesSupported = typeof zlib.zstdDecompressSync === "function";

type Reader<T> = (index: number) => T;

function invalid(): never {
  throw new Error("Invalid column price block");
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function text(value: unknown): value is string {
  return typeof value === "string";
}

function codeList(value: unknown): value is Item["c"] {
  return Array.isArray(value) && value.every(pair =>
    Array.isArray(pair) && pair.length === 2 && text(pair[0]) && (pair[1] === null || text(pair[1])));
}

/** Validate the stream once and provide random access without expanding its rows. */
function valueReader<T>(stream: unknown, count: number, valid: (value: unknown) => value is T): Reader<T> {
  if (!Array.isArray(stream)) return invalid();
  const [kind, value, entries] = stream as unknown[];
  switch (kind) {
    case 0:
      if (stream.length !== 2 || !valid(value)) return invalid();
      return () => value;
    case 1: {
      if (stream.length !== 3 || !valid(value) || !Array.isArray(entries) || entries.length % 2) return invalid();
      const changes = new Map<number, T>();
      let row = -1;
      for (let i = 0; i < entries.length; i += 2) {
        const delta: unknown = entries[i], changed: unknown = entries[i + 1];
        if (!integer(delta, 1, count - row - 1) || !valid(changed)) return invalid();
        row += delta;
        changes.set(row, changed);
      }
      return index => changes.has(index) ? changes.get(index)! : value;
    }
    case 2:
      if (stream.length !== 3 || !Array.isArray(value) || !value.length || !value.every(valid)
          || !Array.isArray(entries) || entries.length !== count
          || !entries.every(rank => integer(rank, 0, value.length - 1))) return invalid();
      return index => value[entries[index]];
    case 3:
      if (stream.length !== 2 || !Array.isArray(value) || value.length !== count || !value.every(valid)) return invalid();
      return index => value[index];
    default:
      return invalid();
  }
}

type ColumnRows = {
  code: string;
  uncoded: boolean;
  format: "csv" | "json";
  columns: number | null;
  inflatedBytes: number;
  expectedRows: number;
};

/** Called only for bytes verified against the checked-in source-bound release.
 * Code lookup and record numbers need no reconstruction of unrequested rows. */
export function columnRowPart(packed: Uint8Array, options: ColumnRows): RowPart {
  const { code, uncoded, format, columns, inflatedBytes, expectedRows } = options;
  if (!integer(inflatedBytes, 1, columnInflateLimit) || !integer(expectedRows, 1, columnRowLimit)) return invalid();
  if (!zlib.zstdDecompressSync) return invalid();
  // Workerd may reserve a larger output buffer before it knows the final size.
  const inflated = zlib.zstdDecompressSync(packed, { maxOutputLength: columnInflateLimit });
  if (inflated.length !== inflatedBytes) return invalid();
  const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(inflated));
  if (!Array.isArray(parsed) || parsed.length !== 7) return invalid();
  const [first, gaps, variants, ranks, csv, payload, count] = parsed as unknown[];
  if (!integer(first, 0) || !Array.isArray(gaps) || gaps.length % 2
      || !Array.isArray(variants) || !variants.length || !variants.every(codeList)
      || csv !== (format === "csv") || count !== expectedRows) return invalid();

  const rank = valueReader(ranks, count, (value): value is number => integer(value, 0, variants.length - 1));
  let values: Reader<Item["v"]>;
  if (csv) {
    // Blank trailing columns may be absent in an original row.
    if (!Array.isArray(payload) || columns === null || payload.length > columns) return invalid();
    const fields = payload.map(stream => valueReader(stream, count,
      (value): value is string | null => value === null || text(value)));
    values = index => fields.map(field => field(index));
  } else {
    values = valueReader(payload, count, text);
  }

  let previousGap = -1, lastNumber = first + count - 1;
  if (!Number.isSafeInteger(lastNumber)) return invalid();
  for (let i = 0; i < gaps.length; i += 2) {
    const position: unknown = gaps[i], delta: unknown = gaps[i + 1];
    if (!integer(position, Math.max(1, previousGap + 1), count - 1) || !integer(delta, 1)
        || !Number.isSafeInteger(lastNumber + delta)) return invalid();
    previousGap = position;
    lastNumber += delta;
  }

  const matches = variants.map(pairs => code ? pairs.some(([value]) => value === code) : !uncoded || !pairs.length);
  const selected: [index: number, number: number][] = [];
  let gap = 0, added = 0;
  for (let index = 0; index < count; index++) {
    if (!matches[rank(index)]) continue;
    while (gap < gaps.length && gaps[gap] <= index) {
      added += gaps[gap + 1];
      gap += 2;
    }
    selected.push([index, first + index + added]);
  }
  return {
    length: selected.length,
    number: index => selected[index]![1],
    items: (from, to) => selected.slice(from, to).map(([index, n]) => ({
      n, c: variants[rank(index)]!, v: values(index),
    })),
  };
}
