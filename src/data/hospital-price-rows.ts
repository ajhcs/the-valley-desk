export type Item = { n: number; c: [string, string | null][]; v: (string | null)[] | string };
/** The chosen rows of one file part, in file order. Values are parsed only for the rows asked for. */
export type RowPart = { length: number; number(index: number): number; items(from: number, to?: number): Item[] };

const opening = '{"rows":[', rowStart = '{"n":', rowValues = ',"v":';
const quote = 34, closing = 125, space = 32;
// Codes that JSON writes as themselves, so their text can be searched for.
const plain = /^[\w .:+#&()-]+$/;

/** Whether every object after the outer one is a row, set directly after the row before it. An opening
 * brace in reader text can look like an object, which only means the part is parsed whole. */
function onlyRows(text: string) {
  for (let at = text.indexOf("{", 1); at >= 0; at = text.indexOf("{", at + 1)) {
    const then = text.charCodeAt(at + 1);
    if (then !== quote && then !== closing && then > space) continue;
    if (!text.startsWith(rowStart, at) || at > opening.length && !text.startsWith("},", at - 2)) return false;
  }
  return true;
}

/**
 * A part holds up to 5,000 rows and a page shows a few, so parsing all of it was most of a page's
 * CPU time. Rows are {"n":…,"c":[[code,type]],"v":…} and hold strings or lists of strings and nulls.
 * A quote inside a JSON string is escaped, so `{"n":` occurs only where a row begins and `,"v":`
 * only where its values do. A part that is not laid out exactly this way is parsed whole.
 */
export function rowPart(text: string, code = "", uncoded = false): RowPart {
  return scanned(text, code, uncoded) ?? parsed(text, code, uncoded);
}

export function itemRows(rows: Item[]): RowPart {
  return { length: rows.length, number: index => rows[index]!.n, items: (from, to) => rows.slice(from, to) };
}

function parsed(text: string, code: string, uncoded: boolean) {
  return itemRows((JSON.parse(text) as { rows: Item[] }).rows.filter(row =>
    code ? row.c.some(([value]) => value === code) : uncoded ? !row.c.length : true));
}

function scanned(text: string, code: string, uncoded: boolean): RowPart | undefined {
  if (!text.startsWith(opening + rowStart) || !text.endsWith("]}") || !onlyRows(text)) return undefined;
  const last = text.length - 2;
  const next = (from: number) => {
    const at = text.indexOf(rowStart, from);
    return at < 0 ? last : at;
  };
  const row = (start: number) => {
    const following = next(start + 1);
    return JSON.parse(text.slice(start, following === last ? last : following - 1)) as Item;
  };
  const codes = (start: number) => {
    const values = text.indexOf(rowValues, start);
    if (values < 0 || values >= next(start + 1)) return undefined;
    const { c } = JSON.parse(text.slice(start, values) + "}") as Partial<Item>;
    return Array.isArray(c) ? c : undefined;
  };
  const starts: number[] = [];
  try {
    row(text.lastIndexOf(rowStart)); // A part cut short ends in a broken row.
    // A plain character written as an escape would hide a code from the search.
    if (code && plain.test(code) && !text.includes("\\u00")) {
      const name = JSON.stringify(code);
      for (let hit = text.indexOf(name, opening.length); hit >= 0; hit = text.indexOf(name, next(hit))) {
        const start = text.lastIndexOf(rowStart, hit), held = codes(start);
        if (!held) return undefined;
        if (held.some(([value]) => value === code)) starts.push(start);
      }
    } else {
      for (let start = opening.length; start < last; start = next(start + 1)) {
        if (code || uncoded) {
          const held = codes(start);
          if (!held) return undefined;
          if (code ? !held.some(([value]) => value === code) : held.length) continue;
        }
        starts.push(start);
      }
    }
  } catch {
    return undefined; // Parsing the whole part reports what is wrong with it.
  }
  return {
    length: starts.length,
    number: index => Number.parseInt(text.slice(starts[index]! + rowStart.length, starts[index]! + rowStart.length + 16), 10),
    items: (from, to) => starts.slice(from, to).map(row),
  };
}
