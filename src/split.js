// The bar between the map and the info on a spot page: drag it to see more map
// or more info (Lucas, 27 Dec). The place it is left in is kept on this phone.
const KEY = 'hf.spotSplit.v1';
export const SPLIT_DEFAULT = 0.5;
const MAP_MIN = 0.22; // of the screen: a short walk still fits above the sheet
const INFO_MIN = 130; // px above the tab bar: the spot's name always shows
const STEP = 0.05; // arrow keys

/** Where the top of the info may sit, as a share of the screen height. */
export function clampSplit(share, height, dock) {
  const max = Math.max(MAP_MIN, 1 - (dock + INFO_MIN) / height);
  return Math.min(max, Math.max(MAP_MIN, Number.isFinite(share) ? share : SPLIT_DEFAULT));
}

function kept() {
  try { return Number(localStorage.getItem(KEY)) || SPLIT_DEFAULT; } catch { return SPLIT_DEFAULT; }
}

/** onSettle(share) runs once at the start and each time the bar is let go. */
export function mountSplit(sheet, dock, onSettle) {
  let wanted = kept();
  let share = SPLIT_DEFAULT;
  const bar = document.createElement('div');
  bar.className = 'split-bar';
  bar.tabIndex = 0;
  for (const [k, v] of Object.entries({ role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Map size', 'aria-valuemin': '0', 'aria-valuemax': '100' })) bar.setAttribute(k, v);
  sheet.prepend(bar);

  function place(next) {
    share = clampSplit(next, innerHeight, dock.offsetHeight);
    sheet.style.setProperty('--split', `${(share * 100).toFixed(2)}%`);
    bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  }
  function settle() {
    wanted = share;
    try { localStorage.setItem(KEY, String(share)); } catch { /* private mode */ }
    onSettle(share);
  }

  let from = null;
  bar.addEventListener('pointerdown', (e) => {
    if (e.button || from) return;
    from = { id: e.pointerId, y: e.clientY, share, moved: false };
    bar.setPointerCapture(e.pointerId);
    sheet.classList.add('resizing');
  });
  bar.addEventListener('pointermove', (e) => {
    if (from?.id !== e.pointerId) return;
    if (e.clientY !== from.y) from.moved = true;
    place(from.share + (e.clientY - from.y) / innerHeight);
  });
  const end = (e) => {
    if (from?.id !== e.pointerId) return;
    const { moved } = from;
    from = null;
    sheet.classList.remove('resizing');
    if (moved) settle();
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) bar.addEventListener(type, end);
  bar.addEventListener('keydown', (e) => {
    const by = { ArrowUp: -STEP, ArrowDown: STEP }[e.key];
    if (!by) return;
    e.preventDefault();
    place(share + by);
    settle();
  });
  // Turning the phone changes what fits, not what was asked for.
  addEventListener('resize', () => { place(wanted); onSettle(share); });
  place(wanted);
  onSettle(share);
}
