#!/bin/bash
# Run every browser test against a fresh server each time.
# Needs Node with the playwright package (NODE_PATH) and its Chromium. Usage: scripts/run-e2e.sh [path/to/cyrus]
bin=$(realpath "${1:-target/release/cyrus}")
data=$(mktemp -d)
cd "$(dirname "$0")/.." || exit 1
failed=0
for test in scripts/e2e-*.js; do
  pkill -f "data-dir $data" 2>/dev/null; sleep 1; rm -rf "$data"; mkdir -p "$data"
  [[ $test == *joincode* ]] && export CYRUS_JOIN_CODE=friends-only-1 || unset CYRUS_JOIN_CODE
  "$bin" --data-dir "$data" --no-open >"$data.log" 2>&1 &
  sleep 2
  if timeout 240 node "$test" >"$data.out" 2>&1 && ! grep -q '^FAIL' "$data.out"; then echo "ok   $test"; else echo "FAIL $test"; grep -v '^PASS' "$data.out" | tail -8; failed=1; fi
done
pkill -f "data-dir $data" 2>/dev/null
exit $failed
