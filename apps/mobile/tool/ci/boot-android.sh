#!/usr/bin/env bash
# Cold boot of a fresh emulator on an isolated GitHub-hosted CI runner.
set -euo pipefail
mkdir -p "$PF_BOOT_EVIDENCE" "$PF_ANDROID_EVIDENCE"
[[ "$PF_EMULATOR_SIZE" =~ ^[0-9]+x[0-9]+$ ]]
[[ "$PF_EMULATOR_DENSITY" =~ ^[0-9]+$ ]]
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$PF_BOOT_EVIDENCE/boot-progress.log"; }
device() { timeout -k 2s 12s adb -s emulator-5554 "$@"; }
on_exit() {
  rc=$?
  trap - EXIT
  if (( rc != 0 )); then
    log "BOOT FAILED: exit=$rc"
    timeout -k 2s 10s adb devices -l >> "$PF_BOOT_EVIDENCE/boot-progress.log" 2>&1 || true
    timeout -k 2s 12s adb -s emulator-5554 logcat -d -t 1500 > "$PF_BOOT_EVIDENCE/boot-logcat.txt" 2>&1 || true
    tail -n 80 "$PF_BOOT_EVIDENCE/emulator.log" 2>/dev/null || true
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

{
  date -u
  uname -a
  id
  free -h
  df -h "$RUNNER_TEMP"
  lsmod | grep '^kvm' || true
  ls -l /dev/kvm
  test -c /dev/kvm
  test -r /dev/kvm
  test -w /dev/kvm
  timeout -k 2s 15s emulator -version
  timeout -k 2s 15s emulator -accel-check
  timeout -k 2s 10s adb version
} 2>&1 | tee "$PF_BOOT_EVIDENCE/kvm.txt"
grep -Eiq 'KVM.*(is installed and usable|is usable)' "$PF_BOOT_EVIDENCE/kvm.txt" || { log "KVM acceleration not confirmed"; exit 1; }
log "KVM acceleration confirmed"
{
  printf 'ANDROID_USER_HOME=%s\nANDROID_AVD_HOME=%s\n' "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"
  ls -la "$ANDROID_AVD_HOME"
  test -s "$ANDROID_AVD_HOME/presentflow_ci.ini"
  test -s "$ANDROID_AVD_HOME/presentflow_ci.avd/config.ini"
  cat "$ANDROID_AVD_HOME/presentflow_ci.ini"
  grep -Fxq "path=$ANDROID_AVD_HOME/presentflow_ci.avd" "$ANDROID_AVD_HOME/presentflow_ci.ini"
  printf 'AVD config verified; enumerating available AVDs\n'
} 2>&1 | tee "$PF_BOOT_EVIDENCE/avd-config.txt"
timeout -k 2s 15s emulator -list-avds > "$PF_BOOT_EVIDENCE/avd-list.txt" 2>&1 || { cat "$PF_BOOT_EVIDENCE/avd-list.txt"; log "AVD enumeration failed"; exit 1; }
cat "$PF_BOOT_EVIDENCE/avd-list.txt"
tr -d '\r' < "$PF_BOOT_EVIDENCE/avd-list.txt" | grep -Fxq presentflow_ci || { log "Configured AVD not enumerated by emulator"; exit 1; }
log "AVD presentflow_ci verified"
timeout -k 2s 20s adb start-server
log "Starting fresh API 35 AVD: KVM required, SwiftShader GLES, Vulkan disabled for CI, 2 cores, 3072 MiB"
nohup emulator -avd presentflow_ci -port 5554 -accel on -no-window \
  -no-audio -no-boot-anim -gpu swiftshader -feature -Vulkan -no-snapshot -wipe-data \
  -cores 2 -memory 3072 -verbose </dev/null > "$PF_BOOT_EVIDENCE/emulator.log" 2>&1 &
pid=$!
printf '%s\n' "$pid" > "$RUNNER_TEMP/pf-emulator.pid"
start=$SECONDS
booted=false
while (( SECONDS - start < 360 )); do
  if ! kill -0 "$pid" 2>/dev/null; then
    log "Emulator process exited before boot"
    exit 1
  fi
  state="$(device get-state 2>/dev/null | tr -d '\r' || true)"
  boot=''
  if [[ "$state" == device ]]; then
    boot="$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  fi
  log "elapsed=$((SECONDS-start))s adb=$state boot=$boot"
  if [[ "$state" == device && "$boot" == 1 ]]; then
    if device shell cmd package path android > "$PF_BOOT_EVIDENCE/package-manager.txt" 2>&1 &&
       grep -q '^package:' "$PF_BOOT_EVIDENCE/package-manager.txt"; then
      booted=true
      break
    fi
  fi
  sleep 5
done
[[ "$booted" == true ]] || { log "Boot deadline exceeded (360s)"; exit 1; }
device shell wm size "$PF_EMULATOR_SIZE"
device shell wm density "$PF_EMULATOR_DENSITY"
device shell settings put global window_animation_scale 0
device shell settings put global transition_animation_scale 0
device shell settings put global animator_duration_scale 0
device shell settings put secure show_ime_with_hard_keyboard 1
device shell input keyevent 82
device reverse tcp:3101 tcp:3101
device reverse tcp:3102 tcp:3102
{
  date -u
  device shell getprop ro.build.version.release
  device shell getprop ro.build.version.sdk
  device shell getprop ro.product.cpu.abi
  device shell wm size
  device shell wm density
  device reverse --list
  flutter --version
} | tr -d '\r' | tee "$PF_BOOT_EVIDENCE/device.txt"
grep -Fxq 35 "$PF_BOOT_EVIDENCE/device.txt"
grep -Fxq x86_64 "$PF_BOOT_EVIDENCE/device.txt"
grep -Fxq "Override size: $PF_EMULATOR_SIZE" "$PF_BOOT_EVIDENCE/device.txt" || { log "Display size mismatch: expected $PF_EMULATOR_SIZE"; exit 1; }
grep -Fxq "Override density: $PF_EMULATOR_DENSITY" "$PF_BOOT_EVIDENCE/device.txt" || { log "Display density mismatch: expected $PF_EMULATOR_DENSITY"; exit 1; }
log "Display profile confirmed: $PF_EMULATOR_SIZE at $PF_EMULATOR_DENSITY dpi"
device logcat -d -t 1500 > "$PF_BOOT_EVIDENCE/boot-logcat.txt" 2>&1 || true
device exec-out screencap -p > "$PF_BOOT_EVIDENCE/boot-screen.png" || true
device logcat -c
cp "$PF_BOOT_EVIDENCE/device.txt" "$PF_ANDROID_EVIDENCE/device.txt"
log "BOOT PASS in $((SECONDS-start))s; package manager and reverse ports ready"
