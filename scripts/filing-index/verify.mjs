// Verify the Worker, JavaScript reader, local publication checks and every
// reported code against the same private SQLite source used by compile.py.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { filingReader } from '../../public/filing-index.js'
import { startLab, installStamp, objectKey } from './run.mjs'

const { mf, db, bucket, origin, endpoint } = await startLab()
const source = new DatabaseSync(process.env.LAB_SOURCE, { readOnly: true })
const responses = []
const read = filingReader(async (path, init) => {
  const res = await fetch(origin + path, init)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  responses.push({ status:res.status, authority:res.headers.get('x-index-authority') })
  return res
})
const check = index => index.count(['HCPCS:J9271', 'CPT:45385'])

async function timings(authority) {
  const elapsed = []
  for (let i = 0; i < 31; i++) {
    const start = performance.now()
    assert.equal(await read(check), 36)
    assert.equal(responses.at(-1).authority, authority)
    elapsed.push(performance.now() - start)
  }
  elapsed.sort((a, b) => a - b)
  return { samples:elapsed.length, median:elapsed[15], p95:elapsed[29] }
}

try {
  const { generation } = source.prepare('SELECT generation FROM code_price_link_release WHERE id=1').get()
  const samples = []
  let codes = 0
  let links = 0
  const start = performance.now()
  assert.equal(await read(check), 36)
  const initialMs = performance.now() - start
  assert.equal(responses[0].authority, 'full')
  await read(index => {
    const query = source.prepare('SELECT key,postings FROM code_price_postings WHERE generation=? ORDER BY key')
    for (const { key, postings } of query.iterate(generation)) {
      const actual = index.filings([key]).flatMap(f => f.reportedCodes.map(({ raw }) => [f.id, raw]))
      assert.equal(JSON.stringify(actual), postings, 'Filing mismatch for ' + key)
      if (codes % 17 === 0) samples.push(key)
      links += actual.length
      codes++
    }
    assert.equal(index.size, codes)
    assert.equal(index.count(['HCPCS:J9271','CPT:45385'],'any'), 58)
    assert.throws(() => index.count(['HCPCS:UNKNOWN']), RangeError)
  })
  assert.equal(responses.length, 2)
  const stampedMs = await timings('stamp')
  const before = responses.length
  const batchStart = performance.now()
  const matches = await read(index => samples.reduce((n, code) => n + index.count([code, 'HCPCS:J9271']), 0))
  const batchMs = performance.now() - batchStart
  assert.equal(responses.length, before + 1)

  // A publication change must revoke the cheap path in the same transaction.
  const edit = db.prepare("UPDATE commons_sources SET active=? WHERE track='hospital-prices' AND source_id=(SELECT source_id FROM code_price_files ORDER BY id LIMIT 1)")
  await edit.bind(0).run()
  assert.equal((await db.prepare('SELECT * FROM filing_index_stamp').all()).results.length, 0)
  await assert.rejects(read(check), /unavailable/)
  assert.equal((await fetch(endpoint)).status, 503)
  await edit.bind(1).run()
  assert.equal(await read(check), 36)
  const fullMs = await timings('full')
  await installStamp(db)
  assert.equal(await read(check), 36)
  assert.equal(responses.at(-1).authority, 'full')
  assert.equal(await read(check), 36)
  assert.equal(responses.at(-1).authority, 'stamp')
  const stampQuery = await db.prepare('SELECT nonce FROM filing_index_stamp WHERE id=1').all()
  assert.equal(stampQuery.meta.rows_read, 1)

  const corrupt = readFileSync(process.env.LAB_BLOB)
  corrupt[23] ^= 1
  await bucket.put(objectKey, corrupt)
  assert.equal((await fetch(endpoint)).status, 503)
  const report = JSON.stringify({ codes, links, initialMs, stampedMs, fullMs,
    batch:{ comparisons:samples.length, matches, requests:1, batchMs },
    rowsRead:stampQuery.meta.rows_read, invalidated:true, corruptionRejected:true }, null, 2)
  if (process.env.LAB_REPORT) writeFileSync(process.env.LAB_REPORT, report + '\n', { mode: 0o600 })
  else console.log(report)
} finally {
  source.close()
  await mf.dispose()
}
