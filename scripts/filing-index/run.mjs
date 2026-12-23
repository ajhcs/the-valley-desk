// A loopback-only Worker rehearsal. No Wrangler configuration or cloud account is used.
import { readFileSync, existsSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions, Log, LogLevel } from 'miniflare'
import { filingNames } from './names.ts'

import indexRelease from './release.json' with { type: 'json' }

export const objectKey = 'filing-index/v1/' + indexRelease.version.sha256 + '.bin.gz'
const release = indexRelease.version.revision

const folder = new URL('./', import.meta.url)
const endpoint = '/api/data/v1/filing-index'

async function seed(db, path) {
  const source = new DatabaseSync(path, { readOnly: true })
  try {
    // Keep the exact live keys. The Worker never needs the original posting and glossary bodies here.
    for (const [name, where] of [
      ['commons_sources', "track='hospital-prices'"],
      ['commons_records', "track='hospital-prices'"],
      ['code_price_link_builds'], ['code_price_link_release'], ['code_price_files'],
      ['code_price_postings', '0'],
      ['code_meanings', '0'], ['code_meaning_release'], ['code_meaning_context', "section='code-outcomes'"]
    ]) {
      const schema = source.prepare('SELECT sql FROM sqlite_master WHERE type=? AND name=?').get('table', name)
      await db.prepare(schema.sql).run()
      const rows = source.prepare('SELECT * FROM ' + name + (where ? ' WHERE ' + where : '')).all()
      const queries = rows.map(row => db.prepare('INSERT INTO '+name+' VALUES ('+Object.keys(row).map(() => '?').join(',')+')').bind(...Object.values(row)))
      for (let i = 0; i < queries.length; i += 32) await db.batch(queries.slice(i, i + 32))
    }
    const keys = source.prepare('SELECT key FROM code_price_postings WHERE generation=? ORDER BY key')
      .all(indexRelease.version.generation).map(row => row.key)
    const glossary = source.prepare('SELECT system,code FROM code_meanings WHERE generation=?')
      .all(indexRelease.glossary.generation).map(row => [row.system, row.code])
    for (const [rows, generation, sql] of [
      [keys, indexRelease.version.generation, "INSERT INTO code_price_postings SELECT ?,value,'[]' FROM json_each(?)"],
      [glossary, indexRelease.glossary.generation, "INSERT INTO code_meanings SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),'{}' FROM json_each(?)"],
    ]) {
      for (let i = 0; i < rows.length; i += 1000) {
        await db.prepare(sql).bind(generation, JSON.stringify(rows.slice(i, i + 1000))).run()
      }
    }
  } finally { source.close() }
}

function assets(request) {
  const name = new URL(request.url).pathname.slice(1)
  if (name === 'filing-names.js') return new Response(filingNames(), {
    headers: { 'content-type': 'text/javascript', 'cache-control': 'no-store' }
  })
  const file = resolve('public', name)
  if (!/^[a-zA-Z0-9.-]+\.(?:css|m?js|png|ico|svg)$/.test(name) ||
    !existsSync(file) || !statSync(file).isFile()) return new Response(null, { status: 404 })
  const type = name.endsWith('css') ? 'text/css' : name.endsWith('js') ? 'text/javascript' : name.endsWith('svg') ? 'image/svg+xml' : 'image/png'
  return new Response(readFileSync(file), { headers: { 'content-type': type, 'cache-control': 'no-store' } })
}

const wrapper = `
  import app from './worker.js'
  export default { async fetch(req, env, ctx) {
    const url = new URL(req.url)
    if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return new Response(null,{status:404})
    if (url.pathname === '${endpoint}' || url.pathname.startsWith('/_directory-assets/') ||
        (url.pathname === '/discover/data' && url.search === '?view=codes')) return app.fetch(req, env, ctx)
    return env.ASSETS.fetch(req)
  }}
`

export async function installStamp(db) {
  await db.prepare('INSERT OR REPLACE INTO filing_index_stamp VALUES(1,lower(hex(randomblob(32))))').run()
}

async function migrate(db) {
  const commands = readFileSync(new URL('../../migrations-data/0017_filing_index.sql', folder),'utf8').split('\n')
    .map(s => s.trim()).filter(s => s && !s.startsWith('--'))
  await db.batch(commands.map(sql => db.prepare(sql)))
}

export async function startLab({ enabled = true, stamp = true, source = process.env.LAB_SOURCE, blob = process.env.LAB_BLOB } = {}) {
  if (!source || !blob) throw Error('Set LAB_SOURCE and LAB_BLOB to the private rehearsal database and the compiled gzip index.')
  const output = await build({
    stdin: { contents: wrapper, resolveDir: process.cwd() },
    bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false,
    external: ['node:*','cloudflare:*'], logLevel: 'error'
  })
  const mf = new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1', port:0, modules:true, script:output.outputFiles[0].text,
    compatibilityDate:'2026-08-26', compatibilityFlags:['nodejs_compat'],
    cf:false, telemetry:{enabled:false},
    log: new Log(LogLevel.ERROR),
    bindings: { DIRECTORY_PUBLIC_ENABLED:'true', VALLEY_FILING_INDEX_RELEASE:enabled?release:'',
      CF_VERSION_METADATA:{ id:'11112222-3333-4444-5555-666677778888' }, BUILD_SHA:'local-trial' },
    d1Databases:['VALLEY_DATA_DB'], r2Buckets:['VALLEY_PRICE_BUCKET'],
    serviceBindings: { ASSETS:assets },
    outboundService: () => new Response('External requests are disabled.',{status:403})
  }))
  try {
    const db = await mf.getD1Database('VALLEY_DATA_DB')
    const bucket = await mf.getR2Bucket('VALLEY_PRICE_BUCKET')
    await seed(db, source)
    if (stamp) await migrate(db)
    await bucket.put(objectKey, readFileSync(blob))
    const url = await mf.ready
    return { mf, db, bucket, origin:url.origin, page:new URL('/discover/data?view=codes', url).href, endpoint:new URL(endpoint, url).href }
  } catch (err) { await mf.dispose(); throw err }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {mf,page} = await startLab()
  console.log('Private local trial', page)
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await mf.dispose() })
}
