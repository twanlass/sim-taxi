#!/bin/sh
# Builds the arrest scene (Game/Arrest.swift) over Sim/ as a Mac command-line tool, for diffing
# its trace against tools/arresttrace.mjs. RouteStandIn.swift is a copy of the fares branch's
# Game/Route.swift; swap it for the real one once that is merged.
cd "$(dirname "$0")/../.." && mkdir -p build/crash && swiftc -O -o build/crash/arresttrace RocketRides/Sim/*.swift RocketRides/Game/Arrest.swift tools/arresttrace/RouteStandIn.swift tools/arresttrace/main.swift
