#!/bin/sh
# The 2017 Apple TV's compiled pipelines (docs/native.md, "The first launch on the 2017 Apple TV").
# In git as Data/a10x.binarchive.tar.xz (45 MB packs to 1.4), with Data/a10x.sums beside it: the
# archive's SHA-256, and those of the shader sources and of the default.metallib it was harvested from.
#
#   tools/a10x.sh pack <a10x.binarchive> <default.metallib>   after a harvest: writes both files
#   tools/a10x.sh verify                                      unpacks and checks the SHA-256
#   tools/a10x.sh bundle <out> [default.metallib]             verify, copy the packed file to <out>, warn if stale
#
# The app carries it packed and unpacks it on its first launch (Renderer.swift, unpackArchive): bare it
# is a Mach-O, and the codesign of an export takes it for code and fails. That reader wants what `pack`
# writes: one ustar header, then the file.
#
# A wrong SHA-256 is an error. A stale archive is a warning: the game compiles what it misses.
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
packed="$here/Data/a10x.binarchive.tar.xz"
sums="$here/Data/a10x.sums"

sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
want() { sed -n "s/^$1 //p" "$sums"; }
# Every shader source under Render/, by name order, so a new file counts too.
sources() { (cd "$here/RocketRides" && find Render -name '*.metal' -o -name '*.h' | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256 | cut -d' ' -f1); }
fail() { echo "error: $*" >&2; exit 1; }

unpack() {
  [ -s "$packed" ] || fail "Data/a10x.binarchive.tar.xz is missing"
  [ -s "$sums" ] || fail "Data/a10x.sums is missing"
  tar -xJOf "$packed" a10x.binarchive > "$1" || fail "Data/a10x.binarchive.tar.xz does not unpack"
  got=$(sha "$1")
  [ "$got" = "$(want archive)" ] || { rm -f "$1"; fail "a10x.binarchive is $got, not the $(want archive) of Data/a10x.sums"; }
}

case "${1:-}" in
  pack)
    [ -s "${2:-}" ] && [ -s "${3:-}" ] || fail "usage: a10x.sh pack <a10x.binarchive> <default.metallib>"
    dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
    cp "$2" "$dir/a10x.binarchive"
    # Nobody's name or clock in the tar.
    touch -t 202601010000 "$dir/a10x.binarchive"
    tar --uid 0 --gid 0 --uname '' --gname '' --no-xattrs --no-mac-metadata --format ustar -cJf "$packed" -C "$dir" a10x.binarchive
    printf 'archive %s\nsources %s\nmetallib %s\nxcode %s\n' "$(sha "$2")" "$(sources)" "$(sha "$3")" \
      "$(xcodebuild -version | tr '\n' ' ' | sed 's/ $//')" > "$sums"
    cat "$sums" ;;
  verify)
    out=$(mktemp); trap 'rm -f "$out"' EXIT
    unpack "$out"; echo "a10x archive ok: $(want archive)" ;;
  bundle)
    [ -n "${2:-}" ] || fail "usage: a10x.sh bundle <out> [default.metallib]"
    out=$(mktemp); trap 'rm -f "$out"' EXIT
    unpack "$out"; cp "$packed" "$2"
    if [ "$(sources)" != "$(want sources)" ]; then
      echo "warning: STALE a10x.binarchive: the shaders under Render/ changed since it was harvested, so a 2017 Apple TV compiles for up to two minutes on its first launch. Harvest again (docs/native.md, \"The first launch on the 2017 Apple TV\")"
    elif [ -n "${3:-}" ] && [ -s "$3" ] && [ "$(sha "$3")" != "$(want metallib)" ]; then
      echo "warning: a10x.binarchive was harvested from another default.metallib (built with $(want xcode); this is $(xcodebuild -version 2>/dev/null | tr '\n' ' ')): a 2017 Apple TV may compile on its first launch"
    else
      echo "a10x archive matches the shaders"
    fi ;;
  *) fail "usage: a10x.sh pack|verify|bundle" ;;
esac
