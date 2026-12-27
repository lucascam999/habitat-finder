// Has a newer version of the app gone live since this page was opened? A phone
// keeps an open app in memory, so a new feature stayed invisible until it was
// closed or 3 hours passed (Lucas, 27 Dec 2026: "no heatmap").

/** The version in a page's address for main.js, which scripts/stamp.sh puts there, or null. */
export const versionIn = (text) => /src\/main\.js\?v=([\w.-]+)/.exec(text || '')?.[1] ?? null;

const TRIED = 'hf-version-tried';

/**
 * The live version when it differs from this one, else null. Asked with a new
 * address each time, so neither a cache nor the saved offline copy can answer.
 * A version is only offered once, so a phone can never get stuck reloading.
 */
export async function newerVersion(own, { get = fetch, store = globalThis.sessionStorage, now = Date.now() } = {}) {
  if (!own) return null;
  try {
    const res = await get(`index.html?now=${now}`, { cache: 'no-store' });
    const live = res.ok ? versionIn(await res.text()) : null;
    if (!live || live === own || store?.getItem(TRIED) === live) return null;
    return live;
  } catch { return null; }
}
export function markTried(version, store = globalThis.sessionStorage) {
  try { store.setItem(TRIED, version); } catch { /* private mode */ }
}
