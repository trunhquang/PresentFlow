#!/usr/bin/env bash
set -euo pipefail
test "$CI" = true
cd "$GITHUB_WORKSPACE"
docker build --target runtime -t presentflow-pptx-import:ci services/pptx-worker
export PF_PPTX_RUNTIME_IMAGE="$(docker image inspect --format '{{.Id}}' presentflow-pptx-import:ci)"
export PF_PPTX_BROKER_SECRET="$(python3 -c 'import secrets;print(secrets.token_hex(32))')"
echo "::add-mask::$PF_PPTX_BROKER_SECRET"
export PF_PPTX_BROKER_ORIGIN=http://127.0.0.1:3110
export PF_PPTX_BROKER_PORT=3110
export ENABLE_PPTX_IMPORT_API=true
export PF_PPTX_CI_FIXTURE="$RUNNER_TEMP/pf-import-education.pptx"
export PF_PPTX_CI_WORKSHOP="$RUNNER_TEMP/pf-import-workshop.pptx"
python3 -B -c 'import sys;sys.path.insert(0,"services/pptx-worker");from tests import archive,package;sys.stdout.buffer.write(archive(package()))' > "$PF_PPTX_CI_FIXTURE"
python3 -B -c 'import sys;sys.path.insert(0,"services/pptx-worker");from tests import archive,package;sys.stdout.buffer.write(archive(package("workshop")))' > "$PF_PPTX_CI_WORKSHOP"
chmod 600 "$PF_PPTX_CI_FIXTURE" "$PF_PPTX_CI_WORKSHOP"
python3 -B services/pptx-worker/broker.py > "$RUNNER_TEMP/pf-pptx-broker.log" 2>&1 &
broker=$!
for i in $(seq 1 40); do
  kill -0 "$broker"
  if curl -fsS --max-time 1 http://127.0.0.1:3110/healthz >/dev/null 2>&1; then break; fi
  sleep .25
done
curl -fsS --max-time 1 http://127.0.0.1:3110/healthz >/dev/null
for key in PF_PPTX_RUNTIME_IMAGE PF_PPTX_BROKER_SECRET PF_PPTX_BROKER_ORIGIN ENABLE_PPTX_IMPORT_API PF_PPTX_CI_FIXTURE PF_PPTX_CI_WORKSHOP; do
  printf '%s=%s\n' "$key" "${!key}" >> "$GITHUB_ENV"
done
printf 'PF_PPTX_BROKER_PID=%s\n' "$broker" >> "$GITHUB_ENV"
