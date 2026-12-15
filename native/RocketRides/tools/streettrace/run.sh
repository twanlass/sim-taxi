#!/bin/sh
# One module, both sides, and the diff: tools/streettrace/run.sh <module> [streettrace.mjs flags]
# From anywhere; needs Data/sim.json (tools/simstate.mjs) and Data/street.json (tools/streetstate.mjs).
set -e
cd "$(dirname "$0")/../../../.."
m="$1"; shift
d="native/RocketRides/build/street/$m"
node tools/streettrace.mjs "$m" "$@" 2>/dev/null
native/RocketRides/tools/streettrace/build.sh "$m"
"$d/trace" "$d/scenario.json" native/RocketRides/Data/sim.json native/RocketRides/Data/street.json "$d/native.txt"
node tools/streettrace.mjs --diff "$d/web.txt" "$d/native.txt" 2>/dev/null
