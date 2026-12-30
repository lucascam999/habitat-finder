// Share a night with mates (option A, picture card; Lucas 20 Dec 2026, mockups
// in project files mockups/field-features/share-options.png). Builds a card
// image and a short text, then opens the phone's own share sheet. Nothing is
// sent by the app: Lucas picks who and presses send himself.
//
// Places stay at the level the app already shows (the spot's area and its
// public parking). No precise records of any species go on the card.

import { directionsUrl } from './google-maps.js';
import { hundred } from './scoring/scale.js';

export const WINDOW = '8 to 11pm'; // the scored walk window (project rules)

/** Forecast line for the hours out, from the scorer's weather summary. */
export function forecastText(w) {
  if (!w) return 'No forecast yet';
  const bits = [];
  if (w.tempWindow != null) bits.push(`${Math.round(w.tempWindow)}\u00b0C`);
  bits.push(w.rainDuring != null && w.rainDuring >= 0.5 ? `rain ${w.rainDuring} mm/h` : w.rain72 != null && w.rain72 >= 5 ? `dry now, ${Math.round(w.rain72)} mm in 3 days` : 'dry');
  if (w.gustMax != null) bits.push(`gusts ${Math.round(w.gustMax)} km/h`);
  return bits.join(', ');
}

export function dateText(iso) {
  const d = new Date(`${iso}T12:00:00`);
  const part = (o) => d.toLocaleDateString('en-AU', o);
  return `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })}`;
}

/**
 * Everything on the card. Pure.
 * @param {{ spot, date: string, site?: {ten:number, part?: string}, hours?: string, species?: {name, pct}[], weather?: object, targets?: Set<string> }} o
 */
export function nightCard(o) {
  const top = (o.species || []).filter((s) => s.pct >= 3).slice(0, 4);
  const p = o.spot.parking;
  return {
    title: o.spot.name,
    hours: o.hours || WINDOW,
    part: o.site?.part === 'day' ? 'by day' : 'tonight',
    when: `${dateText(o.date)}, ${o.hours || WINDOW}`,
    score: o.site ? String(hundred(o.site.ten)) : null,
    targets: top.map((s) => `${s.name} ${s.pct}%`),
    parking: p?.name || '',
    forecast: forecastText(o.weather),
    directions: p?.lat != null ? directionsUrl(p) : ''
  };
}

/** The message text that goes with the picture (or alone). */
export function shareText(c) {
  return [
    `Herping ${c.when}`,
    c.title,
    c.parking ? `Park: ${c.parking}` : '',
    c.targets.length ? `Chances ${c.part}: ${c.targets.join(', ')}` : '',
    `Forecast ${c.hours}: ${c.forecast}`,
    c.directions ? `Directions: ${c.directions}` : '',
    'Chances are potential, never a guarantee.'
  ].filter(Boolean).join('\n');
}

// Drawing: the app's own theme colours on a phone-friendly 1080 x 1350 card.
function cardColours() {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  return { bg: v('--bg'), panel2: v('--panel-2'), text: v('--text'), muted: v('--muted'), accent: v('--accent'), gold: v('--accent-2') };
}

export function wrap(ctx, text, maxW) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

/** Draw the card. Resolves to a PNG Blob. */
export async function cardImage(c) {
  const C = cardColours();
  // A slow font never holds up the share sheet: the system font will do.
  try { await Promise.race([document.fonts?.load('600 40px "Space Grotesk"'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* system font */ }
  const W = 1080;
  const H = 1350;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const x = cv.getContext('2d');
  const font = (size, weight = 400) => `${weight} ${size}px "Space Grotesk", system-ui, sans-serif`;
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, C.panel2);
  g.addColorStop(1, C.bg);
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  let y = 110;
  const L = 80;
  const maxW = W - 2 * L;
  x.fillStyle = C.muted;
  x.font = font(30, 500);
  x.fillText(`HERP FINDER \u00b7 ${c.when.toUpperCase()}`, L, y);
  y += 90;
  x.fillStyle = C.text;
  x.font = font(68, 700);
  for (const l of wrap(x, c.title, maxW).slice(0, 3)) { x.fillText(l, L, y); y += 80; }
  if (c.score) {
    y += 20;
    x.fillStyle = C.accent;
    x.font = font(110, 700);
    x.fillText(c.score, L, y + 70);
    const sw = x.measureText(c.score).width;
    x.fillStyle = C.muted;
    x.font = font(38, 500);
    x.fillText(`/100 ${c.part}`, L + sw + 16, y + 70);
    y += 130;
  }
  const section = (label, lines, colour = C.text) => {
    y += 40;
    x.fillStyle = C.muted;
    x.font = font(28, 600);
    x.fillText(label.toUpperCase(), L, y);
    y += 52;
    x.fillStyle = colour;
    x.font = font(40, 500);
    for (const line of lines) for (const l of wrap(x, line, maxW)) { if (y < H - 110) x.fillText(l, L, y); y += 52; }
  };
  if (c.targets.length) section(`Chances ${c.part}`, c.targets, C.gold);
  if (c.parking) section('Park', [c.parking]);
  section(`Forecast ${c.hours}`, [c.forecast]);
  x.fillStyle = C.muted;
  x.font = font(26, 400);
  x.fillText('Potential, never a guarantee.', L, H - 70);
  return pngOf(cv);
}

/** A canvas as a PNG. */
export function pngOf(cv) {
  // Not toBlob: Chrome encodes that when the page is idle, which on a busy map
  // can take over 5 seconds, longer than a tap is allowed to open the share sheet.
  const bytes = atob(cv.toDataURL('image/png').split(',')[1]);
  return new Blob([Uint8Array.from(bytes, (ch) => ch.charCodeAt(0))], { type: 'image/png' });
}

/** Whether this phone or browser has a share sheet that takes a picture. */
export function canSharePicture() {
  try { return Boolean(navigator.share && navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] })); } catch { return false; }
}

/** Open the share sheet with a picture alone. @returns {Promise<'shared'|'cancelled'|'failed'>} */
export async function sharePicture(file, title) {
  try { await navigator.share({ files: [file], title }); return 'shared'; } catch (err) { return err?.name === 'AbortError' ? 'cancelled' : 'failed'; }
}

/**
 * Open the share sheet with the picture and text. Falls back to text only,
 * then to a preview the caller shows (copy text, save picture).
 * @returns {Promise<'shared'|'cancelled'|{ fallback: true, text: string, blob: Blob }>}
 */
export async function shareNight(c) {
  const text = shareText(c);
  const blob = await cardImage(c);
  const file = blob ? new File([blob], 'herping-today.png', { type: 'image/png' }) : null;
  try {
    if (file && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text, title: c.title });
      return 'shared';
    }
    if (navigator.share) {
      await navigator.share({ text, title: c.title });
      return 'shared';
    }
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelled';
  }
  return { fallback: true, text, blob };
}
