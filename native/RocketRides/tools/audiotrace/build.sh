#!/bin/sh
# Builds the audio decisions and the governor as a Mac command-line tool, for diffing against the
# web's (tools/audiotrace.mjs). Foundation only: nothing here links AVFoundation, CoreHaptics,
# GameKit or UIKit, which is the proof that the decision logic stands apart from the frameworks.
cd "$(dirname "$0")/../.." && mkdir -p build/audio && swiftc -O -o build/audio/audiotrace \
  RocketRides/Sim/Rng.swift \
  RocketRides/Audio/SfxGraph.swift RocketRides/Audio/SfxTables.swift RocketRides/Audio/SfxMix.swift \
  RocketRides/Audio/Sfx.swift RocketRides/Audio/SfxRadio.swift RocketRides/Audio/GameAudio.swift \
  RocketRides/Platform/Governor.swift RocketRides/Platform/HapticPatterns.swift \
  tools/audiotrace/main.swift
