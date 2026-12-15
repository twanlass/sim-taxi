#!/bin/sh
# Type-checks every crash module against Sim/ (no executable), for a quick compile loop.
cd "$(dirname "$0")/../.." && mkdir -p build/crash && swiftc -parse-as-library -emit-module -module-name CrashCheck -o build/crash/check.swiftmodule \
  RocketRides/Sim/*.swift $(ls RocketRides/Game/*.swift | grep -v -E 'Game/(Game|TaxiMesh|CrashKit)\.swift') "$@"
