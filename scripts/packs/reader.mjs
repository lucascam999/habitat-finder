// The phone's own pack reader (sw-pack.js), loaded in Node so the builder and
// the tests check against exactly what runs on the phone.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export function loadReader(globals = {}) {
  const self = { registration: { scope: 'http://localhost/' }, location: { origin: 'http://localhost' }, ...globals };
  const code = readFileSync(new URL('../../sw-pack.js', import.meta.url), 'utf8');
  // Same realm, so arrays and objects compare equal to the caller's own.
  return vm.runInThisContext(`(function (self) {${code}\nreturn self.hfPack;})`)(self);
}
