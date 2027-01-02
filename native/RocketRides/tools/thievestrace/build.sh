#!/bin/sh
# Fare Thieves' rules, robots and camera as a command-line tool. On a Mac as it stands; on Linux run
# tools/linux's get-swift.py and env.sh first and pass LINUX=1.
cd "$(dirname "$0")/../.." && mkdir -p build/thieves
[ -n "$LINUX" ] && export PATH=/opt/swiftroot/usr/bin:$PATH && SWIFT_FLAGS="$SWIFT_FLAGS -num-threads 4 -I /tmp/swx -L /tmp/swx -lsimd -lCoreGraphics -lUIKit -lQuartzCore"
swiftc ${SWIFT_OPT:--O} -wmo $SWIFT_FLAGS -o build/thieves/thievestrace RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/*.swift tools/thievestrace/main.swift
