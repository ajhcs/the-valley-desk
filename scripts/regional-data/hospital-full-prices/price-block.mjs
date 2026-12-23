// Lossless rank/dictionary representation of one digest-verified price shard.
import { Buffer } from 'node:buffer';
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib';

export const limits = Object.freeze({
  source: 16 * 1024 * 1024,
  pack: 512 * 1024 * 1024,
  frame: 4 * 1024 * 1024,
  columns: 8 * 1024 * 1024,
  index: 1024 * 1024,
});

const compression = { params: { [constants.ZSTD_c_compressionLevel]: 9 } };

function stream(values) {
  const frequencies = new Map();
  let mode;
  let frequency = 0;
  for (const value of values) frequencies.set(value, (frequencies.get(value) ?? 0) + 1);
  for (const [value, count] of frequencies) {
    if (count > frequency) {
      mode = value;
      frequency = count;
    }
  }
  if (frequency === values.length) return [0, mode];
  if (frequency >= values.length * 0.8) {
    const changes = [];
    let previous = -1;
    values.forEach((value, index) => {
      if (value !== mode) {
        changes.push(index - previous, value);
        previous = index;
      }
    });
    return [1, mode, changes];
  }
  if (frequencies.size * 4 < values.length) {
    const dictionary = [...frequencies.keys()];
    const ranks = new Map(dictionary.map((value, index) => [value, index]));
    return [2, dictionary, values.map(value => ranks.get(value))];
  }
  return [3, values];
}

export function packPriceBlock(value, csv) {
  const rows = value.rows;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Missing price rows');
  const first = rows[0].n;
  const variants = [];
  const ranks = new Map();
  const codes = [];
  const gaps = [];
  let previous = first - 1;
  for (const [index, row] of rows.entries()) {
    if (!Number.isSafeInteger(row.n) || row.n <= previous || !Array.isArray(row.c)) {
      throw new Error('Invalid source row order or codes');
    }
    const gap = row.n - previous - 1;
    if (gap) gaps.push(index, gap);
    previous = row.n;
    const key = JSON.stringify(row.c);
    if (!ranks.has(key)) {
      ranks.set(key, variants.length);
      variants.push(row.c);
    }
    codes.push(ranks.get(key));
  }
  let payload;
  if (csv) {
    const width = rows[0].v?.length;
    if (!width || !rows.every(row => Array.isArray(row.v) && row.v.length === width)) {
      throw new Error('Invalid CSV column width');
    }
    payload = Array.from({ length: width }, (_, column) => stream(rows.map(row => row.v[column])));
  } else {
    if (!rows.every(row => typeof row.v === 'string')) throw new Error('Invalid embedded JSON');
    payload = stream(rows.map(row => row.v));
  }
  const encoded = Buffer.from(JSON.stringify([first, gaps, variants, stream(codes), csv, payload, rows.length]));
  if (encoded.length > limits.columns) throw new Error('Price column block exceeds limit');
  const packed = zstdCompressSync(encoded, compression);
  if (packed.length > limits.frame) throw new Error('Price frame exceeds limit');
  return { packed, inflatedLength: encoded.length };
}

function take([kind, value, rest], indices) {
  if (kind === 0) return Array(indices.length).fill(value);
  if (kind === 2) return indices.map(index => value[rest[index]]);
  if (kind === 3) return indices.map(index => value[index]);
  if (kind !== 1) throw new Error('Unknown price stream encoding');
  let position = -1;
  let next = 0;
  let replacement = value;
  return indices.map(index => {
    while (next < rest.length && index > position) {
      position += rest[next++];
      replacement = rest[next++];
    }
    return position === index ? replacement : value;
  });
}

export function unpackPriceBlock(packed, inflatedLength, sought) {
  if (!Number.isSafeInteger(inflatedLength) || inflatedLength < 1 || inflatedLength > limits.columns ||
      !packed.length || packed.length > limits.frame) throw new Error('Invalid price block length');
  const encoded = zstdDecompressSync(packed, { maxOutputLength: inflatedLength });
  if (encoded.length !== inflatedLength) throw new Error('Price column output length differs from index');
  let data;
  try {
    data = JSON.parse(encoded);
  } catch {
    throw new Error('Invalid decoded price column JSON');
  }
  const [first, gaps, variants, ranks, csv, payload, count] = data;
  const indices = Array.from({ length: count }, (_, index) => index);
  const codes = take(ranks, indices);
  const matching = sought === undefined ? undefined : variants.map(array => array.some(pair => pair[0] === sought));
  const selected = matching ? indices.filter(index => matching[codes[index]]) : indices;
  let additional = 0;
  let gap = 0;
  const numbers = selected.map(index => {
    while (gap < gaps.length && gaps[gap] <= index) {
      additional += gaps[gap + 1];
      gap += 2;
    }
    return first + index + additional;
  });
  const values = csv ? payload.map(column => take(column, selected)) : take(payload, selected);
  return { rows: selected.map((index, offset) => ({
    n: numbers[offset],
    c: variants[codes[index]],
    v: csv ? values.map(column => column[offset]) : values[offset],
  })) };
}
