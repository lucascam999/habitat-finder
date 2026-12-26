// Moves a branch started before the records were split onto the new layout.
//
// Usage, on the branch with everything committed:
//   git fetch origin main && node scripts/records/port.mjs
// (if the branch doesn't have this file yet:
//   git archive origin/main scripts/records | tar -x -C /tmp && node /tmp/scripts/records/port.mjs)
//
// It works out which records the branch added or changed since it left main,
// merges origin/main, and writes only those records into records/. Then it is
// up to you: fix anything it lists, run the tests and commit the merge.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { SETS, cut, sync, toPart } from './sync.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const quit = (why) => { console.error(why); process.exit(1); };
const ROOT = `${git('rev-parse', '--show-toplevel').trim()}/`;
process.chdir(ROOT);
const MAIN = process.argv[2] || 'origin/main';

if (git('status', '--porcelain', '--untracked-files=no').trim()) quit('Commit your work first.');
const base = git('merge-base', 'HEAD', MAIN).trim();
if (git('ls-tree', 'HEAD', 'records/').trim()) quit('This branch already has records/: a plain git merge will do.');

/** Every record in a joined file at a commit, as its record file would read, and the file with its list empty. */
function parts(commit, set) {
  const { items, frame } = cut(git('show', `${commit}:${set.file}`), set.key);
  const out = new Map(items.map((raw) => [`${JSON.parse(raw)[set.id || 'id']}.json`, toPart(set, raw)]));
  out.set('_file.json', set.skip ? frame.replace(set.skip, '') : frame);
  return out;
}

const work = [];
for (const [name, set] of Object.entries(SETS)) {
  const was = parts(base, set);
  const now = parts('HEAD', set);
  for (const f of new Set([...was.keys(), ...now.keys()])) {
    if (was.get(f) !== now.get(f)) work.push({ path: `records/${name}/${f}`, was: was.get(f), now: now.get(f) });
  }
}

spawnSync('git', ['merge', '--no-commit', '--no-ff', '-X', 'no-renames', MAIN], { stdio: 'ignore' });
if (!existsSync(`${git('rev-parse', '--git-path', 'MERGE_HEAD').trim()}`)) quit(`git could not start merging ${MAIN}.`);
for (const { file } of Object.values(SETS)) {
  git('rm', '-q', '--cached', '--ignore-unmatch', '--', file);
  rmSync(file, { force: true });
}
rmSync('records/.sync.json', { force: true });

const tmp = mkdtempSync(`${tmpdir()}/port-`);
const look = [];
const tally = { added: 0, changed: 0, removed: 0 };
for (const { path, was, now } of work) {
  const theirs = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  if (path.endsWith('_file.json')) { look.push(`${path}: the branch changed something outside the list. Make the same change here by hand`); continue; }
  if (theirs === now) continue;
  if (now === undefined) {
    if (theirs !== was) { look.push(`${path}: the branch removed it, main changed it. Kept`); continue; }
    rmSync(path);
    tally.removed++;
  } else if (theirs === was || (theirs === undefined && was === undefined)) {
    writeFileSync(path, now);
    tally[was === undefined ? 'added' : 'changed']++;
  } else if (theirs === undefined || was === undefined) {
    writeFileSync(path, now);
    look.push(`${path}: ${theirs === undefined ? 'main removed it, the branch changed it' : 'both added it'}. The branch's is there now`);
  } else {
    // Both changed it. Line by line works for the ones laid out over lines.
    writeFileSync(`${tmp}/was`, was);
    writeFileSync(`${tmp}/now`, now);
    writeFileSync(`${tmp}/main`, theirs);
    const merged = spawnSync('git', ['merge-file', '-p', `${tmp}/now`, `${tmp}/was`, `${tmp}/main`], { encoding: 'utf8' });
    writeFileSync(path, merged.status === 0 ? merged.stdout : now);
    if (merged.status === 0) tally.changed++;
    else look.push(`${path}: both changed the same part. The branch's is there now: check it, or run its script again`);
  }
}
rmSync(tmp, { recursive: true });
sync({ root: ROOT });
git('add', '-A', 'records');

console.log(`${tally.added} records added, ${tally.changed} changed, ${tally.removed} removed. The merge is ready but not committed.`);
if (look.length) console.log(`\nLook at these:\n  ${look.join('\n  ')}`);
const left = git('diff', '--name-only', '--diff-filter=U').trim();
if (left) console.log(`\nOrdinary conflicts left to fix:\n  ${left.split('\n').join('\n  ')}`);
console.log('\nNext: npm run test:unit, then git commit.');
