#!/bin/sh
# Builds one street module's trace as a Mac command-line tool (tools/streettrace.mjs has the web
# side): tools/streettrace/build.sh <module> [more swiftc flags]
# `<module>.files` lists the Swift files that module needs beyond Sim/, Render/Kit.swift and
# Game/StreetMath.swift, one path a line, relative to native/RocketRides.
set -e
cd "$(dirname "$0")/../.."
m="$1"; shift
[ -f "tools/streettrace/$m.files" ] || { echo "no tools/streettrace/$m.files"; exit 2; }
trace=$(ls tools/streettrace/ | grep -i "^Trace$m.swift$" | head -1)
[ -n "$trace" ] || { echo "no tools/streettrace/Trace$m.swift"; exit 2; }
mkdir -p "build/street/$m"
swiftc -O "$@" -o "build/street/$m/trace" RocketRides/Sim/*.swift RocketRides/Render/Kit.swift RocketRides/Game/StreetMath.swift \
  $(grep -v '^#' "tools/streettrace/$m.files") tools/streettrace/TraceCommon.swift "tools/streettrace/$trace" tools/streettrace/main.swift
