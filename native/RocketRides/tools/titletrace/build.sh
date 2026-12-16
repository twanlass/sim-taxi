#!/bin/sh
# Builds the title's backdrop (Game/TitleScreen.swift, Game/TitleCam.swift, over Game/Opening.swift and
# Game/Camera.swift) as a Mac command-line tool, for diffing its trace against tools/titletrace.mjs:
#   sh native/RocketRides/tools/titletrace/build.sh
#   (cd native/RocketRides && build/title/titletrace Data/sim.json Data/opening.json > build/title/title-native.jsonl)
#   node tools/titletrace.mjs --out native/RocketRides/build/title/title-web.jsonl
#   node tools/titletrace.mjs --diff native/RocketRides/build/title/title-web.jsonl native/RocketRides/build/title/title-native.jsonl
cd "$(dirname "$0")/../.." && mkdir -p build/title && swiftc -O -o build/title/titletrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/titletrace/main.swift
