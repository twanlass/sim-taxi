#!/bin/sh
# Builds free driving (Sim/ + the game layer's logic) as a Mac command-line tool, for diffing its
# traces against the web's (tools/freetrace.mjs).
cd "$(dirname "$0")/../.." && mkdir -p build/free && swiftc -O -o build/free/freetrace RocketRides/Sim/*.swift \
  RocketRides/Game/Camera.swift RocketRides/Game/FreeCollider.swift RocketRides/Game/FreeDrive.swift \
  RocketRides/Game/Boost.swift RocketRides/Game/Joystick.swift RocketRides/Game/PedalZones.swift \
  RocketRides/Game/WorldGrid.swift RocketRides/Game/Sandbar.swift RocketRides/Game/GameData.swift RocketRides/Game/JSMath.swift RocketRides/Game/SantaHat.swift \
  RocketRides/Game/GraveWall.swift RocketRides/Game/PeopleState.swift RocketRides/Game/RampTrucks.swift RocketRides/Game/ThreeMath.swift \
  RocketRides/Game/Upgrades.swift RocketRides/Game/JSValue.swift RocketRides/Game/Progress.swift $SWIFT_FLAGS tools/freetrace/main.swift
