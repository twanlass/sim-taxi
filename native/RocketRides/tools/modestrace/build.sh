#!/bin/sh
# Builds the mode and run-flow logic as a Mac command-line tool, for diffing against the web's
# (tools/modestrace.mjs). Difficulty.swift and Waves.swift are the fares branch's: copy them into
# build/modes/fares/ first (they are not this branch's to commit), or pass their folder as $1.
cd "$(dirname "$0")/../.." && mkdir -p build/modes
FARES="${1:-build/modes/fares}"
[ -f "$FARES/Difficulty.swift" ] && [ -f "$FARES/Waves.swift" ] || { echo "need Difficulty.swift and Waves.swift in $FARES"; exit 1; }
G=RocketRides/Game
swiftc -O -o build/modes/modestrace \
  RocketRides/Sim/Rng.swift "$FARES/Difficulty.swift" "$FARES/Waves.swift" \
  $G/JSValue.swift $G/Timers.swift $G/Progress.swift $G/Days.swift $G/Highscores.swift $G/Settings.swift \
  $G/LocoStash.swift $G/RideShare.swift $G/Recovery.swift $G/QuickTips.swift $G/GameCenter.swift \
  $G/ShiftBar.swift $G/DayCard.swift $G/Speech.swift $G/Backstory.swift $G/NewMove.swift $G/Tutorial.swift \
  $G/RunEnd.swift $G/RunFlow.swift \
  tools/modestrace/FaresShim.swift tools/modestrace/Flow.swift tools/modestrace/main.swift
