// Offline build step after pack_columns.mjs verify. Contains only lengths,
// row counts and digests. The Worker derives offsets from contiguous ranges.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import pin from './columns-release.json' with { type: 'json' }

export function bundleRanges(directory, release = pin) {
  const result = {}
  for (const [digest, file] of Object.entries(release.files)) {
    assert.match(digest, /^[0-9a-f]{64}$/)
    const input = readFileSync(join(directory, 'files', digest, 'index.json'))
    assert.equal(createHash('sha256').update(input).digest('hex'), file.indexSha256)
    const entries = JSON.parse(input)
    assert.equal(entries.length, file.shardCount)
    const packed = Buffer.alloc(40 * entries.length)
    let offset = 0, count = 0
    for (const [i, [start, length, hash, size, rows]] of entries.entries()) {
      assert.equal(start, offset)
      assert.match(hash, /^[0-9a-f]{64}$/)
      const at = i * 40
      packed.writeUIntLE(length, at, 3)
      packed.writeUIntLE(size, at + 3, 3)
      packed.writeUInt16LE(rows, at + 6)
      packed.write(hash, at + 8, 32, 'hex')
      count += rows
      offset += length
    }
    assert.equal(count, file.rowCount)
    result[file.indexSha256] = packed.toString('base64')
  }
  return result
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw Error('Supply the verified columns directory')
  console.log(JSON.stringify(bundleRanges(process.argv[2]), null, 2))
}
