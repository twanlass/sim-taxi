#!/bin/sh
# Builds the park's people (Game/Scatter, Hoopers, Boombox, Skaters, Rink and their rig) as a Mac
# command-line tool, for diffing its trace against the web's (tools/peopletrace.mjs).
cd "$(dirname "$0")/../.." && mkdir -p build/people && swiftc -O -o build/people/peopletrace \
  RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/JSMath.swift RocketRides/Game/Obj3.swift RocketRides/Game/Person.swift RocketRides/Game/People.swift RocketRides/Game/BlockMoves.swift RocketRides/Game/BlockPerson.swift RocketRides/Game/PeopleSkins.swift RocketRides/Game/Scatter.swift \
  RocketRides/Game/PeopleState.swift RocketRides/Game/Hoopers.swift RocketRides/Game/Boombox.swift \
  RocketRides/Game/Skaters.swift RocketRides/Game/Rink.swift \
  tools/peopletrace/main.swift tools/peopletrace/traceskaters.swift
