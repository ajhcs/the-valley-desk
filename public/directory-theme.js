(function () {
  const menus = document.querySelectorAll('.desk-compact details');
  const dismiss = (event) => {
    for (const menu of menus) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    }
  };
  document.addEventListener('click', dismiss);
  document.addEventListener('focusin', dismiss);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const menu of menus) {
      if (!menu.open) continue;
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });

  const store = window.__VALLEY_DESK_THEME__;
  if (!store) return;
  const choices = document.querySelectorAll('.desk-theme [data-theme-choice]');
  const sync = () => {
    const preference = store.getSnapshot().preference;
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.themeChoice === preference));
  };
  sync();
  store.subscribe(sync);
  for (const choice of choices) {
    choice.addEventListener('click', () => store.setPreference(choice.dataset.themeChoice));
  }
})();
