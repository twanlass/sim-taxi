#!/bin/sh
# Runs the spike's GPU configs on a paired phone, each from a nominal thermal state:
#   native/MetalSpike/tools/runs.sh [device] [config ...]
# A config is "tag:args", e.g. "s3-sh1-60:-scale 3 -shadows 1 -fps 60". Every run is 63 s; the app
# drops the first 3 from its SUMMARY. Output lands in native/MetalSpike/captures/ (git-ignored).
DEVICE=${1:-tdub}; [ $# -gt 0 ] && shift
APP=com.twanlass.rocketrides.metalspike
OUT="$(cd "$(dirname "$0")/.." && pwd)/captures"; mkdir -p "$OUT"
[ $# -eq 0 ] && set -- \
  "s3-sh1-60:-scale 3 -shadows 1 -fps 60" \
  "s3-sh0-60:-scale 3 -shadows 0 -fps 60" \
  "s1.7-sh1-60:-scale 1.7 -shadows 1 -fps 60" \
  "fx1.5-sh1-60:-scale 1.5 -metalfx 1 -shadows 1 -fps 60" \
  "fx1-sh1-60:-scale 1 -metalfx 1 -shadows 1 -fps 60" \
  "s3-sh1-120:-scale 3 -shadows 1 -fps 120"
launch() { xcrun devicectl device process launch --device "$DEVICE" --console --terminate-existing "$APP" -- "$@" 2>&1; }
for c in "$@"; do
  tag=${c%%:*}; args=${c#*:}
  # Cool down: a 3 s probe reports the thermal state; wait until it says nominal (up to 15 min).
  for i in $(seq 1 30); do
    st=$(launch -duration 3 -tag probe | grep -o 'thermal [a-z]*' | tail -1)
    echo "$(date +%T) $tag probe: $st"
    [ "$st" = "thermal nominal" ] && break
    sleep 30
  done
  # shellcheck disable=SC2086
  launch $args -duration 63 -tag "$tag" > "$OUT/$tag.log"
  echo "$(date +%T) $(grep SUMMARY "$OUT/$tag.log" || echo "$tag: no SUMMARY (see $OUT/$tag.log)")"
  sleep 20
done
