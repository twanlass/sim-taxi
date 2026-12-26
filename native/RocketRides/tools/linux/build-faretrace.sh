#!/bin/sh
# tools/faretrace on Linux: Sim/, Game/ and the kit against the stand-ins, so it type-checks Game.swift too.
# Run get-swift.py and env.sh first. Then as docs/native.md says, from native/RocketRides.
cd "$(dirname "$0")/../.." && mkdir -p build/fares && PATH=/opt/swiftroot/usr/bin:$PATH \
swiftc ${SWIFT_OPT:--Onone} -wmo -num-threads 4 -I /tmp/swx -L /tmp/swx -lsimd -lCoreGraphics -lUIKit -lQuartzCore \
  -o build/fares/faretrace RocketRides/Sim/*.swift RocketRides/Render/Kit.swift RocketRides/Game/*.swift tools/faretrace/main.swift
