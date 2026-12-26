#!/bin/sh
# Builds the stand-ins for Apple's modules to /tmp/swx: `simd`, and the little of UIKit, QuartzCore and
# CoreGraphics that Game/ names. Run get-swift.py first, and put /opt/swiftroot/usr/bin on PATH.
set -e
mkdir -p /tmp/swx && cp "$(dirname "$0")/simd.swift" /tmp/swx/ && cd /tmp/swx
printf '%s\n' '@_exported import Foundation' 'public final class CGImage {}' > CoreGraphics.swift
printf '%s\n' '@_exported import Foundation' 'public func CACurrentMediaTime() -> Double { 0 }' 'open class CAMetalLayer {}' > QuartzCore.swift
printf '%s\n' '@_exported import Foundation' 'public enum UIAccessibility { public static var isReduceMotionEnabled: Bool { false } }' > UIKit.swift
for m in simd CoreGraphics QuartzCore UIKit; do
  /opt/swiftroot/usr/bin/swiftc -O -emit-module -emit-library -static -module-name $m $m.swift -o lib$m.a
done
