#!/bin/sh
# Builds dist/Cyrus-X.Y.Z-linux-x64.tar.gz (the binary, launcher, icon and installer).
set -eu
cd "$(dirname "$0")/.."
[ "$(uname -m)" = "x86_64" ] || { echo "Package Cyrus on x86_64 Linux." >&2; exit 1; }
[ "${1:-}" = "--skip-build" ] || cargo build --release --locked
version=$(sed -n 's/^version = "\([0-9]*\.[0-9]*\.[0-9]*\)"$/\1/p' Cargo.toml | head -n 1)
[ -n "$version" ] || { echo "Set a stable major.minor.patch version in Cargo.toml." >&2; exit 1; }
name="cyrus-$version-linux-x64"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/$name" dist
install -m 755 target/release/cyrus "$stage/$name/cyrus"
cp desktop/linux/cyrus.desktop desktop/linux/cyrus.svg desktop/linux/install.sh "$stage/$name/"
cp README.md "$stage/$name/README.md"
(cd "$stage/$name" && sha256sum cyrus > SHA256.txt)
tar -C "$stage" -czf "dist/Cyrus-$version-linux-x64.tar.gz" "$name"
echo "dist/Cyrus-$version-linux-x64.tar.gz"
