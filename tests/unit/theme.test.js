// Light and dark themes: same colour names in both, nothing hard-coded outside
// src/themes.css, and text (go colours above all) readable on every surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';
import { resolveTheme } from '../../src/theme.js';

const css = readFileSync(join(ROOT, 'src/themes.css'), 'utf8');
function block(theme) {
  const body = css.split(`:root[data-theme="${theme}"] {`)[1].split('}')[0];
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}
const THEMES = { light: block('light'), dark: block('dark') };

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('light and dark define the same colours', () => {
  assert.deepEqual(Object.keys(THEMES.light), Object.keys(THEMES.dark));
});

test('every colour a stylesheet or module uses is defined', () => {
  const missing = new Set();
  const local = new Set(['radius', 'fill', 'topbar-h', 'dock-h', 'go', 'go-bar', 'h']);
  for (const f of readdirSync(join(ROOT, 'src')).filter((n) => /\.(css|js)$/.test(n))) {
    const text = readFileSync(join(ROOT, 'src', f), 'utf8');
    for (const m of text.matchAll(/var\(--([\w-]+)[),]/g)) if (!local.has(m[1]) && !(m[1] in THEMES.light) && !text.includes(`--${m[1]}:`)) missing.add(`${f}: --${m[1]}`);
  }
  assert.deepEqual([...missing], []);
});

test('no stylesheet hard-codes a colour outside themes.css', () => {
  const hits = [];
  for (const f of readdirSync(join(ROOT, 'src')).filter((n) => n.endsWith('.css') && n !== 'themes.css')) {
    readFileSync(join(ROOT, 'src', f), 'utf8').split('\n').forEach((line, i) => {
      if (/mask-image/.test(line)) return; // a mask only uses opacity
      if (/#[0-9a-f]{3,8}\b(?=[^{]*[;}])|rgba?\(/i.test(line)) hits.push(`src/${f}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], 'use a variable from src/themes.css so light and dark both work');
});

test('text and go colours are readable in both themes', () => {
  const low = [];
  for (const [name, t] of Object.entries(THEMES)) {
    for (const surface of ['bg', 'panel', 'panel-2']) {
      for (const ink of ['text', 'text-soft', 'muted', 'accent', 'accent-2', 'warn', 'coral', 'alert-text', 'go-0', 'go-1', 'go-2', 'go-3', 'go-4']) {
        const c = contrast(t[surface], t[ink]);
        if (c < 4.5) low.push(`${name}: ${ink} on ${surface} ${c.toFixed(2)}`);
      }
    }
    if (contrast(t.accent, t['on-accent']) < 4.5) low.push(`${name}: on-accent`);
    for (const [a, b] of [['recce', 'on-recce'], ['recce', 'recce-soft'], ['text-soft', 'recce-soft']]) if (contrast(t[a], t[b]) < 4.5) low.push(`${name}: ${a} with ${b}`);
    for (const [tag, ink] of [['nt', 'dark'], ['v', 'dark'], ['e', 'light'], ['ce', 'light']]) if (contrast(t[`st-${tag}`], t[`st-${ink}-ink`]) < 4.5) low.push(`${name}: status ${tag}`);
    for (const other of ['on-seen', 'bg', 'panel']) if (contrast(t.seen, t[other]) < 3) low.push(`${name}: seen tick with ${other}`);
    if (contrast(t['accent-soft'], t['on-accent-soft']) < 4.5) low.push(`${name}: on-accent-soft`);
  }
  assert.deepEqual(low, []);
});

test('the phone setting decides unless the user picked a theme', () => {
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
});
