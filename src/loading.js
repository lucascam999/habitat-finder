// Loading line (Lucas picked A, 21 Dec 2026): a thin green line under the
// header fills while the app is fetching data, then fades away. It counts
// every fetch the page makes (data files, weather, records, iNaturalist);
// map tiles load as images and are not counted.

const SHOW_AFTER_MS = 150; // quick loads never flash the line

/**
 * Wrap fetch so each request moves the line.
 * @param {HTMLElement} line  element holding an <i> that fills
 */
export function trackLoading(line, win = globalThis) {
  const fill = line.querySelector('i');
  let total = 0;
  let done = 0;
  let showTimer = null;
  let hideTimer = null;

  const paint = () => { fill.style.width = `${Math.max(8, Math.round((done / Math.max(total, 1)) * 100))}%`; };
  function start() {
    if (total === done) { total = 0; done = 0; }
    total += 1;
    clearTimeout(hideTimer);
    line.dataset.busy = 'true';
    paint();
    if (!line.classList.contains('on') && !showTimer) {
      showTimer = setTimeout(() => { showTimer = null; if (total > done) line.classList.add('on'); }, SHOW_AFTER_MS);
    }
  }
  function finish() {
    done += 1;
    paint();
    if (done < total) return;
    line.dataset.busy = 'false';
    clearTimeout(showTimer);
    showTimer = null;
    hideTimer = setTimeout(() => line.classList.remove('on'), 350);
  }

  const original = win.fetch.bind(win);
  win.fetch = (...args) => {
    start();
    let p;
    try { p = original(...args); } catch (err) { finish(); throw err; }
    return p.finally(finish);
  };
  return { pending: () => total - done };
}
