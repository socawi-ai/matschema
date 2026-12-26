// Light/dark toggle for the admin and login pages (#themeToggle). The initial
// theme is set by the inline script in views/partials/admin-head.ejs.
(function () {
  const root = document.documentElement;
  const key = 'matschema-theme';
  const toggle = document.getElementById('themeToggle');
  // Beside an icon, only the label changes.
  const label = toggle && (toggle.querySelector('[data-theme-label]') || toggle);

  const getTheme = () => root.getAttribute('data-theme') || 'light';
  const saved = () => {
    try {
      return localStorage.getItem(key);
    } catch (_err) {
      return null;
    }
  };

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (!toggle) return;
    // The button offers the other theme.
    label.textContent = theme === 'dark' ? 'Ljust läge' : 'Mörkt läge';
  }

  applyTheme(getTheme());

  if (toggle) {
    toggle.addEventListener('click', () => {
      const next = getTheme() === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(key, next);
      } catch (_err) {}
      applyTheme(next);
    });
  }

  // Follow the system setting until the user picks a theme.
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
      if (!saved()) applyTheme(event.matches ? 'dark' : 'light');
    });
  }
})();
