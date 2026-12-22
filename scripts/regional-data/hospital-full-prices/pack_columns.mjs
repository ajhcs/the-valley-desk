#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readdirSync, readFileSync, readSync, renameSync, writeFileSync, writeSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { limits, packPriceBlock, unpackPriceBlock } from './price-block.mjs';

const program = new URL('.', import.meta.url);
const catalogKey = 'hospital-prices/v1/catalog.json';
const codec = 'rank-columns-zstd-v1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const compact = value => Buffer.from(JSON.stringify(value));
const hash = /^[a-f0-9]{64}$/;
const filingId = /^[a-f0-9]{16}$/;
const rowKey = /^hospital-prices\/v1\/files\/([a-f0-9]{64})\/rows\/(\d{6})\.json\.gz$/;
const count = value => Number.isSafeInteger(value) && value > 0;
const byteRange = (offset, length, limit) =>
  Number.isSafeInteger(offset) && offset >= 0 && count(length) &&
  Number.isSafeInteger(offset + length) && offset + length <= limit;

function fail(condition, message) {
  if (!condition) throw new Error(message);
}

function parse(bytes, kind) {
  try {
    return JSON.parse(bytes);
  } catch {
    throw new Error(`Invalid ${kind} JSON`);
  }
}

function read(path, limit) {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(descriptor);
    fail(info.isFile() && count(info.size) && info.size <= limit, 'File exceeds limit or is not regular');
    return range(descriptor, 0, info.size);
  } finally {
    closeSync(descriptor);
  }
}

function range(descriptor, offset, length) {
  const bytes = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const actual = readSync(descriptor, bytes, filled, length - filled, offset + filled);
    if (!actual) throw new Error('Truncated range');
    filled += actual;
  }
  return bytes;
}

function object(packRoot, bucket, entry, limit) {
  const [part, offset, length, digest] = entry;
  fail(Number.isSafeInteger(part) && part >= 0 && part <= 999 &&
    count(length) && length <= limit && hash.test(digest), 'Invalid pinned source range');
  const path = join(packRoot, `data-${bucket}-${String(part).padStart(3, '0')}.pack`);
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(descriptor);
    fail(info.isFile() && byteRange(offset, length, info.size), 'Source range exceeds source image');
    const data = range(descriptor, offset, length);
    fail(sha(data) === digest, 'Pinned source object digest mismatch');
    return data;
  } finally {
    closeSync(descriptor);
  }
}

function jsonFile(name) {
  return parse(readFileSync(new URL(name, program)), 'source pin');
}

export function approvedReleases(fieldsRoot, factsRoot) {
  const fields = jsonFile('price-release.json');
  const facts = jsonFile('facts-release.json');
  const coverage = jsonFile('../hospital-coverage/price-corpus.json');
  fail(fields.tag === coverage.legacy_release, 'Fields release is outside reviewed coverage');
  return [
    { name: 'fields', root: fieldsRoot, projection: 'hospital-price-fields-v1',
      review: fields, catalogHash: coverage.catalog_sha256 },
    { name: 'facts', root: factsRoot, projection: 'hospital-price-facts-v1',
      review: facts, catalogHash: facts.catalogSha256, expected: jsonFile('facts-files.json') },
  ];
}

export function openApprovedSource({ name, root, projection, review, catalogHash, expected }) {
  fail(review.version === 1 && review.bucketHashes.length === 32 &&
    review.bucketHashes.every(value => hash.test(value)) && hash.test(catalogHash) &&
    review.tag === `hospital-prices-${sha(compact(review.bucketHashes)).slice(0, 24)}`, 'Invalid source release pin');
  let catalog;
  const rowLocations = new Map();
  for (const [number, pin] of review.bucketHashes.entries()) {
    const bucket = String(number).padStart(2, '0');
    const compressed = read(join(root, `index-${bucket}.bin`), 8 * 1024 * 1024);
    fail(sha(compressed) === pin, 'Pinned source index digest mismatch');
    const index = parse(gunzipSync(compressed, { maxOutputLength: 32 * 1024 * 1024 }), 'pinned source index');
    for (const [key, entry] of Object.entries(index)) {
      const match = rowKey.exec(key);
      if (!match && key !== catalogKey) {
        fail(!key.includes('/rows/'), 'Unrecognized price row path in pinned source index');
        continue;
      }
      fail(createHash('sha256').update(key).digest()[0] % 32 === number &&
        Array.isArray(entry) && entry.length === 4, 'Malformed pinned source index');
      if (key === catalogKey) {
        fail(!catalog, 'Duplicate pinned source catalog');
        const bytes = object(root, bucket, entry, 8 * 1024 * 1024);
        fail(sha(bytes) === catalogHash, 'Unapproved input catalog');
        catalog = parse(bytes, 'pinned source catalog');
        continue;
      }
      const [, digest, ordinal] = match;
      if (!rowLocations.has(digest)) rowLocations.set(digest, new Map());
      const locations = rowLocations.get(digest);
      fail(!locations.has(Number(ordinal)), 'Duplicate price shard');
      locations.set(Number(ordinal), { bucket, entry });
    }
  }
  fail(catalog?.version === 1 && catalog.projection === projection && Array.isArray(catalog.files),
    'Unapproved input catalog projection');
  const files = [];
  const seen = new Set();
  const expectedById = expected && new Map(expected.map(file => [file.id, file]));
  for (const file of catalog.files) {
    if (file.full_price_status !== 'indexed') continue;
    const digest = file.sha256;
    fail(filingId.test(file.id) && hash.test(digest) && ['csv', 'json'].includes(file.format) &&
      count(file.shard_count) && count(file.row_count) && !seen.has(file.id), 'Malformed approved filing');
    seen.add(file.id);
    if (expectedById) {
      const approved = expectedById.get(file.id);
      fail(approved?.sha256 === digest && approved.row_count === file.row_count && approved.format === file.format,
        'Filing is outside the approved facts scope');
    }
    const locations = rowLocations.get(digest);
    fail(locations?.size === file.shard_count, 'Source shard count differs from approved catalog');
    const shards = Array.from({ length: file.shard_count }, (_, ordinal) => {
      const location = locations.get(ordinal);
      fail(location, 'Missing approved source shard');
      return location;
    });
    rowLocations.delete(digest);
    files.push({ id: file.id, digest, root, source: name, shardCount: file.shard_count,
      rowCount: file.row_count, csv: file.format === 'csv', shards });
  }
  fail(rowLocations.size === 0 && (!expectedById || files.length === expectedById.size),
    'Price rows are outside the approved release scope');
  return files;
}

export function releasedFiles(releases) {
  const files = releases.flatMap(openApprovedSource).sort((left, right) => left.digest.localeCompare(right.digest));
  fail(files.length > 0 && new Set(files.map(file => file.digest)).size === files.length &&
    new Set(files.map(file => file.id)).size === files.length, 'Duplicate or empty release scope');
  return files;
}

export function rawShard(file, ordinal) {
  const { bucket, entry } = file.shards[ordinal];
  const original = object(file.root, bucket, entry, limits.source);
  const raw = gunzipSync(original, { maxOutputLength: limits.source });
  return { raw, sourceLength: original.length };
}

function writeFrame(descriptor, packed) {
  let written = 0;
  while (written < packed.length) {
    const actual = writeSync(descriptor, packed, written, packed.length - written);
    if (!actual) throw new Error('Price frame write did not complete');
    written += actual;
  }
}

function createFile(folder, file) {
  mkdirSync(folder, { mode: 0o700 });
  const pack = openSync(join(folder, 'rows.pack'), 'wx', 0o600);
  const index = [];
  let offset = 0;
  let rows = 0;
  try {
    for (let ordinal = 0; ordinal < file.shardCount; ordinal++) {
      const { raw } = rawShard(file, ordinal);
      const value = parse(raw, 'approved source shard');
      const { packed, inflatedLength } = packPriceBlock(value, file.csv);
      fail(byteRange(offset, packed.length, limits.pack), 'Price pack exceeds limit');
      fail(compact(unpackPriceBlock(packed, inflatedLength)).equals(raw), 'Price block round trip differs from pinned source');
      index.push([offset, packed.length, sha(packed), inflatedLength, value.rows.length]);
      writeFrame(pack, packed);
      offset += packed.length;
      rows += value.rows.length;
    }
  } finally {
    closeSync(pack);
  }
  const body = compact(index);
  fail(rows === file.rowCount && body.length <= limits.index, 'Index limit or row count differs from approved catalog');
  writeFileSync(join(folder, 'index.json'), body, { flag: 'wx', mode: 0o600 });
  return { id: file.id, source: file.source, rowCount: file.rowCount, shardCount: file.shardCount, indexSha256: sha(body) };
}

export function releasePin(sources, files) {
  const body = { version: 1, codec, r2Only: true, sources, files };
  return { ...body, tag: `hospital-price-columns-${sha(compact(body)).slice(0, 24)}` };
}

function only(root, expected) {
  fail(lstatSync(root).isDirectory(), 'Price release directory must be a physical directory');
  const actual = readdirSync(root);
  fail(actual.length === expected.size && actual.every(name => expected.has(name)), 'Unexpected price release object');
}

function verifyFiles(releases, scope, destination, pin, exactSource) {
  const expectedPin = releasePin(releases.map(r => r.review.tag), pin.files);
  fail(compact(pin).equals(compact(expectedPin)) &&
    scope.length === Object.keys(pin.files).length, 'Release pin is invalid or has an unexpected scope');
  const files = join(destination, 'files');
  only(files, new Set(scope.map(file => file.digest)));
  let shardCount = 0;
  let rowCount = 0;
  let sourceGzipBytes = 0;
  let rawBytes = 0;
  let packBytes = 0;
  let indexBytes = 0;
  const assets = [];
  for (const file of scope) {
    const approved = pin.files[file.digest];
    fail(approved?.id === file.id && approved.source === file.source &&
      approved.rowCount === file.rowCount && approved.shardCount === file.shardCount,
    'Modified or unknown filing in price pin');
    const folder = join(files, file.digest);
    only(folder, new Set(['index.json', 'rows.pack']));
    const body = read(join(folder, 'index.json'), limits.index);
    fail(sha(body) === approved.indexSha256, 'Price index digest mismatch');
    const index = parse(body, 'column index');
    fail(Array.isArray(index) && index.length === file.shardCount, 'Price index block count mismatch');
    const pack = openSync(join(folder, 'rows.pack'), constants.O_RDONLY | constants.O_NOFOLLOW);
    let offset = 0;
    let rows = 0;
    const packHash = createHash('sha256');
    try {
      const info = fstatSync(pack);
      fail(info.isFile() && count(info.size) && info.size <= limits.pack, 'Invalid price pack size');
      for (const [ordinal, tuple] of index.entries()) {
        fail(Array.isArray(tuple) && tuple.length === 5, 'Invalid price range tuple');
        const [start, length, digest, inflatedLength, blockRows] = tuple;
        fail(start === offset && byteRange(start, length, info.size) && length <= limits.frame &&
          hash.test(digest) && count(inflatedLength) && inflatedLength <= limits.columns && count(blockRows),
        'Invalid price range');
        const packed = range(pack, start, length);
        fail(sha(packed) === digest, 'Price range digest mismatch');
        packHash.update(packed);
        if (exactSource) {
          const { raw, sourceLength } = rawShard(file, ordinal);
          const unpacked = unpackPriceBlock(packed, inflatedLength);
          fail(unpacked.rows.length === blockRows && compact(unpacked).equals(raw), 'Verified block differs from approved source');
          sourceGzipBytes += sourceLength;
          rawBytes += raw.length;
        }
        offset += length;
        rows += blockRows;
      }
      fail(offset === info.size && rows === file.rowCount, 'Unindexed price bytes or mismatched row count');
    } finally {
      closeSync(pack);
    }
    const key = `${pin.tag}/files/${file.digest}`;
    assets.push(
      { key: `${key}/index.json`, bytes: body.length, sha256: approved.indexSha256 },
      { key: `${key}/rows.pack`, bytes: offset, sha256: packHash.digest('hex') },
    );
    shardCount += index.length;
    rowCount += rows;
    packBytes += offset;
    indexBytes += body.length;
  }
  return { tag: pin.tag, files: scope.length, shardCount, rowCount, sourceGzipBytes, rawBytes, packBytes, indexBytes, assets };
}

export function build(releases, destination, progress = () => {}) {
  fail(!existsSync(destination), 'Choose an unused price release destination');
  const scope = releasedFiles(releases);
  const staging = mkdtempSync(join(dirname(destination), `.${basename(destination)}-`));
  mkdirSync(join(staging, 'files'), { mode: 0o700 });
  const pinFiles = {};
  for (const [index, file] of scope.entries()) {
    pinFiles[file.digest] = createFile(join(staging, 'files', file.digest), file);
    progress(index + 1, scope.length);
  }
  const pin = releasePin(releases.map(r => r.review.tag), pinFiles);
  // Reopen each staged frame and verify its digest and exact coverage before exposing the destination.
  verifyFiles(releases, scope, staging, pin, false);
  writeFileSync(join(staging, 'columns-release.json'), JSON.stringify(pin, undefined, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  renameSync(staging, destination);
  return pin;
}

export function verify(releases, destination, trustedPin) {
  only(destination, new Set(['files', 'columns-release.json']));
  const pin = parse(read(join(destination, 'columns-release.json'), 1024 * 1024), 'column release pin');
  if (trustedPin !== undefined) fail(compact(trustedPin).equals(compact(pin)), 'Local columns release differs from trusted pin');
  return verifyFiles(releases, releasedFiles(releases), destination, pin, true);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, fields, facts, destination, pinFile, ...rest] = process.argv.slice(2);
  if (!['build', 'verify'].includes(command) || !fields || !facts || !destination || rest.length ||
      (command === 'build' && pinFile !== undefined)) {
    console.error('Usage: pack_columns.mjs build|verify FIELDS_PACKS FACTS_PACKS COLUMNS_DIR [TRUSTED_COLUMNS_PIN]');
    process.exitCode = 2;
  } else {
    try {
      const releases = approvedReleases(fields, facts);
      if (command === 'build') {
        const pin = build(releases, destination, (current, total) => {
          if (current === 1 || current % 10 === 0 || current === total) {
            console.error(`Packed ${current} / ${total} approved filings`);
          }
        });
        console.log(JSON.stringify({ tag: pin.tag, files: Object.keys(pin.files).length }));
      } else {
        const trusted = pinFile && parse(read(pinFile, 1024 * 1024), 'trusted column release pin');
        console.log(JSON.stringify(verify(releases, destination, trusted), undefined, 2));
      }
    } catch (error) {
      console.error(`Price column release failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
