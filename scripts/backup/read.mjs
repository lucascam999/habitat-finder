// Read Lucas's private walk backup, read only. For Claude sessions, scheduled
// ones too. Usage: NODE_USE_ENV_PROXY=1 node scripts/backup/read.mjs <out-dir> [--since ISO] [--photos]
// Needs HF_BACKUP_READER in the environment (made in the app, Me > Edit).
// PRIVATE DATA: the output has exact routes and finds. Write it outside the
// repo, never commit it, and never run this in GitHub Actions (public logs).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from '../../src/backup-api.js';
import { BACKUP } from '../../src/backup-config.js';

const args = process.argv.slice(2);
const since = args.includes('--since') ? args[args.indexOf('--since') + 1] : '';
const out = args[0] && !args[0].startsWith('--') ? resolve(args[0]) : null;
const fail = (m) => { console.error(m); process.exit(1); };
const repo = resolve(fileURLToPath(new URL('../..', import.meta.url)));
if (!out) fail('Give an output folder outside the repo.');
if (!relative(repo, out).startsWith('..')) fail('The output folder must be outside the repo: it is public.');
if (process.env.GITHUB_ACTIONS) fail('Not in GitHub Actions: its logs are public.');
if (!process.env.HF_BACKUP_READER) fail('HF_BACKUP_READER is not set in this environment.');
const config = process.env.HF_BACKUP_CONFIG ? JSON.parse(process.env.HF_BACKUP_CONFIG) : BACKUP;
if (!config.projectId) fail('src/backup-config.js has no project yet.');

const [email, password, uid] = process.env.HF_BACKUP_READER.trim().split(':');
const api = createApi(config);
try {
  const { idToken } = await api.signIn(email, password);
  const rows = (await api.list(idToken, `users/${uid}/walks`, ['json', 'deleted', 'changedAt'])).filter((r) => !r.deleted && (!since || r.updateTime > since));
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'walks.json'), JSON.stringify(rows.map((r) => ({ ...JSON.parse(r.json), backedUpAt: r.updateTime })), null, 2));
  console.log(`${rows.length} walks saved to ${join(out, 'walks.json')}`);
  if (args.includes('--photos')) {
    const ids = new Set(rows.map((r) => r.id));
    const list = (await api.list(idToken, `users/${uid}/photos`, ['logId'])).filter((p) => ids.has(p.logId));
    for (const p of list) writeFileSync(join(out, `${p.id}.jpg`), Buffer.from((await api.get(idToken, `users/${uid}/photos/${p.id}`)).bytes.base64, 'base64'));
    console.log(`${list.length} photos saved`);
  }
} catch (err) { fail(`Could not read the backup: ${err.code || err.message}`); }
