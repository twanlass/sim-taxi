#!/bin/sh
# Builds the crash modules as a Mac command-line tool, for diffing against tools/crashtrace.mjs.
# The harness (main.swift, TraceOut.swift) is tools/ambienttrace's.
#   build.sh              every <Module>Trace.swift here        -> build/crash/crashtrace
#   build.sh Iris Vanish  those alone (while others are in flux) -> build/crash/crashtrace-Iris
# A trace file names the Game/City files it needs on `// deps:` lines (paths under RocketRides/).
cd "$(dirname "$0")/../.." && mkdir -p build/crash
if [ $# -eq 0 ]; then
  set -- $(ls tools/crashtrace/*Trace.swift | xargs -n1 basename | sed 's/Trace\.swift$//')
  out=build/crash/crashtrace
else
  out=build/crash/crashtrace-$1
fi
reg=build/crash/registry-$(basename "$out").swift
files=""; deps=""
printf 'let traceScenarios: [(String, (TraceOut) -> Void)] = [\n' > "$reg"
for m in "$@"; do
  f=tools/crashtrace/${m}Trace.swift
  [ -f "$f" ] || { echo "no $f" >&2; exit 1; }
  files="$files $f"
  deps="$deps $(sed -n 's|^// deps:||p' "$f" | tr '\n' ' ')"
  printf '    ("%s", trace%s),\n' "$(echo "$m" | tr '[:upper:]' '[:lower:]')" "$m" >> "$reg"
done
printf ']\n' >> "$reg"
deps=$(for d in $deps; do echo "RocketRides/$d"; done | sort -u | tr '\n' ' ')
exec swiftc ${OPT:--O} -o "$out" RocketRides/Sim/*.swift RocketRides/Render/Kit.swift \
  RocketRides/Game/ThreeMath.swift RocketRides/Game/JSMath.swift RocketRides/Game/AmbientData.swift RocketRides/Game/CrashMath.swift $deps \
  tools/ambienttrace/main.swift tools/ambienttrace/TraceOut.swift "$reg" $files
