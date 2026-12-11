#!/usr/bin/env bash
# Smoke the exact downloaded debug APK before any fixture identities exist.
set -euo pipefail
app=vn.presentflow.presentflow_mobile
out="$PF_ANDROID_EVIDENCE"
mkdir -p "$out"
pid="$(cat "$RUNNER_TEMP/pf-emulator.pid")"
[[ "$pid" =~ ^[0-9]+$ ]]
apk=apps/mobile/apk-evidence/PresentFlow-0.1.0-emulator-debug.apk
logcat_pid=''
host_state() {
  date -u
  ps -p "$pid" -o pid,ppid,stat,etimes,rss,pcpu,comm || true
  free -h
  if test -r /sys/fs/cgroup/memory.events; then cat /sys/fs/cgroup/memory.events; fi
  timeout -k 2s 5s sudo dmesg --color=never 2>/dev/null | grep -Ei 'out of memory|oom-kill|killed process|qemu.*segfault' | tail -n 50 || true
  timeout -k 2s 8s adb devices -l || true
}
cleanup() {
  rc=$?
  trap - EXIT
  if [[ -n "$logcat_pid" ]]; then kill "$logcat_pid" 2>/dev/null || true; fi
  host_state > "$out/smoke-host-after.txt" 2>&1
  tail -n 2500 "$PF_BOOT_EVIDENCE/emulator.log" > "$out/emulator-smoke-tail.log" 2>/dev/null || true
  if (( rc != 0 )); then
    printf 'SMOKE FAILED: exit=%s\n' "$rc" | tee -a "$out/smoke-launch.log"
    timeout -k 2s 10s adb -s emulator-5554 shell dumpsys activity activities > "$out/smoke-activities-failed.txt" 2>&1 || true
    timeout -k 2s 10s adb -s emulator-5554 exec-out screencap -p > "$out/smoke-failure-screen.png" 2>/dev/null || rm -f "$out/smoke-failure-screen.png"
    tail -n 80 "$out/emulator-smoke-tail.log" || true
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 143' TERM
host_state > "$out/smoke-host-before.txt" 2>&1
kill -0 "$pid"
timeout -k 2s 10s adb -s emulator-5554 shell getprop sys.boot_completed | tr -d '\r' | grep -Fx 1
# Record the app/Android logs while the device is still reachable; a final
# logcat alone cannot retrieve them after a QEMU crash.
adb -s emulator-5554 logcat -v threadtime flutter:V AndroidRuntime:V ActivityManager:I ActivityTaskManager:I libc:W DEBUG:I '*:S' > "$out/smoke-live-logcat.txt" 2>&1 &
logcat_pid=$!
timeout -k 5s 120s adb -s emulator-5554 install -r "$apk" | tee "$out/smoke-install.log"
grep -Fxq Success "$out/smoke-install.log"
timeout -k 2s 10s adb -s emulator-5554 shell pm path "$app" | tee "$out/smoke-package.txt"
grep -q '^package:' "$out/smoke-package.txt"
kill -0 "$pid"
# Keep the Android launch-result gate, but allow a software-rendered cold
# start up to 90 seconds. A timeout is still a failed smoke test.
timeout -k 2s 90s adb -s emulator-5554 shell am start -W -n "$app/.MainActivity" | tr -d '\r' | tee "$out/smoke-launch.log"
grep -Eq '^Status: ok[[:space:]]*$' "$out/smoke-launch.log"
sleep 4
kill -0 "$pid"
timeout -k 2s 10s adb -s emulator-5554 shell pidof "$app" | tee "$out/smoke-app-pid.txt"
test -s "$out/smoke-app-pid.txt"
timeout -k 2s 12s adb -s emulator-5554 shell dumpsys activity activities > "$out/smoke-activities.txt"
grep -E '(mResumedActivity|topResumedActivity|ResumedActivity).*vn\.presentflow\.presentflow_mobile/.*MainActivity' "$out/smoke-activities.txt"
timeout -k 2s 20s adb -s emulator-5554 exec-out screencap -p > "$out/00-installed-apk.png"
python3 - "$out/00-installed-apk.png" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
assert p.stat().st_size > 1024 and p.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
PY
timeout -k 2s 10s adb -s emulator-5554 shell am force-stop "$app"
printf 'SMOKE PASS: installed exact APK; Android launch OK, resumed activity and screenshot\n' | tee -a "$out/smoke-launch.log"
