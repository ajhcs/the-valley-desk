import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { filingReader } from '../../public/filing-index.js'

test('a failed download or a mismatched digest never reaches the decoder or user operation', async () => {
  let calls = 0
  const run = filingReader(async (url, opts) => {
    assert.equal(url, '/api/data/v1/filing-index')
    assert.equal(opts.cache, 'no-store')
    return calls++ === 0 ? new Response('not a bundle') : new Response(null, {status:503})
  })
  await assert.rejects(run(() => assert.fail('invalid digest')), /verification failed/)
  await assert.rejects(run(() => assert.fail('missing authority')), /unavailable/)
  assert.equal(calls, 2)
})

test('a larger release can match a code in the 104th filing and reject a changed revision', async () => {
  const files = Array.from({ length: 104 }, (_, i) => [String(i), 'a'.repeat(64), 'Example', ['Site ' + i]])
  const header = Buffer.from(JSON.stringify({ files, formats:[[]], revision:'test', day:'2026-01-01' }))
  const mask = Buffer.alloc(13)
  mask[0] = 1
  mask[12] = 128
  const parts = [header, Buffer.from('\x00CPT:01234\x00'), Buffer.alloc(2), mask, Buffer.from([1,0,0,0,0,0])]
  const signature = Buffer.alloc(24)
  signature.write('TVD1')
  parts.forEach((part,i) => signature.writeUInt32LE(part.length, 4 + 4*i))
  const bytes = gzipSync(Buffer.concat([signature, ...parts]))
  const hash = createHash('sha256').update(bytes).digest('hex')
  const calls = []
  const read = filingReader(async path => {
    calls.push(path)
    if (path.endsWith('?check=1')) return Response.json({ revision:'new', sha256:hash, files:104, codes:1 })
    return new Response(bytes, { headers:{ 'x-index-sha256':hash, 'x-index-revision':'test' } })
  })
  const compare = index => index.filings(['CPT:01234']).map(f => f.id)
  assert.deepEqual(await read(compare), ['0', '103'])
  await assert.rejects(read(compare), /revision changed/)
  assert.deepEqual(await read(compare), ['0', '103'])
  assert.deepEqual(calls, ['/api/data/v1/filing-index', '/api/data/v1/filing-index?check=1', '/api/data/v1/filing-index'])
})
