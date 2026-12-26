// A small stand-in for Firebase sign-in and Firestore, in memory, for unit and
// browser tests. The real rules are tested in tests/emulator.
export function fakeFirebase() {
  const users = new Map(); // email -> { uid, password }
  const docs = new Map(); // path -> { fields, updateTime }
  let tick = 0;
  const fake = { users, docs, down: false, failPhotos: false, approver: null, requests: 0 };
  const session = (uid) => ({ localId: uid, idToken: `id:${uid}`, refreshToken: `refresh:${uid}`, expiresIn: '3600' });
  const bad = (status, message, code) => ({ status, body: { error: { message, status: code } } });
  const out = (path, d) => ({ name: `projects/p/databases/(default)/documents/${path}`, fields: d.fields, updateTime: d.updateTime });
  const rel = (name) => name.split('/documents/')[1];

  /** @returns {{ status: number, body: any }} */
  fake.answer = (url, method = 'GET', text = '', auth = '') => {
    fake.requests += 1;
    if (url.includes('identitytoolkit')) {
      const b = JSON.parse(text);
      if (url.includes(':signUp')) {
        if (users.has(b.email)) return bad(400, 'EMAIL_EXISTS');
        const uid = `u${users.size + 1}`;
        users.set(b.email, { uid, password: b.password });
        return { status: 200, body: session(uid) };
      }
      const u = users.get(b.email);
      return u?.password === b.password ? { status: 200, body: session(u.uid) } : bad(400, 'INVALID_LOGIN_CREDENTIALS');
    }
    if (url.includes('securetoken')) {
      const uid = new URLSearchParams(text).get('refresh_token').split(':')[1];
      return { status: 200, body: { user_id: uid, id_token: `id:${uid}`, refresh_token: `refresh:${uid}`, expires_in: '3600' } };
    }
    const uid = auth.replace('Bearer id:', '');
    // Only roughly the real rules: enough for the app to work against.
    const field = (path, k) => docs.get(path)?.fields[k]?.stringValue;
    const mine = (path, write = false) => {
      const [top, id, sub, who] = path.split('/');
      // Spot edits: people reach their own, the approver reaches all and writes what is public.
      if (top === 'public') return !write || uid === fake.approver;
      if (top === 'edits') return Boolean(uid) && (uid === fake.approver || (path !== 'edits/' && (docs.get(path)?.fields.uid.stringValue ?? uid) === uid));
      if (top === 'users') return id === uid || (write && sub === 'asks' && docs.get(`users/${id}/people/${uid}`)?.fields.blocked.booleanValue === false);
      if (top === 'invites') return true;
      if (top !== 'shares') return false;
      return !docs.has(`shares/${id}`) || field(`shares/${id}`, 'owner') === uid || (sub === 'members' && who === uid) || (!write && docs.has(`shares/${id}/members/${uid}`));
    };
    const denied = bad(403, 'Missing or insufficient permissions.', 'PERMISSION_DENIED');
    if (url.split('?')[0].endsWith(':batchGet')) {
      const names = JSON.parse(text).documents.map(rel);
      if (!names.every((n) => mine(n))) return denied;
      return { status: 200, body: names.map((p) => (docs.has(p) ? { found: out(p, docs.get(p)) } : { missing: p })) };
    }
    if (url.endsWith(':commit')) {
      const { writes } = JSON.parse(text);
      for (const w of writes) {
        const path = rel(w.update?.name || w.delete);
        if (!mine(path, true)) return denied;
        if (fake.failPhotos && path.includes('/photos/')) return bad(503, 'busy', 'UNAVAILABLE');
        const now = docs.get(path);
        if (w.currentDocument?.exists === false && now) return bad(409, 'exists', 'ALREADY_EXISTS');
        if (w.currentDocument?.updateTime && w.currentDocument.updateTime !== now?.updateTime) return bad(400, 'stale', 'FAILED_PRECONDITION');
      }
      for (const w of writes) {
        if (w.delete) docs.delete(rel(w.delete)); else docs.set(rel(w.update.name), { fields: w.update.fields, updateTime: `t${tick += 1}` });
      }
      return { status: 200, body: { writeResults: writes.map((w) => ({ updateTime: docs.get(rel(w.update?.name || w.delete))?.updateTime })) } };
    }
    const path = decodeURIComponent(new URL(url).pathname.split('/documents/')[1]);
    if (!mine(`${path}/`)) return denied;
    if (docs.has(path)) return { status: 200, body: out(path, docs.get(path)) };
    return { status: 200, body: { documents: [...docs].filter(([p]) => p.startsWith(`${path}/`)).map(([p, d]) => out(p, d)) } };
  };
  fake.fetcher = async (url, init = {}) => {
    if (fake.down) throw new Error('offline');
    const { status, body } = fake.answer(String(url), init.method, init.body, init.headers?.Authorization);
    return { ok: status < 400, status, json: async () => structuredClone(body) };
  };
  /** Send a Playwright page's or context's Firebase calls here. */
  fake.route = (target) => target.route(/(identitytoolkit|securetoken|firestore)\.googleapis\.com/, (r) => {
    if (fake.down) return r.abort();
    const q = r.request();
    const { status, body } = fake.answer(q.url(), q.method(), q.postData() || '', q.headers().authorization);
    return r.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } });
  });
  return fake;
}
