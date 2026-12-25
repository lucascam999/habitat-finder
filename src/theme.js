// Light and dark theme. The colours are in src/themes.css. "Auto" follows the
// phone's system setting; a choice in Me > Settings is kept on this phone.
// index.html sets the same attribute before the first paint.
const KEY = 'hf.theme.v1';
export const THEME_CHOICES = [['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']];

const systemDark = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)');
let onChange = () => {};

/** The theme to show for a saved choice and the system setting. */
export function resolveTheme(choice, dark) {
  return choice === 'light' || choice === 'dark' ? choice : dark ? 'dark' : 'light';
}

export function themeChoice() {
  try {
    const c = localStorage.getItem(KEY);
    return c === 'light' || c === 'dark' ? c : 'auto';
  } catch {
    return 'auto';
  }
}

function apply() {
  const root = document.documentElement;
  const theme = resolveTheme(themeChoice(), systemDark()?.matches);
  const changed = root.dataset.theme !== theme;
  root.dataset.theme = theme;
  // The browser's own bar takes the page colour.
  const bar = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bar);
  if (changed) onChange(theme);
}

export function setThemeChoice(choice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch { /* private mode: lasts until the app closes */ }
  apply();
}

/** Follow the system setting from now on. `changed(theme)` runs after a switch. */
export function watchTheme(changed) {
  onChange = changed;
  systemDark()?.addEventListener?.('change', apply);
  apply();
}
