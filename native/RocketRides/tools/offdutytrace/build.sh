#!/bin/sh
# Builds the off-duty events (Game/BreakEvents.swift, LunchRush.swift, SantaRun.swift, Weather.swift
# over Sim/ + Game/) as a command-line tool, for diffing its trace against tools/offdutytrace.mjs.
# In the cloud, run tools/linux/get-swift.py and env.sh first and pass SWIFT_OPT with the stand-ins:
#   SWIFT_OPT="-Onone -wmo -num-threads 4 -I /tmp/swx -L /tmp/swx -lsimd -lCoreGraphics -lUIKit -lQuartzCore"
cd "$(dirname "$0")/../.." && mkdir -p build/offduty && swiftc ${SWIFT_OPT:--O} -o build/offduty/offdutytrace RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/Kit.swift tools/offdutytrace/main.swift
