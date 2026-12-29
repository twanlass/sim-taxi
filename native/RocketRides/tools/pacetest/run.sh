#!/bin/sh
# The frame pacer against recorded and made-up frames (main.swift). A few seconds.
cd "$(dirname "$0")/../.." && mkdir -p build/pacetest && swiftc -O RocketRides/Render/FramePacer.swift tools/pacetest/main.swift -o build/pacetest/pacetest && build/pacetest/pacetest tools/pacetest/recorded.txt
