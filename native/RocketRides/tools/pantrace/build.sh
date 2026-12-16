#!/bin/sh
# Builds the map in the hand (Game/MapPan.swift, over Game/Camera.swift, Boost.swift and
# TaxiFlash.swift) as a Mac command-line tool, for diffing its trace against tools/pantrace.mjs:
#   sh native/RocketRides/tools/pantrace/build.sh
#   (cd native/RocketRides && build/pan/pantrace tools/pantrace/scripts.json > build/pan/pan-native.jsonl)
#   node tools/pantrace.mjs --out native/RocketRides/build/pan/pan-web.jsonl
#   node tools/pantrace.mjs --diff native/RocketRides/build/pan/pan-web.jsonl native/RocketRides/build/pan/pan-native.jsonl
cd "$(dirname "$0")/../.." && mkdir -p build/pan && swiftc -O -o build/pan/pantrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/pantrace/main.swift
