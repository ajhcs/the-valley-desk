// Reconstruct the approved input with the actual Worker range and row readers.
// This separate check never calls the builder decoder or the gzip fallback.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { approvedReleases, releasedFiles, rawShard } from './pack_columns.mjs'
import release from './columns-release.json' with { type:'json' }
import { getHospitalPriceColumn } from '../../../src/data/hospital-price-store.ts'
import { columnRowPart } from '../../../src/data/hospital-price-columns.ts'

const [fields, facts, columns] = process.argv.slice(2)
if (!columns) throw Error('Supply the fields, facts and verified columns directories')
const sources = approvedReleases(fields, facts)
const files = releasedFiles(sources)
assert.equal(files.length, Object.keys(release.files).length)
const totals = { files:0, rows:0, frames:0, bytes:0, ranges:0, filtered:0, coded:0, uncoded:0 }
for (const file of files) {
  const pack = readFileSync(join(columns, 'files', file.digest, 'rows.pack'))
  const identity = { id:file.id, sha256:file.digest, rowCount:file.rowCount, shardCount:file.shardCount,
    projection:sources.find(source => source.name === file.source).projection }
  const bucket = { async get(key, {range}) {
    assert.equal(key, release.tag + '/files/' + file.digest + '/rows.pack')
    totals.ranges++
    return { body:new Response(pack.subarray(range.offset, range.offset + range.length)).body }
  } }
  for (let i = 0; i < file.shardCount; i++) {
    const item = await getHospitalPriceColumn(identity, i, { columnRelease:release.tag, bucket })
    assert.ok(item)
    const { raw } = rawShard(file, i)
    const { rows } = JSON.parse(raw)
    const format = file.csv ? 'csv' : 'json'
    const options = { format, columns:file.csv ? rows[0].v.length : null,
      inflatedBytes:item.inflatedBytes, expectedRows:item.rowCount }
    const read = (code, uncoded) => columnRowPart(item.bytes, { ...options, code, uncoded })
    const all = read('', false)
    assert.ok(Buffer.from(JSON.stringify({ rows:all.items(0) })).equals(raw), 'Source bytes changed')
    const representative = rows.find((r, j) => j >= rows.length / 2 && r.c.length) ?? rows.find(r => r.c.length)
    const code = representative?.c[0][0]
    for (const uncoded of [true, false]) {
      if (!uncoded && !code) continue
      const expected = rows.filter(r => uncoded ? !r.c.length : r.c.some(pair => pair[0] === code))
      if (uncoded && !expected.length) continue
      const selected = read(uncoded ? '' : code, uncoded)
      assert.equal(selected.length, expected.length)
      assert.equal(JSON.stringify(selected.items(0)), JSON.stringify(expected))
      for (let j = 0; j < selected.length; j++) assert.equal(selected.number(j), expected[j].n)
      if (uncoded) totals.uncoded += selected.length
      else { totals.coded += selected.length; totals.filtered++ }
    }
    totals.frames++
    totals.rows += rows.length
    totals.bytes += raw.length
  }
  totals.files++
  console.error('Checked ' + totals.files + '/' + files.length + ' filings')
}
assert.equal(totals.ranges, totals.frames)
console.log(JSON.stringify(totals, null, 2))
