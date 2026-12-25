#!/bin/sh
# Builds the `simd` stand-in to /tmp/swx. Run get-swift.py first, and put /opt/swiftroot/usr/bin on PATH.
mkdir -p /tmp/swx && cp "$(dirname "$0")/simd.swift" /tmp/swx/ && cd /tmp/swx && \
  /opt/swiftroot/usr/bin/swiftc -O -emit-module -emit-library -static -module-name simd simd.swift -o libsimd.a
