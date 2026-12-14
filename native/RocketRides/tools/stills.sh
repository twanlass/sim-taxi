#!/bin/sh
# Draws every station as an app still in the simulator, beside the web's (docs/native.md):
#   native/RocketRides/tools/stills.sh [simulator udid]
# writes native/RocketRides/stations/<name>/app.png. Build for the simulator first:
#   xcodebuild -project native/RocketRides/RocketRides.xcodeproj -scheme RocketRides -configuration Release \
#     -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
#     -derivedDataPath native/RocketRides/build/sim CODE_SIGNING_ALLOWED=NO build
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SIM=${1:-booted}
APP="$ROOT/build/sim/Build/Products/Release-iphonesimulator/RocketRides.app"
xcrun simctl install "$SIM" "$APP"
for dir in "$ROOT"/stations/*/; do
  name=$(basename "$dir")
  rm -f "$dir/app.png"
  # shellcheck disable=SC2086
  xcrun simctl launch --console-pty --terminate-running-process "$SIM" com.twanlass.rocketrides.native \
    -station "$dir" -still "$dir/app.png" $STILL_ARGS 2>&1 | grep -E "\[native\] (still|load)" || true
  [ -f "$dir/app.png" ] || echo "$name: no still (the app failed; run it with --console-pty to see why)"
done
