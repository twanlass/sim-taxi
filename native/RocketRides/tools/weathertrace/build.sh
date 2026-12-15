#!/bin/sh
# Builds the weather modules as a Mac command-line tool, for diffing against tools/weathertrace.mjs.
cd "$(dirname "$0")/../.." && mkdir -p build/weather && swiftc -O -o build/weather/weathertrace \
  RocketRides/Sim/*.swift RocketRides/Game/Camera.swift \
  RocketRides/Game/WeatherColor.swift RocketRides/Game/Daylight.swift RocketRides/Game/Weather.swift \
  RocketRides/Game/Squall.swift RocketRides/Game/Lightning.swift RocketRides/Game/Rain.swift \
  RocketRides/Game/Snow.swift RocketRides/Game/CityLights.swift RocketRides/Game/HolidayLights.swift \
  RocketRides/Game/LookState.swift RocketRides/Game/Plow.swift RocketRides/Game/Rink.swift \
  tools/weathertrace/main.swift
