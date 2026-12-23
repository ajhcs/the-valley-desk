(() => {
  const host = document.getElementById('filing-compare')
  if (!host || !window.DecompressionStream || !window.crypto?.subtle) return
  const base = document.currentScript.src
  let run
  host.hidden = false
  host.innerHTML = `
    <h2>Which hospital filings list these codes?</h2>
    <p>Compare up to 12 codes. A filing may cover several hospitals. A match doesn’t mean the services were billed together.</p>
    <form>
      <label>Codes, separated by commas<input name="codes" required maxlength="500"
        value="HCPCS:J9271, CPT:96413" autocomplete="off" spellcheck="false"></label>
      <label>Match<select name="mode"><option value="all">All codes</option>
        <option value="any">Any code</option></select></label>
      <button>Compare filings</button>
    </form>
    <p role="status"></p>
    <div class="meanings"></div>
    <ol></ol>
    <button type="button" hidden>Show more filings</button>
  `
  const form = host.querySelector('form')
  const status = host.querySelector('[role=status]')
  const list = host.querySelector('ol')
  const meanings = host.querySelector('.meanings')
  const more = host.querySelector('[type=button]')
  let visible = 8
  let sequence = 0
  let active = false
  let expiry

  function clear() {
    clearTimeout(expiry)
    sequence++
    status.textContent = ''
    more.hidden = true
    list.replaceChildren()
    meanings.replaceChildren()
  }

  function filingItem(file) {
    const li = document.createElement('li')
    const name = document.createElement('strong')
    name.textContent = [...new Set(file.locations)].join(' / ') || file.publisher
    const links = document.createElement('div')
    // The price file filter accepts the reported text across all code systems.
    for (const raw of new Set(file.reportedCodes.map(item => item.raw))) {
      const url = new URL('/discover/data', location.origin)
      url.search = new URLSearchParams({ view:'prices', file:file.id, sha256:file.sha256, code:raw })
      url.hash = 'price-results'
      const link = document.createElement('a')
      link.href = url.href
      link.textContent = 'Prices for ' + raw
      link.setAttribute('aria-label', link.textContent + ' in ' + name.textContent)
      links.append(link)
    }
    li.append(name, links)
    return li
  }

  async function compare() {
    clear()
    const current = sequence
    const values = new FormData(form)
    const codes = [...new Set(values.get('codes').trim().toUpperCase().split(/[,\s]+/).filter(Boolean))]
    if (!codes.length || codes.length > 12 || codes.some(c => !/^[A-Z0-9-]+:[^:]+$/.test(c))) {
      status.textContent = 'Enter up to 12 codes with their systems, such as HCPCS:J9271.'
      return
    }
    active = true
    status.textContent = 'Checking the current filings…'
    try {
      const [{ filingReader }, { default: names }] = await Promise.all([
        import(new URL('filing-index.js', base).href),
        import(new URL('filing-names.js', base).href)
      ])
      run ??= filingReader()
      if (current !== sequence) return
      const result = await run(index => ({
        files: index.filings(codes, values.get('mode')),
        total: index.fileCount
      }))
      if (current !== sequence) return
      for (const key of codes) {
        const [system, code] = key.split(':')
        const row = document.createElement('div')
        const link = document.createElement('a')
        link.href = '/discover/data?' + new URLSearchParams({ view:'codes', system, code })
        link.textContent = system + ' ' + code
        row.append(link, ' ', names[key] ?? 'View code details')
        meanings.append(row)
      }
      const sorted = result.files.sort((a,b) => a.locations.join().localeCompare(b.locations.join(), 'en') || a.id.localeCompare(b.id))
      list.replaceChildren(...sorted.slice(0,visible).map(filingItem))
      more.hidden = visible >= sorted.length
      status.textContent = sorted.length + ' of ' + result.total + ' filings match.' +
        (sorted.length ? ' Price links show every row with that code. Check the billing system and location in the file.' : '')
      // Expire a continuously visible comparison without polling from idle tabs.
      expiry = setTimeout(() => {
        active = false
        clear()
        status.textContent = 'Compare again to check the latest filings.'
      }, 5 * 60 * 1000)
    } catch (error) {
      if (current !== sequence) return
      status.textContent = error instanceof RangeError
        ? 'A code is missing from the index. Check its billing system and spelling.'
        : 'We can’t verify the current filings. Results are hidden. Try again or look up one code above.'
    }
  }
  form.addEventListener('input', () => { active = false; clear() })
  form.addEventListener('submit', e => {
    e.preventDefault()
    visible = 8
    compare()
  })
  more.addEventListener('click', () => { visible += 8; compare() })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clear()
    else if (active) compare()
  })
  window.addEventListener('pagehide', clear)
  window.addEventListener('pageshow', e => { if (e.persisted && active) compare() })
})()
