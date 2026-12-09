#!/bin/sh
# Run every headless scenario, each in a fresh test session, plus the ring
# geometry tests: gnome/test/all.sh [OUT_DIR] (logs and screenshots go there,
# default a temporary directory). Exit 1 if any failed. MUTTER_ROOT=dir runs
# them on mutter RPMs unpacked there (see headless.sh) instead of the installed one.
T=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$(mktemp -d)}
fail=0
gjs -m "$T/../extension/tests/rings.test.js" || fail=1
gjs -m "$T/../extension/tests/livesnap.test.js" || fail=1
for s in "$T"/scenario-*.sh; do
  name=$(basename "$s" .sh); name=${name#scenario-}
  "$T/headless.sh" start ${MUTTER_ROOT:-} >/dev/null 2>&1; sleep 1
  if "$s" "$OUT" > "$OUT/$name.log" 2>&1; then echo "ok    $name"
  else echo "FAIL  $name (log: $OUT/$name.log)"; fail=1; fi
done
"$T/headless.sh" stop >/dev/null 2>&1
exit $fail
