#!/bin/sh
# Builds the arrest scene (Game/Arrest.swift) over Sim/ and Game/ as a Mac command-line tool, for
# diffing its trace against tools/arresttrace.mjs. Render/Kit.swift rides along so the pose
# functions compile here too.
cd "$(dirname "$0")/../.." && mkdir -p build/crash && swiftc -O -o build/crash/arresttrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/arresttrace/main.swift
