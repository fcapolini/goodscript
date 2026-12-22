#!/bin/sh
# Publish every package to npm.
#
# Builds and tests once up front, then publishes without re-running each
# package's prepublishOnly (which would build and test five times over).
# The publishes themselves then follow each other quickly, so a single 2FA
# approval ("skip two-factor authentication for the next 5 minutes") can cover
# all of them.
#
# Usage: ./publish.sh [--dry-run]
#   --dry-run  go through everything except actually publishing

set -e
cd "$(dirname "$0")"

pnpm build
pnpm test

# The stdlib packages first, the compiler last
for p in stdlib/core stdlib/io stdlib/json stdlib/http compiler; do
  echo "=== Publishing $p"
  (cd "$p" && pnpm publish --access public --no-git-checks --ignore-scripts "$@")
done
