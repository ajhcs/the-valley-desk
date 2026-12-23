import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { build, openApprovedSource, verify } from './pack_columns.mjs';
import { bundleRanges } from './bundle_column_ranges.mjs';
import { packPriceBlock, unpackPriceBlock } from './price-block.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const compact = value => Buffer.from(JSON.stringify(value));
const catalogKey = 'hospital-prices/v1/catalog.json';
const fieldRows = { rows: [
  { n: 2, c: [['0012', 'CPT'], ['0012', 'HCPCS'], ['α', null]], v: [null, '', '1.000'] },
  { n: 5, c: [], v: ['', null, '1.010'] },
  { n: 6, c: [['12', 'CPT']], v: [null, '', '0.00'] },
] };
const factRows = { rows: [
  { n: 8, c: [['A|B', 'LOCAL']], v: '{"standard_charges":[{"value":"1.20","notes":null}]}' },
  { n: 9, c: [], v: '{"order":["002",null]}' },
] };

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'price-column-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeSource(parent, name, digest, id, rows, { held = false } = {}) {
  const root = join(parent, name);
  mkdirSync(root);
  const csv = name === 'fields';
  const projection = csv ? 'hospital-price-fields-v1' : 'hospital-price-facts-v1';
  const record = {
    id, sha256: digest, full_price_status: held ? 'lookup_only' : 'indexed',
    row_count: rows.rows.length, shard_count: 1, format: csv ? 'csv' : 'json',
  };
  const catalog = compact({ version: 1, projection, files: [record] });
  const objectKey = `hospital-prices/v1/files/${digest}/rows/000000.json.gz`;
  const buckets = Array.from({ length: 32 }, () => []);
  for (const [key, body] of [[catalogKey, catalog], [objectKey, gzipSync(compact(rows))]]) {
    const bucket = createHash('sha256').update(key).digest()[0] % 32;
    buckets[bucket].push([key, body]);
  }
  const bucketHashes = [];
  for (const [number, entries] of buckets.entries()) {
    const suffix = String(number).padStart(2, '0');
    const index = {};
    let offset = 0;
    for (const [key, bytes] of entries) {
      index[key] = [0, offset, bytes.length, sha(bytes)];
      offset += bytes.length;
    }
    if (offset) writeFileSync(join(root, `data-${suffix}-000.pack`), Buffer.concat(entries.map(entry => entry[1])));
    const compressed = gzipSync(compact(index));
    bucketHashes.push(sha(compressed));
    writeFileSync(join(root, `index-${suffix}.bin`), compressed);
  }
  return {
    name, root, projection, catalogHash: sha(catalog),
    review: { version: 1, bucketHashes, tag: `hospital-prices-${sha(compact(bucketHashes)).slice(0, 24)}` },
    expected: csv ? undefined : [record],
  };
}

test('retains raw amounts, nulls, JSON text, ordered variants, source row numbers and exact code lookups', () => {
  for (const [value, csv] of [[fieldRows, true], [factRows, false]]) {
    const { packed, inflatedLength } = packPriceBlock(value, csv);
    assert.deepEqual(unpackPriceBlock(packed, inflatedLength), value);
    const sought = value.rows[0].c[0][0];
    assert.deepEqual(unpackPriceBlock(packed, inflatedLength, sought), { rows: [value.rows[0]] });
    assert.deepEqual(unpackPriceBlock(packed, inflatedLength, 'absent'), { rows: [] });
    assert.throws(() => unpackPriceBlock(packed, inflatedLength + 1), /length/);
  }
  assert.throws(() => packPriceBlock({ rows: [fieldRows.rows[1], fieldRows.rows[0]] }, true), /order/);
});

test('reconstructs all stream kinds after looking up a repeated code', () => {
  const value = {
    rows: Array.from({ length: 60 }, (_, index) => ({
      n: index + (index >= 34 ? 6 : 1),
      c: index % 3 === 1 ? [['match', 'LOCAL'], ['match', null]] : [],
      v: [null, index === 19 ? 'rare' : '', String(index % 4), String(index)],
    })),
  };
  const { packed, inflatedLength } = packPriceBlock(value, true);
  assert.deepEqual(unpackPriceBlock(packed, inflatedLength), value);
  assert.deepEqual(unpackPriceBlock(packed, inflatedLength, 'match'), {
    rows: value.rows.filter(row => row.c.length > 0),
  });
});

test('derives deterministic private packs for the exact approved scopes and rechecks persisted bytes', t => {
  const root = temporary(t);
  const fields = writeSource(root, 'fields', 'a'.repeat(64), '1'.repeat(16), fieldRows);
  const facts = writeSource(root, 'facts', 'b'.repeat(64), '2'.repeat(16), factRows);
  const sources = [fields, facts];
  const destination = join(root, 'built');
  const pin = build(sources, destination);
  const receipt = verify(sources, destination, pin);
  assert.equal(receipt.assets.length, 4);
  assert.equal(receipt.files, 2);
  assert.equal(receipt.shardCount, 2);
  assert.equal(receipt.rowCount, 5);
  const ranges = bundleRanges(destination, pin);
  for (const [file, record] of Object.entries(pin.files)) {
    const table = Buffer.from(ranges[record.indexSha256], 'base64');
    const entries = JSON.parse(readFileSync(join(destination, 'files', file, 'index.json')));
    assert.equal(table.length, 40);
    assert.deepEqual(entries, [[0, table.readUIntLE(0, 3), table.toString('hex', 8), table.readUIntLE(3, 3), table.readUInt16LE(6)]]);
  }
  assert.deepEqual(build(sources, join(root, 'repeat')), pin);
  assert.throws(() => build(sources, destination), /unused/);
  assert.throws(() => verify(sources, destination, { ...pin, tag: 'other' }), /trusted pin/);
  const fieldsPack = join(destination, 'files', 'a'.repeat(64), 'rows.pack');
  const packed = readFileSync(fieldsPack);
  packed[0] ^= 1;
  writeFileSync(fieldsPack, packed);
  assert.throws(() => verify(sources, destination, pin), /range digest mismatch/);
  packed[0] ^= 1;
  writeFileSync(fieldsPack, packed);
  appendFileSync(fieldsPack, Buffer.from('trailing'));
  assert.throws(() => verify(sources, destination, pin), /Unindexed price bytes/);
});

test('rejects held rows, changed source index bytes and unknown facts approvals', t => {
  const root = temporary(t);
  const held = writeSource(root, 'fields', 'c'.repeat(64), '3'.repeat(16), fieldRows, { held: true });
  assert.throws(() => openApprovedSource(held), /outside the approved release scope/);
  const facts = writeSource(root, 'facts', 'b'.repeat(64), '2'.repeat(16), factRows);
  assert.throws(() => openApprovedSource({ ...facts, expected: [{ ...facts.expected[0], sha256: 'c'.repeat(64) }] }),
    /outside the approved facts scope/);
  const indexPath = join(facts.root, 'index-00.bin');
  appendFileSync(indexPath, Buffer.from('corrupt'));
  assert.throws(() => openApprovedSource(facts), /source index digest mismatch/);
});
