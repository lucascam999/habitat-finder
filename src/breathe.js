// scheduler.yield (Chrome 129 on) comes straight back once taps are dealt with; a timer waits its turn behind everything.
const pause = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((done) => { setTimeout(done); }));

/** Only when the phone has nothing else to do. */
const idle = () => new Promise((done) => { if (globalThis.requestIdleCallback) requestIdleCallback(done, { timeout: 1000 }); else setTimeout(done, 50); });

/**
 * Long work in short bursts, so a tap or scroll in the middle of it still
 * answers. Await the returned function between steps: it resolves at once
 * until `burst` ms are used up, then lets the browser catch up first.
 * `quiet` work waits for a free moment instead, for what nobody is looking at yet.
 */
export function breather(burst = 60, { quiet = false } = {}) {
  let until = performance.now() + burst;
  let rest = null;
  return () => {
    if (!rest && performance.now() >= until) rest = (quiet ? idle() : pause()).then(() => { rest = null; until = performance.now() + burst; });
    return rest;
  };
}
