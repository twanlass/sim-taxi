#!/bin/sh
# Builds the New Move clips (Game/MoveClip.swift, over Sim/ and the rest of Game/) as a Mac
# command-line tool, for diffing its trace against tools/cliptrace.mjs:
#   sh native/RocketRides/tools/cliptrace/build.sh
#   (cd native/RocketRides && build/clip/cliptrace Data/sim.json Data/fares.json Data/reels.json Data/opening.json > build/clip/clip-native.jsonl)
#   node tools/cliptrace.mjs --out native/RocketRides/build/clip/clip-web.jsonl
#   node tools/cliptrace.mjs --diff native/RocketRides/build/clip/clip-web.jsonl native/RocketRides/build/clip/clip-native.jsonl
cd "$(dirname "$0")/../.." && mkdir -p build/clip && swiftc -O -o build/clip/cliptrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/cliptrace/main.swift
