#!/bin/sh
# Builds the story events as a Mac command-line tool, for diffing against tools/storytrace.mjs.
#   sh native/RocketRides/tools/storytrace/build.sh [set] [-O]    build build/story/storytrace[-set]
# A set is one trace file and the story's Game files it needs: core, effects, scene or race. Its
# files are listed, one name per line, in tools/storytrace/<set>.files. No set builds all four.
# Every other Game/*.swift (the integration line's) is compiled in too, as the other trace CLIs do,
# except Game.swift, which reads UI/ (GameSettings.shared) and so cannot build without it, and
# GameStory.swift and CrashWire.swift, the story's and the crash's wiring into Game.
cd "$(dirname "$0")/../.." || exit 1
SETS="core effects scene race"; OUT=build/story/storytrace
case "$1" in core|effects|scene|race) SETS=$1; OUT=build/story/storytrace-$1; shift ;; esac
OPT=${1:--Onone}
G=build/story/gen-$(echo $SETS | tr ' ' '-'); mkdir -p $G
# Every story file, of every set: left out of the base, put back by the set that wants it.
STORY=$(cat tools/storytrace/*.files | sort -u)
BASE=""
for f in RocketRides/Game/*.swift; do
  b=$(basename $f)
  [ "$b" = Game.swift ] && continue
  [ "$b" = GameStory.swift ] && continue   # extension-like wiring over Game: goes with it
  [ "$b" = CrashWire.swift ] && continue   # the crash's wiring over Game, the same
  [ "$b" = ShellWire.swift ] && continue   # the shell's wiring over Game, the same
  [ "$b" = MoveClipWire.swift ] && continue   # the New Move clips' wiring over Game, the same
  [ "$b" = GameShaders.swift ] && continue   # the renderer's uniforms off Game, the same
  [ "$b" = SmashWire.swift ] && continue   # the smashes' wiring over Game, the same
  [ "$b" = GraveSmash.swift ] && continue   # the grave wall's smash, over Game, the same
  case $b in OffDuty.swift|PartsWire.swift|ShiftStart.swift|ShiftDone.swift|ReelWire.swift) continue ;; esac   # the breaks', the shop parts', the shift start's and end's and the reel's wiring, the same
  echo "$STORY" | grep -qx "$b" && continue
  # The near miss's arithmetic, which the fare loop calls, without the half of the file that is over Game.
  # ShiftStrips.swift's is the same: its words without its wiring.
  if [ "$b" = NearMiss.swift ] || [ "$b" = ShiftStrips.swift ]; then sed '/^extension Game {/,$d' $f > $G/$b; f=$G/$b; fi
  BASE="$BASE $f"
done
OWN=""; TR=""; TABLES=""
for s in $SETS; do
  cap=$(echo $s | awk '{print toupper(substr($0,1,1)) substr($0,2)}')
  TR="$TR tools/storytrace/${cap}Trace.swift"; TABLES="$TABLES${TABLES:+, }${s}Scenarios"
  for f in $(cat tools/storytrace/$s.files); do case " $OWN " in *" RocketRides/Game/$f "*) ;; *) OWN="$OWN RocketRides/Game/$f" ;; esac; done
done
echo "func allScenarioTables() -> [[String: Scenario]] { [$TABLES] }" > $G/Tables.swift
swiftc $OPT -o $OUT RocketRides/Render/Kit.swift RocketRides/Sim/*.swift $BASE $OWN \
  tools/storytrace/Trace.swift tools/storytrace/main.swift $TR $G/Tables.swift
