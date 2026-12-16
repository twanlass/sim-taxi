#!/bin/sh
# Builds the credit egg's timeline (UI/CreditEgg.swift) as a Mac command-line tool, for diffing its
# trace against tools/eggtrace.mjs (docs/native.md, "The credit egg"):
#   NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/eggtrace.mjs --trace native/RocketRides/build/egg/egg-web.json
#   sh native/RocketRides/tools/eggtrace/build.sh
#   native/RocketRides/build/egg/eggtrace native/RocketRides/build/egg/egg-web.json > native/RocketRides/build/egg/egg-native.json
#   node tools/eggtrace.mjs --diff native/RocketRides/build/egg/egg-web.json native/RocketRides/build/egg/egg-native.json
cd "$(dirname "$0")/../.." && mkdir -p build/egg && swiftc -O -o build/egg/eggtrace RocketRides/UI/Keyframes.swift RocketRides/UI/CreditEgg.swift tools/eggtrace/main.swift
