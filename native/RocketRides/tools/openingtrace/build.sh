#!/bin/sh
# Builds the opening, the errands and the in-world markers (Sim/ + Game/) as a Mac command-line tool,
# for diffing its trace against tools/openingtrace.mjs. Render/Kit.swift rides along so the pose
# functions compile here too.
cd "$(dirname "$0")/../.." && mkdir -p build/opening && swiftc -O -o build/opening/openingtrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/openingtrace/main.swift
