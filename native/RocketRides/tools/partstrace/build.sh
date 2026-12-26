#!/bin/sh
# Builds the shop parts (Sim/ + Game/) as a command-line tool, for diffing its trace against
# tools/partstrace.mjs. SWIFT_FLAGS is for a compiler that is not Xcode's.
cd "$(dirname "$0")/../.." && mkdir -p build/parts && swiftc ${SWIFT_OPT:--O} $SWIFT_FLAGS -o build/parts/partstrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/partstrace/main.swift
