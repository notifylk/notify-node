#!/usr/bin/env bash
# Packs the package as npm would publish it, installs the tarball into a scratch app and
# imports it by name there.
#
#   scripts/smoke.sh [node|bun|deno]...    (default: node)
#
# Run `pnpm build` first.
set -euo pipefail

cd "$(dirname "$0")/.."
rm -rf .smoke
mkdir -p .smoke/app
pnpm pack --pack-destination .smoke >/dev/null
tarball="$(cd .smoke && ls notifylk-sdk-*.tgz)"
cp smoke/esm.mjs smoke/cjs.cjs smoke/types.ts smoke/tsconfig.json .smoke/app/
tsc="$(pwd)/node_modules/.bin/tsc"

cd .smoke/app
echo '{ "name": "notifylk-smoke", "private": true }' > package.json
npm install --no-audit --no-fund --no-package-lock --loglevel=error "../${tarball}"

for runtime in "${@:-node}"; do
  case "$runtime" in
    # The declarations as a consumer sees them: fails if a type-only export became a value.
    node) node esm.mjs && node cjs.cjs && "$tsc" -p tsconfig.json && echo 'Types OK' ;;
    bun) bun esm.mjs && bun cjs.cjs ;;
    deno) deno run esm.mjs ;;
    *) echo "Unknown runtime: $runtime" >&2; exit 1 ;;
  esac
done
