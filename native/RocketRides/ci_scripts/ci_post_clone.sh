#!/bin/sh
# Xcode Cloud runs this after cloning and before xcodebuild, for the workflow that archives
# native/RocketRides/RocketRides.xcodeproj (docs/native.md, "TestFlight"). The web shell's workflow
# has its own scripts beside ios/SimTaxi.xcodeproj; Xcode Cloud only runs the ones beside the
# project it builds.
#
# No Node and no bake here: the project and the baked data (Data/) are committed, because the bake
# drives the web game in a headless browser that an Xcode Cloud image cannot be relied on to run.
# The identity needs nothing either: the project's own (Config/Base.xcconfig) is the App Store's.
# What this does is check the inputs are all there, so a clone missing one fails here, by name,
# instead of shipping an app that dies at launch.
set -eu

step() { echo "ci_post_clone: $*"; }

root="${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "$0")/../../.." && pwd)}"
app="$root/native/RocketRides"

step "baked data"
for f in city.bin kit.bin sim.json world.json game.json people.json ambient.json fares.json \
         opening.json street.json story.json reels.json; do
  if [ ! -s "$app/Data/$f" ]; then
    echo "error: native/RocketRides/Data/$f is missing or empty" >&2
    exit 1
  fi
done
# A Git LFS pointer is a few hundred bytes of text; the real kit is tens of megabytes.
if [ "$(wc -c < "$app/Data/kit.bin")" -lt 1000000 ]; then
  echo "error: native/RocketRides/Data/kit.bin is too small to be the baked kit" >&2
  exit 1
fi
if [ ! -f "$root/assets/audio/mix.json" ]; then
  echo "error: assets/audio/ (bundled by reference) is missing" >&2
  exit 1
fi
# The Apple TV build carries the 2017 model's compiled pipelines, packed in git: a file that does not
# unpack to its committed SHA-256 stops here. Only for that build (Apple: CI_PRODUCT_PLATFORM is the
# current action's platform).
if [ "${CI_PRODUCT_PLATFORM:-}" = "tvOS" ]; then
  step "a10x pipelines"
  "$app/tools/a10x.sh" verify
fi
step "done"
