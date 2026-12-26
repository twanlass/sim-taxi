#!/bin/sh
# Xcode Cloud runs this after xcodebuild. Exiting non-zero fails the build, so nothing reaches
# TestFlight. Only an archive has a .app to look at: it has to carry the TestFlight identity, Game
# Center, and the baked data and audio the app reads at launch (docs/native.md, "TestFlight").
set -eu

[ -n "${CI_ARCHIVE_PATH:-}" ] || exit 0

app="$CI_ARCHIVE_PATH/Products/Applications/RocketRides.app"
fail() { echo "error: $*" >&2; exit 1; }

[ -d "$app" ] || fail "$app is missing"
id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
[ "$id" = "com.twanlass.rocketrides" ] || fail "bundle id is $id, not com.twanlass.rocketrides: was Config/Dev.xcconfig passed?"
for f in city.bin kit.bin sim.json fares.json story.json reels.json; do
  [ -s "$app/$f" ] || fail "$f is not in the app"
done
[ -f "$app/audio/mix.json" ] || fail "audio/ is not in the app as a folder"
# The Apple TV's app has the same name and id; what it alone carries is the 2017 model's pipelines.
platform=$(/usr/libexec/PlistBuddy -c 'Print :DTPlatformName' "$app/Info.plist" 2>/dev/null || echo unknown)
if [ "${CI_PRODUCT_PLATFORM:-}" = "tvOS" ] && [ "$platform" != "appletvos" ]; then
  fail "an Apple TV action archived a $platform app: is its scheme RocketRidesTV?"
fi
if [ "$platform" = "appletvos" ]; then
  [ -s "$app/a10x.pipelines" ] || fail "a10x.pipelines is not in the Apple TV app"
  # Unpacked it is a Mach-O, and the export's codesign refuses it after a green archive (build 537).
  [ ! -e "$app/a10x.binarchive" ] || fail "a10x.binarchive is in the Apple TV app unpacked: it cannot be signed for export"
  [ -s "$app/Assets.car" ] || fail "the Apple TV app has no icon (Assets.car)"
fi
if codesign -d --entitlements :- "$app" 2>/dev/null | grep -q "com.apple.developer.game-center"; then
  echo "game center entitlement: on"
else
  echo "warning: no Game Center entitlement in the signature (expected on a signed archive)"
fi
echo "native archive ok ($platform): $id $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist") ($(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Info.plist"))"
