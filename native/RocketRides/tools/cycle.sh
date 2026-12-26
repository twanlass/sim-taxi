#!/bin/zsh
# One turn of the look loop (docs/native.md): build for the simulator, optionally recapture the web's
# stations on the Mac's GPU, draw the app's stills, write the parity sheet.
#   native/RocketRides/tools/cycle.sh <rung, default full> [cap] [sheet path]
# Needs the dev server on :5199 (npx vite --port 5199) for `cap`, and the simulator below.
set -e
cd ~/Code/sim-taxi-metal
RUNG=${1:-full}
if [ "$2" = "cap" ]; then NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/stations.mjs --url http://localhost:5199 --look $RUNG --adapter hardware 2>&1 | grep -v "GL Driver\|Dawn\|WebGPU\|^\s*$" | tail -4; fi
(cd native/RocketRides && xcodebuild -project RocketRides.xcodeproj -scheme RocketRides -configuration Release -xcconfig Config/Dev.xcconfig -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -derivedDataPath build/sim CODE_SIGNING_ALLOWED=NO build 2>&1 | grep -E "error:|BUILD FAIL" | head -5)
native/RocketRides/tools/stills.sh B656FF76-6644-46FC-913B-22E81FACDB01 $RUNG
python3 tools/paritysheet.py --look $RUNG --title $RUNG --out ${3:-/tmp/parity-$RUNG.jpg}
