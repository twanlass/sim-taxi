#!/bin/sh
# tools/faretrace on Linux: the fare loop and what it needs, without the files that want the renderer.
# Run get-swift.py and env.sh first. Then as docs/native.md says, from native/RocketRides.
cd "$(dirname "$0")/../.." && mkdir -p build/fares && PATH=/opt/swiftroot/usr/bin:$PATH \
swiftc -O -j4 -I /tmp/swx -L /tmp/swx -lsimd -o build/fares/faretrace $(cat tools/linux/faretrace.files) tools/faretrace/main.swift
