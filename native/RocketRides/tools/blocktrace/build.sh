#!/bin/sh
# Builds the block people (Game/People, BlockMoves, BlockPerson, Person) as a command-line tool, for
# tools/blocktrace.mjs. On Linux, tools/linux/get-swift.py and env.sh first.
cd "$(dirname "$0")/../.." && mkdir -p build/blocks && rm -f build/blocks/blocktrace
[ "$(uname)" = Linux ] && PATH=/opt/swiftroot/usr/bin:$PATH && SHIM="-I /tmp/swx -L /tmp/swx -lsimd"
swiftc -O -wmo -o build/blocks/blocktrace RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/JSMath.swift RocketRides/Game/Obj3.swift RocketRides/Game/Person.swift RocketRides/Game/People.swift \
  RocketRides/Game/BlockMoves.swift RocketRides/Game/BlockPerson.swift RocketRides/Game/PeopleSkins.swift \
  tools/blocktrace/main.swift $SHIM
