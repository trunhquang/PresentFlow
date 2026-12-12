#!/usr/bin/env bash
# FIX-40: one-time PR25 reproduction on the exact old source. Current
# working tree is never modified; only the diagnostic test is copied.
set -euo pipefail
baseline=ab3daa62cbdb9edf4e1fcdec4098ff506c94588e
repo="$(git rev-parse --show-toplevel)"
out="$1"
mkdir -p "$out"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
git fetch --no-tags --depth=1 origin "$baseline"
test "$(git rev-parse FETCH_HEAD)" = "$baseline"
git archive "$baseline" apps/mobile | tar -x -C "$scratch"
cp "$repo/apps/mobile/test/authoring_overflow_probe_test.dart" "$scratch/apps/mobile/test/"
cd "$scratch/apps/mobile"
flutter pub get --enforce-lockfile > "$out/baseline-deps.log" 2>&1
set +e
flutter test test/authoring_overflow_probe_test.dart --reporter expanded > "$out/baseline-probe.log" 2>&1
code=$?
set -e
cat "$out/baseline-probe.log"
# Expected failure only in baseline. Never use the baseline outcome as a
# replacement for the current head's normal passing widget suite.
test "$code" -eq 1
python3 - "$out" "$baseline" "$code" <<'PY'
import hashlib,json,re,sys
from pathlib import Path
out=Path(sys.argv[1])
log=(out/'baseline-probe.log').read_text()
errors=re.findall(r'PF_AUTHOR_LAYOUT_ERROR viewport=(\d+x\d+) phase=(\S+) (A RenderFlex overflowed[^\r\n]*)',log)
assert errors, 'Expected old RenderFlex overflow was not reproduced'
assert 'relevant error-causing widget' in log.lower(), 'Missing widget diagnostics'
record={'status':'REPRODUCED','baseline':sys.argv[2],'testExit':int(sys.argv[3]),
        'sourceSha256':hashlib.sha256(Path('lib/presentation/authoring.dart').read_bytes()).hexdigest(),
        'probeSha256':hashlib.sha256(Path('test/authoring_overflow_probe_test.dart').read_bytes()).hexdigest(),
        'logSha256':hashlib.sha256((out/'baseline-probe.log').read_bytes()).hexdigest(),
        'observed':[{'viewport':v,'phase':p,'error':e} for v,p,e in errors],
        'scope':'Historical pre-fix diagnostic, not current acceptance'}
(out/'baseline-reproduction.json').write_text(json.dumps(record,indent=2)+'\n')
print('PF_AUTHOR_BASELINE_REPRODUCED',json.dumps(record['observed']))
PY
