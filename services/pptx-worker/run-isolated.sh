#!/usr/bin/env bash
# Trusted operator launcher. Never expose image/mode/flags to uploaded data.
# No bind mounts, input filenames, passed credentials or network.
set -euo pipefail
mode="$1"
image="$2"
name="pf-pptx-$mode-$$"
cleanup(){ docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
flags=(--rm --name "$name" --network none --read-only --user 65534:65534
       --cap-drop ALL --security-opt no-new-privileges --pids-limit 32
       --memory 256m --memory-swap 256m --cpus 1
       --ulimit nofile=64:64 --ulimit core=0:0 --ipc none
       --log-driver none -i)
case "$mode" in
  worker) timeout --signal=TERM --kill-after=2s 30s docker run "${flags[@]}" "$image" ;;
  acceptance) timeout --signal=TERM --kill-after=2s 180s docker run "${flags[@]}" --entrypoint python "$image" -I -B /opt/pptx/tests.py ;;
  *) echo "Unsupported trusted launch mode" >&2; exit 64 ;;
esac
