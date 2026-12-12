#!/usr/bin/env python3
"""CI-only reverse recovery. No adb/emulator restart or application write retries."""
import argparse
from datetime import datetime, timezone
import hashlib
import http.client
import io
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
READINESS_SECONDS = 60
READINESS_ATTEMPTS = 4
MAX_HEALTH_BYTES = 4096
LAYERS = {
    'host-api': (3101, '/readyz', 'api'),
    'host-proxy': (3103, '/readyz', 'api'),
    'host-fixture': (3102, '/healthz', 'fixture'),
    'emulator-api': (3101, '/readyz', 'api'),
    'emulator-fixture': (3102, '/healthz', 'fixture'),
}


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


def health_record(response, expected):
    # Only numeric status and byte counts are reported on failure; never
    # include arbitrary response text, headers, URLs, or credentials.
    status = response.status
    declared = response.length
    if status != 200:
        message = f"HTTP status={status}"
        if status in (502, 503, 504):
            raise TransportError(message)
        raise GuardError(message)
    if declared is not None and declared > MAX_HEALTH_BYTES:
        raise GuardError(f"health body exceeds limit declared={declared}")
    try:
        body = response.read(MAX_HEALTH_BYTES + 1)
    except (OSError, http.client.HTTPException) as e:
        raise TransportError(f"HTTP body read failed status={status} error={type(e).__name__}") from None
    if len(body) > MAX_HEALTH_BYTES:
        raise GuardError("health body exceeds limit")
    if declared is not None and len(body) != declared:
        raise TransportError(f"HTTP truncated body status={status} bytes={len(body)} expected={declared}")
    try:
        value = json.loads(body)
    except (ValueError, UnicodeError):
        raise TransportError(f"HTTP invalid JSON status={status} bytes={len(body)}") from None
    if value != expected:
        raise GuardError(f"HTTP unexpected health identity status={status} bytes={len(body)}")
    return {"httpStatus": status, "body": value, "responseBytes": len(body)}


class _ResponseSocket:
    def __init__(self, raw):
        self.raw = raw

    def makefile(self, *args, **kwargs):
        return io.BytesIO(self.raw)


def parse_probe(raw, expected):
    # Parse bytes using the standard HTTP parser, including Content-Length
    # and chunked bodies; do not strip response bytes or normalize CRLF.
    if isinstance(raw, str):
        raw = raw.encode("utf-8")
    if len(raw) > 16384:
        raise GuardError("raw health response exceeds limit")
    response = http.client.HTTPResponse(_ResponseSocket(raw))
    try:
        try:
            response.begin()
        except (OSError, http.client.HTTPException, ValueError) as e:
            raise TransportError(f"HTTP headers unavailable bytes={len(raw)} error={type(e).__name__}") from None
        return health_record(response, expected)
    finally:
        response.close()


def adb(*args, seconds=5, deadline=None, raw=False):
    if deadline is not None:
        seconds = min(seconds, deadline - time.monotonic())
        if seconds <= 0:
            raise TransportError('command deadline exhausted')
    try:
        r = subprocess.run(["adb", "-s", "emulator-5554", *args],
                           capture_output=True, text=not raw, timeout=seconds)
    except subprocess.TimeoutExpired:
        raise TransportError("adb timeout: " + args[0]) from None
    if r.returncode != 0:
        raise TransportError("adb failed: " + args[0] + " rc=" + str(r.returncode)
                             + " stdout_bytes=" + str(len(r.stdout))
                             + " stderr_bytes=" + str(len(r.stderr)))
    return r.stdout if raw else r.stdout.strip()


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


def host_probe(port, route, expected, deadline):
    seconds = min(5, deadline-time.monotonic())
    if seconds <= 0:
        raise TransportError("host readiness deadline exhausted")
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=seconds)
    try:
        connection.request("GET", route, headers={"Connection": "close"})
        response = connection.getresponse()
        return health_record(response, expected)
    except (OSError, http.client.HTTPException) as e:
        raise TransportError("host HTTP transport error=" + type(e).__name__) from None
    finally:
        connection.close()


def probe(port, route, expected, deadline):
    # A short-lived printf alone may half-close nc's input and cause the
    # TCP proxy to close both sockets before the HTTP response returns.
    # Hold stdin open while the server sends its Connection: close response.
    # No fixture/token endpoint is queried; no arbitrary response is logged.
    cmd = (f"(printf 'GET {route} HTTP/1.1\\r\\nHost: localhost\\r\\n"
           f"Connection: close\\r\\n\\r\\n'; sleep 5) | toybox nc -w 4 127.0.0.1 {port}")
    return parse_probe(adb("shell", "-T", cmd, seconds=9, deadline=deadline, raw=True), expected)


def prove_health(phase, root):
    deadline = time.monotonic() + READINESS_SECONDS
    observations = []
    for attempt in range(1, READINESS_ATTEMPTS+1):
        if time.monotonic() >= deadline:
            break
        verified = {}
        for layer, (port, route, identity) in LAYERS.items():
            try:
                fn = probe if layer.startswith("emulator-") else host_probe
                record = fn(port, route, HEALTH[identity], deadline)
                verified[layer] = record
                observations.append({"attempt": attempt, "layer": layer,
                                     "status": "PASS", **record})
                log(f"PF_ADB_HTTP_LAYER_PASS phase={phase} attempt={attempt} layer={layer} port={port} status={record['httpStatus']} bytes={record['responseBytes']}")
            except (TransportError, GuardError) as e:
                observations.append({"attempt": attempt, "layer": layer,
                                     "status": "FAIL", "reason": str(e)})
                log(f"PF_ADB_HTTP_LAYER_FAIL phase={phase} attempt={attempt} layer={layer} port={port} {e}")
                write_json(root / f"adb-readiness-{phase}.json", observations)
                if isinstance(e, GuardError):
                    raise
                break
            write_json(root / f"adb-readiness-{phase}.json", observations)
        if list(verified) == list(LAYERS):
            return {"attempts": attempt, "layers": verified}
        if attempt < READINESS_ATTEMPTS:
            time.sleep(max(0, min(attempt, deadline-time.monotonic())))
    raise GuardError("bounded layered readiness exhausted: " + phase)


def preflight(root, checkout, profile):
    initial = recover("initial", allow_boot=True)
    before = prove_health("before", root)
    log("PF_ADB_PREFLIGHT_INITIAL: both device HTTP routes verified")
    # Actual negative case, BEFORE any client scenario. Remove only our ports.
    for local in EXPECTED:
        adb("reverse", "--remove", local)
    missing = snapshot()
    if missing:
        raise GuardError("controlled removal did not remove both mappings")
    log("PF_ADB_FAULT_INJECTED: both owned mappings absent before E2E")
    restored = recover("controlled-loss")
    after = prove_health("after", root)
    if not all(restored["repairs"][k] >= 1 for k in EXPECTED):
        raise GuardError("controlled loss did not restore both mappings")
    if snapshot() != EXPECTED:
        raise GuardError("mapping changed after preflight probe")
    result = {"status": "PASS", "checkout": checkout, "profile": profile,
              "initial": initial, "beforeHealth": {"api": before["layers"]["emulator-api"]["body"], "fixture": before["layers"]["emulator-fixture"]["body"]},
              "beforeLayers": before,
              "removedMappings": list(EXPECTED), "observedMissing": missing,
              "restored": restored, "afterHealth": {"api": after["layers"]["emulator-api"]["body"], "fixture": after["layers"]["emulator-fixture"]["body"]},
              "afterLayers": after}
    write_json(root / "adb-preflight.json", result)
    (root / "multi-reverse.txt").write_text("\n".join(k+" "+v for k,v in EXPECTED.items())+"\n")
    log("PF_ADB_PREFLIGHT_PASS: actual reverse loss, restored both, emulator HTTP 200")


def validate_preflight(pre, checkout, profile):
    assert pre["status"] == "PASS" and pre["checkout"] == checkout and pre["profile"] == profile
    assert pre["beforeHealth"] == pre["afterHealth"] == HEALTH
    for key in ("beforeLayers", "afterLayers"):
        phase = pre[key]
        assert 1 <= phase["attempts"] <= READINESS_ATTEMPTS
        assert list(phase["layers"]) == list(LAYERS)
        for layer, (_, _, identity) in LAYERS.items():
            record = phase["layers"][layer]
            assert record["httpStatus"] == 200 and record["body"] == HEALTH[identity]
            assert 0 < record["responseBytes"] <= MAX_HEALTH_BYTES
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
    pre = json.loads(pre_path.read_text())
    for phase in ("before", "after"):
        records = json.loads((root / f"adb-readiness-{phase}.json").read_text())
        final_attempt = pre[phase+"Layers"]["attempts"]
        final = [r for r in records if r["attempt"] == final_attempt]
        assert [r["layer"] for r in final] == list(LAYERS)
        for r in final:
            assert r["status"] == "PASS"
            assert {k:r[k] for k in ("httpStatus", "body", "responseBytes")} == pre[phase+"Layers"]["layers"][r["layer"]]
            assert f"PF_ADB_HTTP_LAYER_PASS phase={phase} attempt={final_attempt} layer={r['layer']}" in logs
        assert all(1 <= r["attempt"] <= final_attempt and r["layer"] in LAYERS for r in records)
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
