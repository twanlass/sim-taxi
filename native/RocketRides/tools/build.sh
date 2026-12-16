#!/bin/zsh
# Builds the app for the simulator and installs it (docs/native.md). Prints errors only.
#   native/RocketRides/tools/build.sh [gen]     `gen` regenerates the Xcode project first (new files)
cd "$(dirname "$0")/.."
SIM=957AE975-4FFA-4567-9A2E-936D6C973FA6
[ "$1" = gen ] && xcodegen generate >/dev/null
xcodebuild -project RocketRides.xcodeproj -scheme RocketRides -configuration Release -xcconfig Config/Dev.xcconfig -sdk iphonesimulator \
  -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath build/sim CODE_SIGNING_ALLOWED=NO build 2>&1 \
  | grep -E "error:|warning: unre|BUILD (SUCCEEDED|FAILED)" | sort -u | head -40
xcrun simctl install $SIM build/sim/Build/Products/Release-iphonesimulator/RocketRides.app
