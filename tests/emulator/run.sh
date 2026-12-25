#!/bin/sh
# Test the walk backup, shared walks and their access rules against Google's own Firebase
# emulator (needs Java 21 and firebase-tools). Not part of npm test.
set -eu
cd "$(dirname "$0")/../.."
npx --yes firebase-tools@14 emulators:exec --project demo-habitat --config scripts/backup/emulator.json "node --test tests/emulator/*.emu.js"
