(() => {
  const searchId = 'directory-search';
  // Optional anonymous counts. Keep the search text, referring path and cookies off
  // the signal. The only local value is the calendar month, never a unique ID.
  if (navigator.doNotTrack !== '1' && !navigator.globalPrivacyControl) {
    const signal = path => fetch('/impact/' + path, {
      method: 'POST', credentials: 'omit', referrerPolicy: 'origin', keepalive: true, mode: 'same-origin',
    }).catch(() => {});
    if (document.body.hasAttribute('data-count-searches')) {
      document.addEventListener('submit', event => {
        if (event.isTrusted && event.submitter?.matches('.search-go') &&
            event.target.querySelector('#directory-search')?.value.trim()) signal('search');
      }, true);
    }
    if (document.body.hasAttribute('data-count-visitors')) {
      const visit = event => {
        if (!event.isTrusted || document.hidden) return;
        removeEventListener('pointerdown', visit);
        removeEventListener('keydown', visit);
        try {
          const month = new Date().toISOString().slice(0, 7);
          const key = 'valley-desk:visit-month';
          if (localStorage.getItem(key) === month) return;
          localStorage.setItem(key, month);
          signal('visit');
        } catch { /* Without storage the visit cannot be deduplicated. */ }
      };
      addEventListener('pointerdown', visit);
      addEventListener('keydown', visit);
    }
  }
  const filterId = 'directory-filters';
  const jumpId = 'directory-jump';
  const regionId = 'directory-results';
  const panelId = 'directory-filter-panel';
  const viewKey = 'valley-desk:directory-view:v1';
  const narrow = matchMedia('(max-width: 53rem)');
  const region = () => document.getElementById(regionId);
  const status = document.querySelector('.directory-pending');
  const searchMessage = 'Searching the directory…';
  const updateMessage = 'Updating results…';
  const pageMessage = 'Loading more results…';
  let loadingTimer;

  function clearLoading() {
    clearTimeout(loadingTimer);
    if (status) status.textContent = '';
  }

  function showLoading(message) {
    clearLoading();
    if (status) loadingTimer = setTimeout(() => { status.textContent = message; }, 180);
  }

  // Listen after the enhanced results handlers, which prevent native navigation.
  addEventListener('submit', event => {
    if (event.defaultPrevented || !event.target.matches?.('.home-search, #research-form')) return;
    showLoading(event.target.matches('.home-search') || event.submitter?.matches('.search-go')
      ? searchMessage : updateMessage);
  });
  addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('.pagination a[href], .record-title a[href]');
    if (!link || link.origin !== location.origin || link.target || link.hasAttribute('download')) return;
    showLoading(link.closest('.pagination') ? pageMessage : 'Opening listing…');
  });
  addEventListener('pageshow', clearLoading);

  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        !(event.target instanceof Element) || event.target.closest('input, select, textarea, [contenteditable]')) return;
    const search = document.getElementById(searchId);
    if (!search) return;
    event.preventDefault();
    search.focus();
  });

  document.documentElement.classList.add('directory-js');
  document.addEventListener('change', event => {
    const field = event.target;
    if (field instanceof HTMLSelectElement && field.form?.id === 'research-form') field.form.requestSubmit();
  });
  // Keep kind-specific filters out of unrelated searches, even when the user
  // changes Kind while a disclosure is folded.
  document.getElementById('research-form')?.addEventListener('formdata', event => {
    const data = event.formData;
    if (data.get('kind') !== 'project' && document.querySelector('.software-filters')) {
      for (const key of ['language', 'license', 'owner', 'paper']) data.delete(key);
      // Clear a standalone “Pushed since” field, but keep both ends of a chart's date range.
      if (!data.get('date_to')) data.delete('date_from');
    }
    if (data.get('kind') !== 'study') {
      data.delete('status');
      data.delete('site');
    }
    for (const [key, value] of [...data]) if (!value) data.delete(key);
  });

  // The research filter row stays open on wide screens and folds behind "Filters" on phones.
  const filterRow = document.getElementById('research-filters');
  if (filterRow) {
    const phone = matchMedia('(max-width: 33rem)');
    // A reader may already have opened the native disclosure before this script arrives.
    if (!phone.matches) filterRow.open = true;
    phone.addEventListener('change', () => {
      if (!phone.matches || !filterRow.contains(document.activeElement)) filterRow.open = !phone.matches;
    });
  }

  if (!region()) return;
  document.documentElement.classList.add('directory-enhanced');

  function setupPanel(hash) {
    const panel = document.getElementById(panelId);
    const facet = hash && [...panel.querySelectorAll('.facet')].find(item => '#' + item.id === hash);
    panel.open = !narrow.matches || !!facet;
    if (facet) {
      facet.open = true;
      facet.scrollIntoView({ block: 'nearest' });
    }
  }

  function readView() {
    try { return localStorage.getItem(viewKey); }
    catch { return null; }
  }

  function saveView(view) {
    if (!view) return;
    try { localStorage.setItem(viewKey, view); }
    catch { /* Explicit layout state is still encoded in the URL. */ }
  }

  function setMeta(selector, value) {
    document.querySelector(selector)?.setAttribute('content', value);
  }

  function updateMetadata(next) {
    const { directoryTitle, directoryDescription, directoryCanonical } = next.dataset;
    const title = directoryTitle + ' · The Valley Desk';
    document.title = title;
    setMeta('meta[name="description"]', directoryDescription);
    setMeta('meta[property="og:title"]', title);
    setMeta('meta[property="og:description"]', directoryDescription);
    const canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) return;
    canonical.href = new URL(directoryCanonical, canonical.href).href;
    setMeta('meta[property="og:url"]', canonical.href);
    const schema = document.getElementById('directory-schema');
    if (schema) {
      const data = JSON.parse(schema.textContent);
      schema.textContent = JSON.stringify({ ...data, url: canonical.href, name: directoryTitle, description: directoryDescription });
    }
  }

  function formUrl(form) {
    const url = new URL(form.action);
    for (const [key, raw] of new FormData(form)) {
      const value = String(raw).trim();
      if (value && !(key === 'sort' && value === 'updated') && !(key === 'page' && value === '1')) url.searchParams.append(key, value);
    }
    return url;
  }

  let pending;
  let timer;
  let displayedUrl = location.href;

  function cancelPending() {
    clearTimeout(timer);
    pending?.abort();
    pending = undefined;
    clearLoading();
  }

  function replaceResults(next, mode, focus, layoutTop) {
    const previous = region();
    const active = previous.contains(document.activeElement) ? document.activeElement : null;
    const focusedFacet = active?.closest('.facet');
    const open = new Map([...previous.querySelectorAll('details[id]')].map(item => [item.id, item.open]));
    const scrolling = new Map([...previous.querySelectorAll('.facet ul, .filter-body')].map(item =>
      [item.closest('details').id, item.scrollTop]));
    const searchActive = active?.id === searchId && active instanceof HTMLInputElement;
    const inputState = searchActive ? [active.value, active.selectionStart, active.selectionEnd, active.selectionDirection] : null;

    previous.replaceWith(next);
    for (const details of next.querySelectorAll('details[id]')) {
      if (open.has(details.id)) details.open = open.get(details.id);
    }
    for (const item of next.querySelectorAll('.facet ul, .filter-body')) {
      item.scrollTop = scrolling.get(item.closest('details').id) ?? 0;
    }
    updateMetadata(next);

    const heading = document.getElementById('results-heading');
    const status = document.getElementById('directory-live');
    if (status) status.textContent = next.querySelector('.results-count').textContent;
    if (focus === 'page') {
      heading.focus();
      return;
    }
    if (focus === 'results') {
      heading.focus({ preventScroll: true });
      return;
    }
    let target = focus === 'view' ? next.querySelector('[data-view-link][aria-current]') : active?.id && document.getElementById(active.id);
    if (!target && focusedFacet) {
      const current = document.getElementById(focusedFacet.id);
      target = [...(current?.querySelectorAll('input') ?? [])].find(input => input.value === active.value) ?? current?.querySelector('summary');
    }
    if (!target && active instanceof HTMLInputElement) {
      target = [...next.querySelectorAll('input')].find(input => input.name === active.name && input.value === active.value);
    }
    if (target) {
      target.focus({ preventScroll: true });
      // The result rows change height between Cards and Compact. Keep the
      // switch itself in place after a swap, including asynchronous history restores.
      if (focus === 'view' && Number.isFinite(layoutTop)) {
        const drift = target.getBoundingClientRect().top - layoutTop;
        if (Math.abs(drift) > 1) window.scrollBy({ top: drift, behavior: 'instant' });
      }
      const list = target.closest('.facet ul');
      if (list) {
        const item = target.closest('li').getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top;
        if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
      }
      if (inputState && mode !== 'pop') {
        target.value = inputState[0];
        target.setSelectionRange(...inputState.slice(1));
      }
    }
  }

  function showRetry(url, mode) {
    // A full navigation here would submit the same search again during the refresh.
    const box = region();
    const results = box.querySelector('.results-content');
    const sort = results.querySelector('.sort-control');
    const form = box.querySelector('form');
    const matched = mode !== 'pop' && formUrl(form).href === url.href;
    const typing = matched && document.activeElement?.id === searchId;
    displayedUrl = '';
    results.innerHTML = '<div class="message-page"><h2 id="results-heading" tabindex="-1">The directory is busy</h2>' +
      '<p>Please wait about a minute, then try your search again.</p>' +
      '<a class="button primary" data-directory-retry>Try this search again</a></div>';
    const retry = results.querySelector('a');
    retry.href = url.href;
    if (!matched) {
      // History and filter links may target a different query than the controls.
      form.hidden = true;
      box.querySelector('.filters-aside').hidden = true;
    } else if (sort) results.append(sort);
    for (const count of box.querySelectorAll('.option-count, .selected-count, .filter-sheet-toolbar span')) count.hidden = true;
    document.getElementById('directory-live').textContent = 'The directory is busy. Try again in about a minute.';
    if (!typing) results.querySelector('h2').focus();
  }

  async function refresh(url, { mode = 'push', focus, layoutTop, message = updateMessage } = {}) {
    cancelPending();
    if (url.href === displayedUrl && mode !== 'pop') return;
    const controller = new AbortController();
    pending = controller;
    region()?.setAttribute('aria-busy', 'true');
    showLoading(message);
    let navigating = false;
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'X-Valley-Desk-Fragment': 'results' },
      });
      if (controller.signal.aborted) return;
      if (response.status === 503 && response.headers.has('Retry-After')) {
        showRetry(url, mode);
        return;
      }
      if (!response.ok) throw new Error('Directory results unavailable');
      const fragment = document.createElement('template');
      fragment.innerHTML = await response.text();
      if (controller.signal.aborted) return;
      const next = fragment.content.querySelector('#' + regionId);
      if (!next) throw new Error('Directory results fragment unavailable');
      if (mode === 'push' && url.href !== location.href) {
        let state = null;
        if (focus === 'view') {
          layoutTop = region()?.querySelector('[data-view-link][aria-current]')?.getBoundingClientRect().top;
          state = { directoryLayout: { top: layoutTop, peer: location.href } };
          history.replaceState({ ...history.state, directoryLayout: { top: layoutTop, peer: url.href } }, '');
        }
        history.pushState(state, '', url);
      }
      if (mode === 'replace') history.replaceState(null, '', url);
      displayedUrl = url.href;
      saveView(url.searchParams.get('view'));
      replaceResults(next, mode, focus, layoutTop);
    } catch {
      if (!controller.signal.aborted) {
        navigating = true;
        if (mode === 'replace') location.replace(url);
        else if (mode === 'pop') location.reload();
        else location.assign(url);
      }
    } finally {
      if (pending === controller) {
        pending = undefined;
        region()?.removeAttribute('aria-busy');
        if (!navigating) clearLoading();
      }
    }
  }

  setupPanel(location.hash);
  narrow.addEventListener('change', () => setupPanel(location.hash));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !narrow.matches) return;
    const panel = document.getElementById(panelId);
    if (panel?.open && panel.contains(document.activeElement)) closeFilters(panel);
  });
  function closeFilters(panel) {
    panel.open = false;
    panel.querySelector('summary').focus();
  }
  document.addEventListener('pointerdown', event => {
    if (!narrow.matches) return;
    const panel = document.getElementById(panelId);
    if (panel?.open && !panel.contains(event.target)) panel.open = false;
  });
  document.addEventListener('focusin', event => {
    if (!narrow.matches) return;
    const panel = document.getElementById(panelId);
    if (panel?.open && !panel.contains(event.target)) panel.open = false;
  });

  function queueSearch(event) {
    if (event.target.id !== searchId || event.isComposing) return;
    cancelPending();
    region()?.removeAttribute('aria-busy');
    const retry = region()?.querySelector('[data-directory-retry]');
    if (retry) {
      // Keep edits without sending another request until the reader asks.
      retry.href = formUrl(event.target.form).href;
      retry.textContent = 'Search with these changes';
      return;
    }
    const input = event.target;
    timer = setTimeout(() => refresh(formUrl(input.form), { message: searchMessage }), 220);
  }
  document.addEventListener('input', queueSearch);
  document.addEventListener('compositionend', queueSearch);
  document.addEventListener('change', event => {
    const target = event.target;
    if (target.form?.id === filterId && target.id !== searchId) refresh(formUrl(target.form));
  });
  document.addEventListener('submit', event => {
    if (event.target.id !== filterId && event.target.id !== jumpId) return;
    event.preventDefault();
    const paging = event.target.id === jumpId;
    refresh(formUrl(event.target), {
      focus: paging ? 'page' : 'results',
      message: paging ? pageMessage : event.submitter?.matches('.search-go') ? searchMessage : updateMessage,
    });
  });
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (event.target.closest('[data-close-filters]')) {
      closeFilters(document.getElementById(panelId));
      return;
    }
    const link = event.target.closest('a[data-directory-link]');
    if (!link || !region()?.contains(link)) return;
    event.preventDefault();
    refresh(new URL(link.href), {
      focus: link.hasAttribute('data-page-link') ? 'page' : link.hasAttribute('data-view-link') ? 'view' : 'results',
      message: link.hasAttribute('data-page-link') ? pageMessage : updateMessage,
    });
  });
  addEventListener('popstate', event => {
    const layout = event.state?.directoryLayout;
    const restore = layout?.peer === displayedUrl ? { focus: 'view', layoutTop: layout.top } : {};
    refresh(new URL(location.href), { mode: 'pop', ...restore });
  });

  const url = new URL(location.href);
  if (url.searchParams.has('view')) saveView(url.searchParams.get('view'));
  else if (readView() === 'compact') {
    url.searchParams.set('view', 'compact');
    refresh(url, { mode: 'replace' });
  }
})();
