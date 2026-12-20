#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
version=$(node -p 'require("./extension/manifest.json").version')
archive="SessionKeeper-$version.zip"
# Build a fresh archive so renamed or removed files never linger.
tempdir=$(mktemp -d "./dist/build.XXXXXXXX")
trap 'rmdir "$tempdir"' EXIT
(cd extension && zip -q -X "../$tempdir/$archive" manifest.json *.js *.css *.html icons/*.png)
mv "$tempdir/$archive" "dist/$archive"
printf 'Created dist/%s\n' "$archive"
