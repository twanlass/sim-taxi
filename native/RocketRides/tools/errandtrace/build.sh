#!/bin/sh
# Builds the errands (Game/Errands.swift over Sim/ + Game/) as a Mac command-line tool, for diffing
# its trace against tools/errandtrace.mjs. Render/Kit.swift rides along so the pose functions compile.
cd "$(dirname "$0")/../.." && mkdir -p build/errand && swiftc -O -o build/errand/errandtrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/errandtrace/main.swift
