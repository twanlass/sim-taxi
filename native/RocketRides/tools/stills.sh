#!/bin/sh
# Draws every station as an app still in the simulator, beside the web's (docs/native.md):
#   native/RocketRides/tools/stills.sh [simulator udid] [rung]
# writes native/RocketRides/stations/<name>/app.png (app-<rung>.png for a rung of the ladder,
# tools/stations.mjs LOOKS). Build for the simulator first:
#   xcodebuild -project native/RocketRides/RocketRides.xcodeproj -scheme RocketRides -configuration Release \
#     -xcconfig native/RocketRides/Config/Dev.xcconfig -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
#     -derivedDataPath native/RocketRides/build/sim CODE_SIGNING_ALLOWED=NO build
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SIM=${1:-booted}
RUNG=${2:-full}
SUFFIX=""; [ "$RUNG" = full ] || SUFFIX="-$RUNG"
APP="$ROOT/build/sim/Build/Products/Release-iphonesimulator/RocketRides.app"
xcrun simctl install "$SIM" "$APP"
for dir in "$ROOT"/stations/*/; do
  name=$(basename "$dir")
  [ -f "$dir/station$SUFFIX.bin" ] || continue
  rm -f "$dir/app$SUFFIX.png"
  # shellcheck disable=SC2086
  xcrun simctl launch --console-pty --terminate-running-process "$SIM" com.twanlass.rocketrides.native \
    -station "$dir" -look "$RUNG" -still "$dir/app$SUFFIX.png" $STILL_ARGS 2>&1 | grep -E "\[native\] (still|load)" || true
  [ -f "$dir/app$SUFFIX.png" ] || echo "$name: no still (the app failed; run it with --console-pty to see why)"
done
