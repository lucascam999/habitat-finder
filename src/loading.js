// Loading line (Lucas picked A, 21 Dec 2026): a thin green line under the
// header while something he is waiting for is on its way: the app opening, or
// what a tap asked for. It creeps forward at its own pace, slower and slower,
// and never goes back. It used to count every request the page made, so work in
// the background kept it going up and down (28 Dec 2026).

const SHOW_AFTER_MS = 250; // quick loads never flash the line
const TAP_MS = 700; // a request this soon after a tap is what the tap asked for
const QUIET_MS = 300; // one request often leads to the next: done once none has followed for this long
const PACE_MS = 5000; // how fast it creeps: 60% of the way in this long
const MOST_MS = 30000; // nobody is still watching the line after this
const BEHIND = /(^|\/)(packs|data\/(habitat|map|trails))\//; // the map's own pieces come and go as it moves

/** How far along the line is after so long, in percent. Never back, never quite there. */
export const crept = (ms) => 6 + 89 * (1 - Math.exp(-ms / PACE_MS));

/**
 * Wrap fetch so what a person waits for shows the line.
 * @param {HTMLElement} line  element holding an <i> that fills
 * @param {object} win
 * @param {() => boolean} opened  has the app opened?
 */
export function trackLoading(line, win = globalThis, opened = () => win.document?.body.dataset.ready === 'true') {
  const fill = line.querySelector('i');
  const clock = () => win.performance.now();
  let run = null; // what the line is showing: { from, waiting, quiet }
  let tapped = -Infinity;
  let opening = true; // the app opens once: the line shows it once

  function creep() {
    if (!run) return;
    const ms = clock() - run.from;
    if (ms > MOST_MS) { end(run); return; }
    if (ms > SHOW_AFTER_MS) {
      line.classList.add('on');
      fill.style.width = `${crept(ms).toFixed(1)}%`;
    }
    run.next = win.setTimeout(creep, 120);
  }
  function begin() {
    win.clearTimeout(line.hfGone);
    run = { from: clock(), waiting: 0 };
    line.classList.remove('on');
    line.dataset.busy = 'true';
    fill.style.transition = 'none'; // back to the start while nobody sees it
    fill.style.width = '6%';
    void fill.offsetWidth;
    fill.style.transition = '';
    creep();
  }
  function quiet(which) {
    if (run === which && opening && !opened()) which.quiet = win.setTimeout(quiet, QUIET_MS, which); // working out scores between requests
    else end(which);
  }
  function end(which) {
    if (run !== which) return;
    opening = false;
    win.clearTimeout(run.next);
    win.clearTimeout(run.quiet);
    run = null;
    line.dataset.busy = 'false';
    if (!line.classList.contains('on')) return;
    fill.style.width = '100%';
    line.hfGone = win.setTimeout(() => line.classList.remove('on'), 350);
  }

  // A drag of the map ends without a click, so moving it never starts the line.
  win.addEventListener('click', () => { tapped = clock(); }, true);

  const original = win.fetch.bind(win);
  win.fetch = (...args) => {
    const p = original(...args);
    const url = String(args[0]?.url ?? args[0]);
    if (opened() && !run) opening = false;
    if (BEHIND.test(url) || ((!opening || opened()) && clock() - tapped > TAP_MS)) return p;
    if (!run) begin();
    const mine = run;
    mine.waiting++;
    win.clearTimeout(mine.quiet);
    return p.finally(() => { if (!--mine.waiting) mine.quiet = win.setTimeout(quiet, QUIET_MS, mine); });
  };
  return { busy: () => Boolean(run) };
}
