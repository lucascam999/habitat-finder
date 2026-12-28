// Did the walk recorded in the simulator (iphone.sh) keep going while another app was in front?
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = process.argv[2];
const told = readFileSync(`${dir}/told.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const [left, back] = ['left', 'back'].map((f) => Date.parse(readFileSync(`${dir}/${f}`, 'utf8').trim()));
const first = told.find((t) => t.ready);
console.log('page', first);
console.log('errors', told.filter((t) => t.error));
assert.equal(first.app, 'ios');
assert.ok(first.plugins.includes('WalkRecorder'));
const { here } = told.find((t) => 'here' in t);
console.log('the phone says it is at', here);
assert.ok(Math.abs(here + 33.71) < 0.02, 'where the phone is, asked through the app');
const last = told.findLast((t) => t.track);
const away = last.track.filter((p) => Date.parse(p[2]) > left + 5000 && Date.parse(p[2]) < back - 5000);
const gaps = last.track.filter((p) => p[3]).length;
console.log(`status "${last.status}", ${last.track.length} points, ${away.length} of them while another app was in front, ${gaps} gaps`);
// 1.2 m/s for 350 s is about 420 m: a point every 10 to 15 m.
assert.ok(away.length >= 20, 'kept recording in the background');
assert.equal(gaps, 0);
assert.equal(last.frogs, 1, 'the FrogID file was opened and read');
