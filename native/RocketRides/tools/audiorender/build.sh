#!/bin/sh
# Builds the AVAudioEngine layer for the Mac and plays the game's sounds through it into a buffer
# (AVAudioEngine's manual rendering mode: no speakers, no audio hardware), then checks what came out
# against the files and the web's own arithmetic.   tools/audiorender/build.sh && build/audio/audiorender
cd "$(dirname "$0")/../.." && mkdir -p build/audio && swiftc -O -o build/audio/audiorender \
  RocketRides/Sim/Rng.swift \
  RocketRides/Audio/SfxGraph.swift RocketRides/Audio/SfxTables.swift RocketRides/Audio/SfxMix.swift \
  RocketRides/Audio/Sfx.swift RocketRides/Audio/SfxRadio.swift RocketRides/Audio/GameAudio.swift \
  RocketRides/Audio/DashRadioUnit.swift RocketRides/Audio/SfxEngine.swift \
  tools/audiorender/main.swift
