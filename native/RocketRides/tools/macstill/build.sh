#!/bin/zsh
# Builds tools/macstill (main.swift says what it is) into build/macstill/: the app's Swift minus
# its UIKit views, the shaders compiled for the Mac, and the bundle's data beside the binary
# (Bundle.main of a command-line tool is its own folder).
cd "$(dirname "$0")/../.."
OUT=build/macstill
mkdir -p $OUT/air
for f in RocketRides/Render/Shaders.metal RocketRides/Render/Splash.metal RocketRides/Render/Print.metal RocketRides/Render/GarageFocus.metal RocketRides/Render/Weather/*.metal; do
  xcrun -sdk macosx metal -c $f -o $OUT/air/${f:t:r}.air || exit 1
done
xcrun -sdk macosx metallib $OUT/air/*.air -o $OUT/default.metallib || exit 1
for f in Data/*; do ln -sf $PWD/$f $OUT/; done
rm -f $OUT/still   # or a failed compile would report the last build as this one
swiftc -O -o $OUT/still RocketRides/Sim/*.swift RocketRides/Game/*.swift RocketRides/Render/*.swift \
  RocketRides/UI/SettingsStore.swift tools/macstill/main.swift 2>&1 | grep error: | sort -u
[ -x $OUT/still ] && echo "built $OUT/still"
