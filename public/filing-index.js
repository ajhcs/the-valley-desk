// Only decode the exact compressed artifact
// attested by the Worker. No persistent storage or service worker is needed.
const utf = new TextDecoder('utf-8', { fatal: true })

function unpack(raw) {
  if (utf.decode(raw.subarray(0, 4)) !== 'TVD1') throw Error('Unknown index format')
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  let offset = 24
  const [header, prefix, refs, bitmaps, patterns] = Array.from({ length: 5 }, (_, i) => {
    const size = view.getUint32(4 + i * 4, true)
    const field = raw.subarray(offset, offset + size)
    offset += size
    return field
  })
  if (offset !== raw.length || patterns.length % 2) throw Error('Incomplete index')

  const { files, formats, revision, day } = JSON.parse(utf.decode(header))
  const keys = []
  let prior = ''
  for (let i = 0; i < prefix.length;) {
    const end = prefix.indexOf(0, i + 1)
    if (end < 0 || prefix[i] > prior.length) throw Error('Invalid key')
    prior = prior.slice(0, prefix[i]) + utf.decode(prefix.subarray(i + 1, end))
    keys.push(prior)
    i = end + 1
  }
  const width = Math.max(10, Math.ceil(files.length / 8))
  if (refs.length !== 2 * keys.length || !files.length || bitmaps.length % width) throw Error('Invalid key table')

  // Keep the original ten bytes through 80 filings, then grow with the catalog.
  // A pattern may contain multiple
  // spellings of a code from the same filing. Count that filing only once.
  const masks = []
  for (let i = 0; i < bitmaps.length; i += width) {
    let bits = 0n
    for (let j = width - 1; j >= 0; j--) bits = (bits << 8n) | BigInt(bitmaps[i + j])
    if (bits >> BigInt(files.length)) throw Error('Invalid filing reference')
    masks.push(bits)
  }
  const word = (table, i) => table[i] | (table[i + 1] << 8)
  const groups = []
  for (let i = 0; i < patterns.length;) {
    const entries = word(patterns, i)
    i += 2
    if (i + 4 * entries > patterns.length) throw Error('Incomplete pattern')
    const variants = []
    let bits = 0n
    for (let j = 0; j < entries; j++, i += 4) {
      const mask = masks[word(patterns, i)]
      const format = formats[word(patterns, i + 2)]
      if (!format || mask === undefined) throw Error('Unknown pattern')
      variants.push({ mask, format })
      bits |= mask
    }
    groups.push({ variants, bits })
  }

  const byKey = new Map(keys.map((key, i) => [key, groups[word(refs, 2 * i)]]))
  function match(codes, mode = 'all') {
    if (!codes.length || !['all', 'any'].includes(mode)) throw Error('Invalid question')
    let mask = mode === 'all' ? (1n << BigInt(files.length)) - 1n : 0n
    for (const code of codes) {
      const group = byKey.get(code)
      if (!group) throw RangeError('Unknown code')
      mask = mode === 'all' ? mask & group.bits : mask | group.bits
    }
    return mask
  }

  function reported(key, bit) {
    const name = key.slice(key.indexOf(':') + 1)
    return byKey.get(key).variants.filter(v => v.mask & bit).map(({ format }) =>
      format.length ? format.map(x => typeof x === 'number' ? name[x] : x).join('') : name
    ).sort()
  }

  function count(codes, mode) {
    let bits = match(codes, mode)
    let n = 0
    while (bits) {
      bits &= bits - 1n
      n++
    }
    return n
  }

  function filings(codes, mode) {
    const bits = match(codes, mode)
    return files.flatMap(([id, sha256, publisher, locations], i) => {
      const bit = 1n << BigInt(i)
      if (!(bits & bit)) return []
      const reportedCodes = codes.flatMap(code => reported(code, bit).map(raw => ({ code, raw })))
      return [{ id, sha256, publisher, locations, reportedCodes }]
    })
  }
  return { revision, day, filings, count, size: keys.length, fileCount: files.length }
}

// Authorize one bounded operation, including a batch of comparisons. A subsequent
// operation always rechecks publication, even when no bytes have changed.
export function filingReader(request = fetch) {
  const path = '/api/data/v1/filing-index'
  let cached
  async function read(url) {
    const result = await request(url, { cache: 'no-store', redirect: 'error', credentials: 'omit' })
    if (!result.ok) throw Error('Filing index unavailable')
    return result
  }
  return async function run(operation) {
    try {
      if (cached) {
        const head = await (await read(path + '?check=1')).json()
        if (head.revision !== cached.index.revision || head.sha256 !== cached.hash ||
            head.codes !== cached.index.size || head.files !== cached.index.fileCount) {
          throw Error('Index revision changed')
        }
      } else {
        const response = await read(path)
        const bytes = await response.arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('')
        if (hash !== response.headers.get('x-index-sha256')) throw Error('Index verification failed')
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
        const index = unpack(new Uint8Array(await new Response(stream).arrayBuffer()))
        if (index.revision !== response.headers.get('x-index-revision')) throw Error('Index revision mismatch')
        cached = { hash, index }
      }
    } catch (error) {
      cached = undefined
      throw error
    }
    return operation(cached.index)
  }
}
