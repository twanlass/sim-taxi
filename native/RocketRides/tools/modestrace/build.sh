#!/bin/sh
# Builds the mode and run-flow logic as a Mac command-line tool, for diffing against the web's
# (tools/modestrace.mjs). Difficulty.swift and Waves.swift are the fare loop's; $1 overrides
# their folder.
cd "$(dirname "$0")/../.." && mkdir -p build/modes
G=RocketRides/Game
FARES="${1:-$G}"
swiftc -O -o build/modes/modestrace \
  RocketRides/Sim/Rng.swift "$FARES/Difficulty.swift" "$FARES/Waves.swift" \
  $G/JSValue.swift $G/Timers.swift $G/Progress.swift $G/Days.swift $G/ScoreTable.swift $G/Settings.swift \
  $G/LocoStash.swift $G/RideShare.swift $G/Recovery.swift $G/QuickTips.swift $G/GameCenterLink.swift \
  $G/ShiftBar.swift $G/DayCard.swift $G/Speech.swift $G/Backstory.swift $G/NewMove.swift $G/Tutorial.swift \
  $G/RunEnd.swift $G/RunFlow.swift \
  tools/modestrace/FaresShim.swift tools/modestrace/Flow.swift tools/modestrace/main.swift
