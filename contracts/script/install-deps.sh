#!/usr/bin/env bash
# Installs the contracts' pinned dependencies into ./dependencies (gitignored).
# Each one is checked against its exact commit, so a moved tag can't slip
# different code in. Run from contracts/: bash script/install-deps.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dependencies

fetch() { # name repo tag commit
  local dir="dependencies/$1"
  if [ ! -d "$dir" ]; then
    git clone -q --depth 1 --branch "$3" "$2" "$dir"
  fi
  local got
  got="$(git -C "$dir" rev-parse HEAD)"
  if [ "$got" != "$4" ]; then
    echo "✗ $1 is at $got, expected $4" >&2
    exit 1
  fi
  echo "✓ $1 $3"
}

fetch openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts.git v5.4.0 c64a1edb67b6e3f4a15cca8909c9482ad33a02b0
fetch forge-std https://github.com/foundry-rs/forge-std.git v1.17.0 f3dae6e6ee381f25eb6a246f7da9b85c91a68219
