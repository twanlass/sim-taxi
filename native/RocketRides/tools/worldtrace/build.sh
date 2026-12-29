#!/bin/sh
# Builds the moving world (the drawbridge, the boats, the L train) over the simulation as a Mac
# command-line tool, for diffing its trace against tools/worldtrace.mjs. Render/Kit.swift comes along
# for the kit's tree (no Metal); the app's own renderer does not.
cd "$(dirname "$0")/../.." && mkdir -p build/world && swiftc -O -o build/world/worldtrace \
  RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/WorldGrid.swift RocketRides/Game/Sandbar.swift RocketRides/Game/WorldState.swift RocketRides/Game/Drawbridge.swift RocketRides/Game/ArmBreak.swift RocketRides/Game/ThreeMath.swift \
  RocketRides/Game/Boat.swift RocketRides/Game/Wake.swift RocketRides/Game/Boats.swift RocketRides/Game/Gulls.swift RocketRides/Game/StreetMath.swift RocketRides/Game/LTrain.swift RocketRides/Game/StreetProps.swift RocketRides/Game/Hydrants.swift RocketRides/Game/FenceSmash.swift RocketRides/Game/JSMath.swift \
  RocketRides/Game/Camera.swift tools/worldtrace/main.swift
