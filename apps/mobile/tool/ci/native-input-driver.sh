#!/usr/bin/env bash
# Host-side Android platform input (no synthetic Flutter input or real tokens).
set -euo pipefail
root="${PF_ANDROID_EVIDENCE:?}"
mkdir -p "$root"
device() { timeout -k 2s 12s adb -s emulator-5554 "$@"; }
wait_marker() {
  local marker="$1" limit="$2" start=$SECONDS
  while (( SECONDS - start < limit )); do
    if device logcat -d -s flutter | grep -F "$marker" >/dev/null; then return 0; fi
    sleep 1
  done
  echo "Missing native marker $marker" >&2
  return 1
}
capture_ime() {
  local n="$1"
  device exec-out screencap -p > "$root/native-ime-$n.png"
  device shell dumpsys input_method | grep -E 'mInputShown=|mShowRequested=|mCurMethodId=|mCurId=|mShowExplicitlyRequested=' > "$root/native-ime-$n-state.txt" || true
}
wait_marker PF_INPUT_NATIVE_READY_1 600
capture_ime 1
device shell input text wrong
echo 'PF_HOST_OS_INPUT_1'
wait_marker PF_INPUT_NATIVE_READY_2 55
capture_ime 2
# Move to the end of the known five-character fixture input, then replace.
device shell input keyevent 123 67 67 67 67 67
device shell input text teacher.test.token
echo 'PF_HOST_OS_INPUT_2'
wait_marker PF_AUTHOR_IME_READY_1 60
capture_ime 3
# The fixture title is exactly 12 characters: Native draft.
device shell input keyevent 123
device shell input keyevent 67 67 67 67 67 67 67 67 67 67 67 67
device shell input text NativeTitle
echo 'PF_HOST_AUTHOR_OS_INPUT_1'
wait_marker PF_AUTHOR_IME_READY_2 55
capture_ime 4
device shell input text NativeBody
echo 'PF_HOST_AUTHOR_OS_INPUT_2'
