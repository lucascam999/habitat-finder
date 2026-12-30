import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyScroll } from '../../src/mouse.js';
import { turns } from '../../src/pull.js';

test('keys that scroll a page do, and no others', () => {
  assert.equal(keyScroll('ArrowDown', 600), 60);
  assert.equal(keyScroll('PageDown', 600), 510);
  assert.equal(keyScroll(' ', 600, true), -510);
  assert.equal(keyScroll('End', 600), Infinity);
  assert.equal(keyScroll('a', 600), null);
  assert.equal(keyScroll('Enter', 600), null);
});

test('a swipe turns the page after a third of the way or a flick, and only that way', () => {
  assert.equal(turns(-150, 0, 400), true);
  assert.equal(turns(-80, 0, 400), false);
  assert.equal(turns(-40, -0.9, 400), true);
  assert.equal(turns(-40, 0.9, 400), false); // flicked back again
  assert.equal(turns(-10, -2, 400), false); // hardly moved
});
