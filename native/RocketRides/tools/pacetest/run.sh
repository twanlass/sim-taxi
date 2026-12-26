#!/bin/sh
# The frame pacer against a made-up screen and GPU (main.swift). A few seconds.
cd "$(dirname "$0")/../.." && mkdir -p build/pacetest && swiftc -O RocketRides/Render/FramePacer.swift tools/pacetest/main.swift -o build/pacetest/pacetest && build/pacetest/pacetest
