#!/bin/sh
# Builds the neighbors (Game/Neighbors, Scatter and the block people) as a command-line tool, for
# tools/neighborstrace.mjs. On Linux, tools/linux/get-swift.py and env.sh first.
cd "$(dirname "$0")/../.." && mkdir -p build/neighbors && rm -f build/neighbors/neighborstrace
[ "$(uname)" = Linux ] && PATH=/opt/swiftroot/usr/bin:$PATH && SHIM="-I /tmp/swx -L /tmp/swx -lsimd"
swiftc -O -wmo -o build/neighbors/neighborstrace RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/JSMath.swift RocketRides/Game/Obj3.swift RocketRides/Game/Person.swift RocketRides/Game/People.swift \
  RocketRides/Game/BlockMoves.swift RocketRides/Game/BlockPerson.swift RocketRides/Game/PeopleSkins.swift \
  RocketRides/Game/PeopleState.swift RocketRides/Game/Scatter.swift RocketRides/Game/Sightline.swift RocketRides/Game/Neighbors.swift \
  tools/neighborstrace/main.swift $SHIM
