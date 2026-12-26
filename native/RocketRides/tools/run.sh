#!/bin/zsh
# Launches the installed app in the simulator with the given arguments, waits, prints its output.
#   native/RocketRides/tools/run.sh <seconds> [app arguments...]
# Files the app writes (a -still) must be under the repo: the simulator cannot write to /tmp.
SIM=${SIM:-B656FF76-6644-46FC-913B-22E81FACDB01}
O="$(cd "$(dirname "$0")/.." && pwd)/build/out"; mkdir -p $O
W=$1; shift
: > $O/app.out; : > $O/app.err
xcrun simctl launch --terminate-running-process --stdout=$O/app.out --stderr=$O/app.err $SIM com.twanlass.rocketrides.native "$@" >/dev/null
sleep $W
grep -v "^$" $O/app.out | tail -${LINES_OUT:-15}; grep -iE "fatal|error|crash" $O/app.err | head -5
