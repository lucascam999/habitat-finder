// Snakebite help (src/snakebite.js): words that must be there, and the position it reads out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';
import { DONT, SOURCES, STEPS, betterFix, coordText, goodTo, lastTrackFix } from '../../src/snakebite.js';

test('every step the official advice gives is there, in its order', () => {
  const said = STEPS.map((s) => s.join(' '));
  const order = [/away from the snake/i, /call 000/i, /still/i, /over the bite/i, /whole arm or leg/i, /splint/i, /mark the bite/i, /stay with them/i];
  assert.equal(said.length, order.length);
  order.forEach((re, i) => assert.match(said[i], re));
  for (const word of ['wash', 'cut', 'suck', 'tourniquet']) assert.ok(DONT.includes(word), word);
});

test('each source is official, linked and dated', () => {
  assert.ok(SOURCES.some((s) => s.url.includes('healthdirect.gov.au')) && SOURCES.some((s) => s.url.includes('anzcor.org')));
  for (const s of SOURCES) { assert.match(s.url, /^https:/); assert.match(s.checked, /^\d{4}-\d\d-\d\d$/); }
});

test('the button is in the page itself, so it works before anything has loaded', () => {
  assert.match(readFileSync(join(ROOT, 'index.html'), 'utf8'), /id="snakebite-btn"[^>]*data-snakebite/);
});

test('how good the position is never sounds better than it is', () => {
  assert.equal(goodTo(5.2), '6 m');
  assert.equal(goodTo(0), '1 m');
  assert.equal(goodTo(120), '150 m');
  assert.equal(goodTo(999), '1000 m');
  assert.equal(goodTo(1010), '1.1 km');
  assert.equal(goodTo(NaN), null);
  assert.deepEqual(coordText(-33.7193, 151.15), { lat: '-33.71930', lng: '151.15000' });
});

test('a rough fix does not replace a good one just taken, but does replace an old one', () => {
  const good = { accuracy: 5, at: 100000 };
  const rough = (at) => ({ accuracy: 800, at });
  assert.equal(betterFix(good, rough(110000)), good);
  assert.equal(betterFix(good, rough(140000)).accuracy, 800);
  assert.equal(betterFix(null, good), good);
});

test('the last point of a walk is used only when it has a place and a time', () => {
  assert.equal(lastTrackFix(null), null);
  assert.equal(lastTrackFix({ track: [] }), null);
  assert.equal(lastTrackFix({ track: [[-33.7, 151.1, 'x']] }), null);
  const f = lastTrackFix({ track: [[-33, 150, '2026-12-30T10:00:00Z'], [-33.7, 151.1, '2026-12-30T10:05:00Z']] });
  assert.equal(f.lat, -33.7);
  assert.equal(f.track, true);
});
