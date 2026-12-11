// Progressive enhancements for public records and the explorer. No query or
// clipboard history is stored. The server supplies working fallback links.
(() => {
  const from = document.referrer ? new URL(document.referrer) : null;
  const sameSite = from && from.origin === location.origin && !from.username && !from.password;
  const resultsPath = /^\/discover\/(?:works|search|data|datasets|new|connections|(?:county|topic|institution)\/[^/]+)\/?$/;
  const returnHash = '#desk-return';

  if (sameSite && location.hash === returnHash) {
    // Return to the exact record, even when a user opened it in another tab.
    // Missing or withdrawn entries simply leave the list at its normal start.
    const candidates = [...document.querySelectorAll('main a[href]:not([data-results-back])')]
      .filter(link => link instanceof HTMLAnchorElement && link.href === from.href);
    // Prefer a visible result, then try earlier releases and grouped records.
    // Reopen only the path to the matching record in the current layout.
    const visible = link => !link.closest('details:not([open])') &&
      !link.closest('.other-institutions[hidden]') && link.getClientRects().length > 0;
    const match = candidates.find(visible) || candidates.find(link => {
      const closed = [];
      for (let parent = link.parentElement; parent; parent = parent.parentElement) {
        if (parent.matches('details:not([open])')) closed.unshift(parent);
      }
      for (const group of closed) group.open = true;
      const toggle = link.closest('.other-institutions[hidden]')?.previousElementSibling;
      const expand = toggle?.matches('button.more-institutions');
      if (expand) toggle.click();
      if (visible(link)) return true;
      if (expand) toggle.click();
      for (const group of closed) group.open = false;
      return false;
    });
    if (match) {
      match.focus({ preventScroll: true });
      match.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    history.replaceState(history.state, '', location.pathname + location.search);
  } else if (sameSite && resultsPath.test(from.pathname) && !from.searchParams.has('id') &&
             !from.searchParams.has('measure') && from.href !== location.origin + location.pathname + location.search) {
    for (const back of document.querySelectorAll('a[data-results-back]')) {
      back.href = from.pathname + from.search + returnHash;
    }
  }

  const copySelector = 'button[data-copy-url],button[data-copy-text]';
  const feedback = document.createElement('div');
  feedback.setAttribute('role', 'status');
  feedback.className = 'desk-copy-status';
  document.body.append(feedback);
  let timeout;

  function manualCopy(text, label) {
    const dialog = document.createElement('dialog');
    dialog.className = 'desk-copy-dialog';
    dialog.setAttribute('aria-label', label);
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.value = text;
    field.setAttribute('aria-label', label);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.append('Copy the selected text using your device’s copy command.', field, close);
    document.body.append(dialog);
    dialog.showModal();
    field.focus();
    field.select();
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest?.(copySelector);
    if (!button || event.defaultPrevented) return;
    event.preventDefault();
    const text = button.dataset.copyText ?? location.href;
    if (!text) return;
    clearTimeout(timeout);
    feedback.textContent = '';
    try {
      await navigator.clipboard.writeText(text);
      feedback.textContent = 'Copied to clipboard';
      timeout = setTimeout(() => { feedback.textContent = ''; }, 2500);
    } catch {
      manualCopy(text, button.textContent.trim());
    }
  });
  document.documentElement.classList.add('desk-actions');
})();
