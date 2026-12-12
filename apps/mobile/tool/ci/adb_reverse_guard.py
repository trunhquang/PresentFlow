#!/usr/bin/env python3
"""CI-only reverse recovery. No adb/emulator restart or application write retries."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

EXPECTED = {"tcp:3101": "tcp:3103", "tcp:3102": "tcp:3102"}
HEALTH = {"api": {"status": "ready"},
          "fixture": {"status": "ok", "service": "presentflow-ci-handoff"}}
MAX_INCIDENTS = 3
MAX_ATTEMPTS = 8
RECOVERY_SECONDS = 35


class TransportError(Exception):
    pass


class GuardError(Exception):
    pass


def log(message):
    print(datetime.now(timezone.utc).isoformat(), message, flush=True)


def write_json(path, value):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, indent=2) + "\n")
    tmp.replace(path)


def parse_reverse(raw):
    result = {}
    for line in raw.splitlines():
        fields = line.split()
        if len(fields) < 2:
            continue
        local, target = fields[-2:]
        if local not in EXPECTED:
            continue
        if local in result:
            raise GuardError("duplicate owned reverse mapping")
        result[local] = target
    return result


def repair_plan(mappings, allow_boot=False):
    needed = []
    for local, target in EXPECTED.items():
        actual = mappings.get(local)
        if actual == target:
            continue
        if actual is not None and not (allow_boot and local == "tcp:3101" and actual == "tcp:3101"):
            raise GuardError("unexpected owned reverse target: " + local)
        needed.append((local, target))
    return needed


def parse_probe(raw, expected):
    headers, sep, body = raw.replace("\r\n", "\n").partition("\n\n")
    if not sep or not re.match(r"^HTTP/1\.[01] 200(?: |$)", headers.split("\n")[0]):
        raise TransportError("device HTTP probe not 200")
    try:
        value = json.loads(body)
    except ValueError:
        raise TransportError("device HTTP probe invalid JSON") from None
    if value != expected:
        raise GuardError("device HTTP probe unexpected service identity")
    return value


def adb(*args, seconds=5, deadline=None):
    if deadline is not None:
        seconds = min(seconds, deadline - time.monotonic())
        if seconds <= 0:
            raise TransportError('recovery deadline exhausted')
    try:
        r = subprocess.run(["adb", "-s", "emulator-5554", *args],
                           capture_output=True, text=True, timeout=seconds)
    except subprocess.TimeoutExpired:
        raise TransportError("adb timeout: " + args[0]) from None
    if r.returncode != 0:
        raise TransportError("adb failed: " + args[0] + " rc=" + str(r.returncode))
    return r.stdout.strip()


def snapshot(deadline=None):
    if adb("get-state", deadline=deadline) != "device":
        raise TransportError("adb device not online")
    return parse_reverse(adb("reverse", "--list", deadline=deadline))


def recover(reason, allow_boot=False):
    deadline = time.monotonic() + RECOVERY_SECONDS
    repaired = dict.fromkeys(EXPECTED, 0)
    attempts = 0
    while time.monotonic() < deadline and attempts < MAX_ATTEMPTS:
        attempts += 1
        try:
            actual = snapshot(deadline)
            for local, target in repair_plan(actual, allow_boot):
                if local in actual:
                    adb("reverse", local, target, deadline=deadline)
                else:
                    adb("reverse", "--no-rebind", local, target, deadline=deadline)
                repaired[local] += 1
                log(f"PF_ADB_REVERSE_RESTORED reason={reason} {local} {target}")
            confirmed = snapshot(deadline)
            if confirmed == EXPECTED:
                return {"attempts": attempts, "repairs": repaired, "mappings": confirmed}
            repair_plan(confirmed, allow_boot)
        except TransportError as e:
            log(f"PF_ADB_RECOVERY_WAIT reason={reason} attempt={attempts} {e}")
        time.sleep(max(0, min(1, deadline-time.monotonic())))
    raise GuardError("bounded ADB recovery exhausted: " + reason)


def probe(port, route, expected):
    # Only fixed, credential-free health routes; never log response bytes.
    cmd = (f"printf 'GET {route} HTTP/1.1\\r\\nHost: localhost\\r\\n"
           f"Connection: close\\r\\n\\r\\n' | toybox nc -w 4 127.0.0.1 {port}")
    return parse_probe(adb("shell", cmd, seconds=8), expected)


def prove_health():
    return {"api": probe(3101, "/readyz", HEALTH["api"]),
            "fixture": probe(3102, "/healthz", HEALTH["fixture"])}


def preflight(root, checkout, profile):
    initial = recover("initial", allow_boot=True)
    before = prove_health()
    log("PF_ADB_PREFLIGHT_INITIAL: both device HTTP routes verified")
    # Actual negative case, BEFORE any client scenario. Remove only our ports.
    for local in EXPECTED:
        adb("reverse", "--remove", local)
    missing = snapshot()
    if missing:
        raise GuardError("controlled removal did not remove both mappings")
    log("PF_ADB_FAULT_INJECTED: both owned mappings absent before E2E")
    restored = recover("controlled-loss")
    after = prove_health()
    if not all(restored["repairs"][k] >= 1 for k in EXPECTED):
        raise GuardError("controlled loss did not restore both mappings")
    if snapshot() != EXPECTED:
        raise GuardError("mapping changed after preflight probe")
    result = {"status": "PASS", "checkout": checkout, "profile": profile,
              "initial": initial, "beforeHealth": before,
              "removedMappings": list(EXPECTED), "observedMissing": missing,
              "restored": restored, "afterHealth": after}
    write_json(root / "adb-preflight.json", result)
    (root / "multi-reverse.txt").write_text("\n".join(k+" "+v for k,v in EXPECTED.items())+"\n")
    log("PF_ADB_PREFLIGHT_PASS: actual reverse loss, restored both, emulator HTTP 200")


def validate_preflight(pre, checkout, profile):
    assert pre["status"] == "PASS" and pre["checkout"] == checkout and pre["profile"] == profile
    assert pre["beforeHealth"] == pre["afterHealth"] == HEALTH
    assert pre["removedMappings"] == list(EXPECTED) and pre["observedMissing"] == {}
    for phase in ("initial", "restored"):
        assert pre[phase]["mappings"] == EXPECTED
        assert 1 <= pre[phase]["attempts"] <= MAX_ATTEMPTS
        assert set(pre[phase]["repairs"]) == set(EXPECTED)
        assert all(0 <= n <= MAX_ATTEMPTS for n in pre[phase]["repairs"].values())
    assert all(pre["restored"]["repairs"][k] >= 1 for k in EXPECTED)


def watch(root, checkout, profile, ready, stop):
    pre_path = root / "adb-preflight.json"
    validate_preflight(json.loads(pre_path.read_text()), checkout, profile)
    deadline = time.monotonic() + 22 * 60
    incidents, polls = [], 0
    # Mapping-only: never probe or enable the proxy during intentional offline.
    while time.monotonic() < deadline:
        polls += 1
        reason = None
        try:
            if repair_plan(snapshot()):
                reason = "mapping-lost"
        except TransportError as e:
            reason = "device-unavailable"
            log(f"PF_ADB_WATCH_TRANSIENT: {e}")
        if reason:
            if len(incidents) >= MAX_INCIDENTS:
                raise GuardError("watch recovery incident budget exhausted")
            log(f"PF_ADB_WATCH_RECOVERY: incident={len(incidents)+1} reason={reason}")
            incidents.append({"reason": reason, **recover(reason)})
            write_json(root / "adb-watch-progress.json", {"polls": polls, "incidents": incidents})
        if not ready.exists():
            ready.write_text("ready\n")
        if stop.exists():
            final = snapshot()
            if final != EXPECTED:
                raise GuardError("final reverse mappings not intact")
            result = {"status": "PASS", "checkout": checkout, "profile": profile,
                      "preflightSha256": hashlib.sha256(pre_path.read_bytes()).hexdigest(),
                      "polls": polls, "incidentBudget": MAX_INCIDENTS,
                      "incidents": incidents, "finalMappings": final,
                      "mappingOnlyDuringE2E": True, "driverRetried": False}
            write_json(root / "adb-transport-acceptance.json", result)
            log(f"PF_ADB_WATCH_PASS: polls={polls} incidents={len(incidents)} both mappings verified")
            return
        time.sleep(2)
    raise GuardError("watch deadline exceeded without stop")


def validate_transport(root, checkout, profile):
    pre_path = root / "adb-preflight.json"
    path = root / "adb-transport-acceptance.json"
    validate_preflight(json.loads(pre_path.read_text()), checkout, profile)
    value = json.loads(path.read_text())
    assert value["status"] == "PASS" and value["checkout"] == checkout and value["profile"] == profile
    assert value["preflightSha256"] == hashlib.sha256(pre_path.read_bytes()).hexdigest()
    assert value["polls"] >= 1 and value["incidentBudget"] == MAX_INCIDENTS
    assert value["finalMappings"] == EXPECTED
    assert value["mappingOnlyDuringE2E"] is True and value["driverRetried"] is False
    assert len(value["incidents"]) <= MAX_INCIDENTS
    for inc in value["incidents"]:
        assert inc["reason"] in ("mapping-lost", "device-unavailable")
        assert inc["mappings"] == EXPECTED and 1 <= inc["attempts"] <= MAX_ATTEMPTS
        assert set(inc["repairs"]) == set(EXPECTED)
        assert all(0 <= n <= MAX_ATTEMPTS for n in inc["repairs"].values())
    logs = (root / "adb-transport.log").read_text()
    assert "PF_ADB_FAULT_INJECTED:" in logs and "PF_ADB_PREFLIGHT_PASS:" in logs
    assert "PF_ADB_WATCH_PASS:" in logs and "PF_ADB_GUARD_FAIL:" not in logs
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    if os.environ.get("CI") != "true" or os.environ.get("PF_MULTI_CLIENT") != "true":
        raise GuardError("disposable multi-client CI only")
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("preflight", "watch"))
    parser.add_argument("--ready")
    parser.add_argument("--stop")
    args = parser.parse_args()
    root = Path(os.environ["PF_ANDROID_EVIDENCE"])
    root.mkdir(parents=True, exist_ok=True)
    checkout, profile = os.environ["PF_CHECKOUT_SHA"], os.environ["PF_DEVICE_PROFILE"]
    if not re.fullmatch(r"[0-9a-f]{40}", checkout) or profile not in ("phone", "tablet"):
        raise GuardError("invalid checkout/profile")
    if args.mode == "preflight":
        preflight(root, checkout, profile)
    else:
        if not args.ready or not args.stop:
            raise GuardError("watch requires explicit ready and stop paths")
        watch(root, checkout, profile, Path(args.ready), Path(args.stop))


if __name__ == "__main__":
    try:
        main()
    except (TransportError, GuardError) as e:
        log("PF_ADB_GUARD_FAIL: " + str(e))
        raise SystemExit(1) from None
