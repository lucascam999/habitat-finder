#!/usr/bin/env node
// Put Lucas's submitted recce notes into data/recce.json. No AI.
// Usage: node scripts/recce-ingest.mjs issues.json results.json
//
// issues.json is GitHub's list of open issues by the repository owner (the
// workflow asks for that author only, so nobody else can write to the data).
// Issue text is untrusted: it is only ever parsed as JSON and checked against
// the schema, never run. One bad form is refused without stopping the others.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSchema } from '../src/data.js';
import { validate } from '../src/validate.js';
import { ISSUE_PREFIX, OLD_ISSUE_PREFIX, applyChanges, parseIssue, recordProblems, threatenedNamed } from '../src/recce-core.js';

/** Returns { recce, results: [{ number, ok, message }] }. */
export function ingest(issues, { recce, spots, species, schema, owner }) {
  const byId = new Map(spots.map((s) => [s.id, s]));
  const results = [];
  let live = recce;
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    if (issue.pull_request || issue.user?.login !== owner || ![ISSUE_PREFIX, OLD_ISSUE_PREFIX].some((p) => issue.title?.startsWith(p))) continue;
    try {
      const change = parseIssue(issue.body);
      const problems = change.add.flatMap((r, i) => {
        const bad = validate(r, schema.$defs.record, schema, `note ${i + 1}`).map((e) => `${e.path} ${e.message}`);
        if (bad.length) return bad;
        const named = threatenedNamed(r.name, species);
        return [...recordProblems(r, byId.get(r.spotId)), ...(named.length ? [`names a threatened species (${named.join(', ')}), which stays at area level`] : [])].map((m) => `note ${i + 1} ${m}`);
      });
      if (problems.length) throw new Error(problems.join('; '));
      live = applyChanges(live, change);
      results.push({ number: issue.number, ok: true, message: `Added ${change.add.length}, removed ${change.remove.length}. Live in the app in about 5 to 10 minutes, marked not confirmed.` });
    } catch (err) {
      results.push({ number: issue.number, ok: false, message: `Not added: ${err.message}` });
    }
  }
  return { recce: live, results };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const [issuesFile, resultsFile] = process.argv.slice(2);
  const file = json('data/recce.json');
  const out = ingest(json(issuesFile), {
    recce: file.recce,
    spots: json('data/spots.json').spots,
    species: json('data/species.json').species,
    schema: buildSchema(json('schemas/recce.schema.json'), json('schemas/common.json')),
    owner: process.env.OWNER
  });
  writeFileSync('data/recce.json', `${JSON.stringify({ schemaVersion: 1, recce: out.recce }, null, 2)}\n`);
  writeFileSync(resultsFile, JSON.stringify(out.results));
  console.log(out.results);
}
