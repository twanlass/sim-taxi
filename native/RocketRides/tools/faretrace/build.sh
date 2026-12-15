#!/bin/sh
# Builds the fare loop (Sim/ + Game/) as a Mac command-line tool, for diffing its trace against
# tools/faretrace.mjs. Render/Kit.swift rides along so the pose functions compile here too.
cd "$(dirname "$0")/../.." && mkdir -p build/fares && swiftc -O -o build/fares/faretrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/faretrace/main.swift
