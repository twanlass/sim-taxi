#!/bin/sh
# Builds the ambient effects as a Mac command-line tool, for diffing against tools/ambienttrace.mjs.
#   build.sh              every <Module>Trace.swift here        -> build/ambient/ambienttrace
#   build.sh Dust Spray   those alone (while others are in flux) -> build/ambient/ambienttrace-Dust
# A trace file names the Game/City files it needs on `// deps:` lines (paths under RocketRides/).
# OPT=-Onone builds faster; the numbers are the same either way.
cd "$(dirname "$0")/../.." && mkdir -p build/ambient
if [ $# -eq 0 ]; then
  set -- $(ls tools/ambienttrace/*Trace.swift | xargs -n1 basename | sed 's/Trace\.swift$//')
  out=build/ambient/ambienttrace
else
  out=build/ambient/ambienttrace-$1
fi
reg=build/ambient/registry-$(basename "$out").swift
files=""; deps=""
printf 'let traceScenarios: [(String, (TraceOut) -> Void)] = [\n' > "$reg"
for m in "$@"; do
  f=tools/ambienttrace/${m}Trace.swift
  [ -f "$f" ] || { echo "no $f" >&2; exit 1; }
  files="$files $f"
  deps="$deps $(sed -n 's|^// deps:||p' "$f" | tr '\n' ' ')"
  printf '    ("%s", trace%s),\n' "$(echo "$m" | tr '[:upper:]' '[:lower:]')" "$m" >> "$reg"
done
printf ']\n' >> "$reg"
deps=$(for d in $deps; do echo "RocketRides/$d"; done | sort -u | tr '\n' ' ')
exec swiftc ${OPT:--O} -o "$out" RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/ThreeMath.swift RocketRides/Game/JSMath.swift RocketRides/Game/AmbientData.swift $deps \
  tools/ambienttrace/main.swift tools/ambienttrace/TraceOut.swift "$reg" $files
