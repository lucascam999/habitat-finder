// Walk backup decisions with no network and no DOM, so Node tests can run them.
//
// Each walk is one record online. The phone remembers what both sides looked
// like at the last sync (the base), so it can tell which side changed. Rules:
// nothing newer is overwritten, a clash keeps both versions, an edit beats a
// delete, and a delete online is only a mark, so any walk can be brought back.

/** Fields the app works out by itself. A change in these is not an edit. Add any new one enrich() in log.js saves. */
export const DERIVED = new Set(['weather', 'weatherAt', 'weatherTried', 'weatherFrom', 'weatherSettled', 'hourly', 'nightWx', 'after', 'where', 'targets', 'modelVersion', 'targetsLater', 'editedAt']);

function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

// cyrb53, a small public domain string hash. Spots changes, not tampering.
function hashText(s) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Fingerprints of a walk: all of it, and only what Lucas entered. */
export function prints(log) {
  const own = Object.fromEntries(Object.entries(log).filter(([k]) => !DERIVED.has(k)));
  return { hash: hashText(stable(log)), core: hashText(stable(own)) };
}

/** When a walk was last changed by hand, for picking the newer of two. */
export const changedAt = (log) => log.editedAt || log.endedAt || log.startedAt || `${log.date}T00:00:00Z`;

/**
 * The phone's walks as stored. `lost` means the store is gone or unreadable,
 * which must never be taken for "he deleted them all".
 */
export function readLocal(raw) {
  if (raw === null || raw === undefined) return { logs: [], lost: true };
  try {
    const logs = JSON.parse(raw);
    if (Array.isArray(logs)) return { logs, lost: false };
  } catch { /* unreadable */ }
  return { logs: [], lost: true, corrupt: raw };
}

/**
 * What to do with each walk.
 * @param {object[]} logs    walks on the phone
 * @param {Map} remote       id -> { hash, core, changedAt, deleted, updateTime }
 * @param {object} base      id -> { hash, core } at the last sync
 * @returns {{ id: string, act: string }[]} act is one of: upload, download,
 *   markDeleted, removeLocal, adopt, forget, keepLocal, keepRemote (the last
 *   two are clashes: the other version is saved as well)
 */
export function planSync(logs, remote, base = {}) {
  const local = new Map(logs.map((l) => [l.id, l]));
  const out = [];
  for (const id of new Set([...local.keys(), ...remote.keys(), ...Object.keys(base)])) {
    const log = local.get(id);
    const r = remote.get(id);
    const b = base[id];
    const act = (name) => out.push({ id, act: name });
    if (!log) {
      if (!r || r.deleted) { if (b) act('forget'); } else if (b && b.hash === r.hash) act('markDeleted');
      else act('download');
      continue;
    }
    if (!r) { act('upload'); continue; }
    const l = prints(log);
    if (r.deleted) { act(b && b.hash === l.hash ? 'removeLocal' : 'upload'); continue; }
    if (l.hash === r.hash) { if (b?.hash !== l.hash) act('adopt'); continue; }
    if (b && b.hash === r.hash) { act('upload'); continue; }
    if (b && b.hash === l.hash) { act('download'); continue; }
    // Both sides changed. Differences only in worked-out fields are no clash.
    if (l.core === r.core || (b && b.core === r.core)) { act('upload'); continue; }
    if (b && b.core === l.core) { act('download'); continue; }
    act(Date.parse(r.changedAt) > Date.parse(changedAt(log)) ? 'keepRemote' : 'keepLocal');
  }
  return out;
}
