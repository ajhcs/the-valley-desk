(() => {
  for (const panel of document.querySelectorAll('.matrix-panel')) {
    const note = panel.querySelector('.pair-note');
    if (!note) continue;
    function showPair(event) {
      const target = event.target.closest?.('[data-shared]');
      if (target) note.textContent = target.getAttribute('aria-label');
    }
    panel.addEventListener('pointerover', showPair);
    panel.addEventListener('pointerdown', showPair);
    panel.addEventListener('focusin', showPair);
  }
})();
