// Talks to Firebase over plain HTTPS (sign-in and Firestore), so the app needs
// no extra library. Used by the app and by scripts/backup/read.mjs.

const AUTH = 'https://identitytoolkit.googleapis.com/v1';
const TOKEN = 'https://securetoken.googleapis.com/v1/token';
const STORE = 'https://firestore.googleapis.com/v1';

export class BackupError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

async function call(fetcher, url, init) {
  let res;
  try { res = await fetcher(url, init); } catch { throw new BackupError('OFFLINE'); }
  let body = null;
  try { body = await res.json(); } catch { /* no body */ }
  if (res.ok) return body;
  const err = (Array.isArray(body) ? body[0] : body)?.error;
  // Sign-in puts its code in message, the database puts it in status.
  const code = /^[A-Z_]+/.exec(err?.message || '')?.[0];
  throw new BackupError(code?.includes('_') ? code : err?.status || `HTTP_${res.status}`, res.status);
}

const json = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

function toValue(v) {
  if (typeof v === 'boolean') return { booleanValue: v };
  if (v && typeof v === 'object') return { bytesValue: v.base64 };
  return { stringValue: String(v ?? '') };
}
function fromFields(fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, 'bytesValue' in v ? { base64: v.bytesValue } : 'booleanValue' in v ? v.booleanValue : v.stringValue]));
}
const readDoc = (d) => ({ id: decodeURIComponent(d.name.split('/').pop()), updateTime: d.updateTime, ...fromFields(d.fields) });

export function createApi(config, fetcher = (...a) => fetch(...a)) {
  const key = `key=${encodeURIComponent(config.apiKey)}`;
  const auth = config.auth || AUTH;
  const token = config.token || TOKEN;
  const root = `projects/${config.projectId}/databases/(default)/documents`;
  const store = `${config.store || STORE}/${root}`;
  const session = (r) => ({ uid: r.localId || r.user_id, idToken: r.idToken || r.id_token, refreshToken: r.refreshToken || r.refresh_token, until: Date.now() + (Number(r.expiresIn || r.expires_in) - 120) * 1000 });

  return {
    signUp: (email, password) => call(fetcher, `${auth}/accounts:signUp?${key}`, json({ email, password, returnSecureToken: true })).then(session),
    signIn: (email, password) => call(fetcher, `${auth}/accounts:signInWithPassword?${key}`, json({ email, password, returnSecureToken: true })).then(session),
    resetPassword: (email) => call(fetcher, `${auth}/accounts:sendOobCode?${key}`, json({ requestType: 'PASSWORD_RESET', email })),
    refresh: (refreshToken) => call(fetcher, `${token}?${key}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}` }).then(session),

    /** Every record in a collection, only the named fields. */
    async list(idToken, path, fields) {
      const out = [];
      let page = '';
      do {
        const q = [...fields.map((f) => `mask.fieldPaths=${f}`), 'pageSize=300', ...(page ? [`pageToken=${encodeURIComponent(page)}`] : [])].join('&');
        const body = await call(fetcher, `${store}/${path}?${q}`, { headers: { Authorization: `Bearer ${idToken}` } });
        out.push(...(body.documents || []).map(readDoc));
        page = body.nextPageToken || '';
      } while (page);
      return out;
    },
    get: (idToken, path) => call(fetcher, `${store}/${path}`, { headers: { Authorization: `Bearer ${idToken}` } }).then(readDoc),
    /** One record, or null when there is none yet (no 404 in the console). No login needed for a public one. */
    async find(idToken, path) {
      const body = await call(fetcher, `${store}:batchGet${idToken ? '' : `?${key}`}`, json({ documents: [`${root}/${path}`] }, idToken ? { Authorization: `Bearer ${idToken}` } : {}));
      const hit = Array.isArray(body) ? body.find((x) => x.found) : null;
      return hit ? readDoc(hit.found) : null;
    },
    /** Several records at once, null where there is none. All or none: one refusal refuses the lot. */
    async findMany(idToken, paths, fields) {
      if (!paths.length) return [];
      const body = await call(fetcher, `${store}:batchGet`, json({ documents: paths.map((p) => `${root}/${p}`), ...(fields ? { mask: { fieldPaths: fields } } : {}) }, { Authorization: `Bearer ${idToken}` }));
      const hits = new Map(body.filter((x) => x.found).map((x) => [x.found.name.split('/documents/')[1], readDoc(x.found)]));
      return paths.map((p) => hits.get(p) || null);
    },
    /**
     * Write records together: all or none.
     * Each is { path, fields, when } or { path, remove: true }. `when` is
     * 'new', or the updateTime the record must still have, so a write never
     * lands on top of a version this phone has not seen.
     */
    async commit(idToken, writes) {
      const body = await call(fetcher, `${store}:commit`, json({
        writes: writes.map((w) => (w.remove ? { delete: `${root}/${w.path}` } : {
          update: { name: `${root}/${w.path}`, fields: Object.fromEntries(Object.entries(w.fields).map(([k, v]) => [k, toValue(v)])) },
          ...(w.when ? { currentDocument: w.when === 'new' ? { exists: false } : { updateTime: w.when } } : {})
        }))
      }, { Authorization: `Bearer ${idToken}` }));
      return body.writeResults;
    }
  };
}
