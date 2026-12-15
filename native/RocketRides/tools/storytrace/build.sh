#!/bin/sh
# Builds the story events as a Mac command-line tool, for diffing against tools/storytrace.mjs.
# The finished traffic model (Sim/, from the integrator's worktree) and the fare loop (the fares
# agent's Game/) live on other branches until the merge: they are copied, never committed, into
# build/story/deps by `build.sh deps`, and the tool is built against those copies.
#   sh native/RocketRides/tools/storytrace/build.sh deps          refresh the copies from the sibling worktrees
#   sh native/RocketRides/tools/storytrace/build.sh [set] [-O]    build build/story/storytrace[-set]
# A set is one trace file and the Game files it needs: core, effects, scene or race. Its Game files
# are listed, one name per line, in tools/storytrace/<set>.files. No set builds all four.
cd "$(dirname "$0")/../.." || exit 1
D=build/story/deps
if [ "$1" = deps ]; then
  mkdir -p $D/Sim $D/Game
  T=${RR_MAIN:-../../../sim-taxi-metal}/native/RocketRides/RocketRides
  F=${RR_FARES:-../../../sim-taxi-metal-fares}/native/RocketRides/RocketRides
  rm -f $D/Sim/*.swift; cp $T/Sim/*.swift $D/Sim/ || exit 1
  for f in $F/Game/*.swift; do case "$(basename $f)" in Camera.swift|Game.swift|TaxiMesh.swift) ;; *) [ -e RocketRides/Game/$(basename $f) ] || cp $f $D/Game/ ;; esac; done
  ls $D/Sim $D/Game
  exit 0
fi
SETS="core effects scene race"; OUT=build/story/storytrace
case "$1" in core|effects|scene|race) SETS=$1; OUT=build/story/storytrace-$1; shift ;; esac
OPT=${1:--Onone}
G=build/story/gen-$(echo $SETS | tr ' ' '-'); mkdir -p $G
OWN="RocketRides/Game/Camera.swift"; TR=""; TABLES=""
for s in $SETS; do
  cap=$(echo $s | awk '{print toupper(substr($0,1,1)) substr($0,2)}')
  TR="$TR tools/storytrace/${cap}Trace.swift"; TABLES="$TABLES${TABLES:+, }${s}Scenarios"
  [ -f tools/storytrace/$s.files ] && for f in $(cat tools/storytrace/$s.files); do case " $OWN " in *" RocketRides/Game/$f "*) ;; *) OWN="$OWN RocketRides/Game/$f" ;; esac; done
done
echo "func allScenarioTables() -> [[String: Scenario]] { [$TABLES] }" > $G/Tables.swift
swiftc $OPT -o $OUT RocketRides/Render/Kit.swift $D/Sim/*.swift $D/Game/*.swift $OWN \
  tools/storytrace/Trace.swift tools/storytrace/main.swift $TR $G/Tables.swift
