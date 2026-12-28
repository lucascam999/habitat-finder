#!/usr/bin/env bash
# Fetch the trails OpenStreetMap lacks (scripts/trails/extra.py) from the habitat-data release. Needs gh, or GH_TOKEN in a job.
set -euo pipefail
dir="${TRAILS:-$HOME/.cache/herp-trails}"
mkdir -p "$dir"
names=$(gh api "repos/${GITHUB_REPOSITORY:-lucascam999/habitat-finder}/releases/tags/habitat-data" --jq '.assets[] | select(.name | test("^trails-[A-Z]+[.]parquet$")) | [.url, .name] | @tsv')
while IFS=$'\t' read -r url name; do
  [ -n "$name" ] || continue
  gh api -H 'Accept: application/octet-stream' "${url#https://api.github.com/}" > "$dir/$name.part"
  mv "$dir/$name.part" "$dir/$name"
  echo "$name $(du -h "$dir/$name" | cut -f1)"
done <<< "$names"
