// Times of day in words, from minutes after midnight.

/** 20:30 as "8:30pm", 24:00 as "midnight". */
export function clockText(min) {
  const m = ((min % 1440) + 1440) % 1440;
  if (m === 0) return 'midnight';
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** "8:30 to 10pm", "11pm to 12:30am". */
export function spanText({ from, to }) {
  const [a, b] = [clockText(from), clockText(to)];
  return a.slice(-2) === b.slice(-2) && /[ap]m$/.test(a) ? `${a.slice(0, -2)} to ${b}` : `${a} to ${b}`;
}
