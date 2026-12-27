#!/bin/sh
# Builds the startup screen's drop (Game/Splash.swift, Game/SplashLogo.swift) as a Mac command-line
# tool, for diffing against tools/splashtrace.mjs:
#   build.sh && ../../build/splash/splashtrace && node ../../../../tools/splashtrace.mjs --diff
cd "$(dirname "$0")/../.." && mkdir -p build/splash
exec swiftc ${OPT:--O} -o build/splash/splashtrace RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/ThreeMath.swift RocketRides/Game/JSMath.swift RocketRides/Game/AmbientData.swift RocketRides/Game/CrashMath.swift \
  RocketRides/Game/Dust.swift RocketRides/Game/Sparks.swift RocketRides/Game/Flames.swift RocketRides/Game/LocoFlame.swift \
  RocketRides/Game/Blast.swift RocketRides/Game/Skidmarks.swift RocketRides/Game/Carry.swift \
  RocketRides/Game/Splash.swift RocketRides/Game/SplashLogo.swift RocketRides/Game/RoofSign.swift \
  tools/ambienttrace/TraceOut.swift tools/splashtrace/main.swift
