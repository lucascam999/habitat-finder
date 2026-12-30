#!/usr/bin/env bash
# The daily sightings job (.github/workflows/sightings.yml), saved as it goes.
# It used to save only at the very end, so when spots grew and it ran out of
# time, three days of reading were lost and new spots had no sightings at all.
#
# First every spot with no sightings yet, one request each. Then batches of
# spots in full, those read longest ago first, until the time or the day's
# share is used. Each step is tested and put on main before the next begins.
#
# Usage: scripts/sightings-daily.sh   (needs RUNNER_TEMP, and git able to push)
set -euo pipefail
cd "$(dirname "$0")/.."
BATCH=${BATCH:-150}
# The day's share: SPOTS_A_DAY in sightings-turn.mjs, which says why.
SHARE=$(node --input-type=module -e "import { SPOTS_A_DAY } from './scripts/sightings-turn.mjs'; console.log(SPOTS_A_DAY)")
# No new batch after this long: a batch takes about 25 minutes, and the job is stopped at 300.
LAST_START_MIN=${LAST_START_MIN:-220}
export SIGHTINGS_TURN="$RUNNER_TEMP/turn.json" HF_DAILY_REFRESH=1

save() { # what this step read, onto the newest main (see carry-over.mjs)
  npm run test:unit
  git add data/sightings.json records
  if git diff --cached --quiet; then git reset -q; return; fi
  local base read="$RUNNER_TEMP/read"
  base=$(git rev-parse HEAD)
  rm -rf "$read"; mkdir -p "$read/data"
  cp data/sightings.json "$read/data/"; cp -r records "$read/records"
  for i in 1 2 3 4 5; do
    git fetch -q origin main
    git reset -q --hard origin/main
    node scripts/records/carry-over.mjs "$read" "$base"
    git add data/sightings.json records
    git commit -qm "Sightings feed: daily iNaturalist refresh ($1)"
    if git push -q origin HEAD:main; then echo changed=true >> "${GITHUB_OUTPUT:-/dev/null}"; return; fi
    sleep 10
  done
  echo "Could not save: main kept moving"; exit 1
}

evidence() { # a species that lost its last close record: cite records further out (keep-evidence.mjs)
  local found="$RUNNER_TEMP/evidence.json"
  node scripts/records/sync.mjs >/dev/null || return 0
  node scripts/records/keep-evidence.mjs --find "$found" || return 0
  [ "$(cat "$found")" != "{}" ] || return 0
  for i in 1 2 3 4 5; do
    git fetch -q origin main && git reset -q --hard origin/main || return 0
    node scripts/records/keep-evidence.mjs --apply "$found" || return 0
    git add records/spot-habitat
    if git diff --cached --quiet; then return 0; fi
    git commit -qm "Spot habitat: cite nearby records the daily count no longer reaches" || return 0
    if git push -q origin HEAD:main; then echo changed=true >> "${GITHUB_OUTPUT:-/dev/null}"; return 0; fi
    sleep 10
  done
  echo "Could not save the cited records: main kept moving"
}

node scripts/sightings-turn.mjs --out "$SIGHTINGS_TURN" --missing
if [ "$(cat "$SIGHTINGS_TURN")" != "[]" ]; then
  node scripts/sightings-feed.mjs
  save "new spots"
  evidence
fi
done=0
while [ "$SECONDS" -lt $((LAST_START_MIN * 60)) ] && [ "$done" -lt "$SHARE" ]; do
  node scripts/sightings-turn.mjs --out "$SIGHTINGS_TURN" --count "$BATCH" --before-today
  [ "$(cat "$SIGHTINGS_TURN")" != "[]" ] || break
  node scripts/sightings-feed.mjs
  node scripts/refresh-sightings.mjs
  node scripts/local-records.mjs
  done=$((done + BATCH))
  save "$done spots in full"
  evidence
done
echo "$done spots read in full in $((SECONDS / 60)) minutes"
