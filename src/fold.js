// A small "Filter" button that folds sorting and extra filters away, so a list
// screen opens with the list and not its controls. The label counts what is
// switched on, so a filter is never on without showing.

const open = new Set(); // which are open, kept through redraws

/** @param {string} key  @param {string} label  @param {number} on  how many are switched on  @param {...Node} nodes */
export function toolFold(key, label, on, ...nodes) {
  const d = document.createElement('details');
  d.className = 'tool-fold';
  d.dataset.fold = key;
  d.open = open.has(key);
  const s = document.createElement('summary');
  const say = (n) => { s.textContent = n ? `${label} (${n} on)` : label; d.classList.toggle('on', n > 0); };
  say(on);
  const box = document.createElement('div');
  box.className = 'tool-fold-body';
  box.append(...nodes.filter(Boolean));
  d.append(s, box);
  // On the tap itself, not the later toggle event: a redraw between the two shut it again.
  s.addEventListener('click', () => { if (d.open) open.delete(key); else open.add(key); });
  d.say = say;
  return d;
}
