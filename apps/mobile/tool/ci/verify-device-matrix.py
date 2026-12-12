#!/usr/bin/env python3
"""Cross-check both real Android acceptance bundles from the same CI checkout."""
import hashlib
import json
import os
from pathlib import Path
import struct
import sys
import zlib
import re
from adb_reverse_guard import validate_transport

root = Path(sys.argv[1])
commit = os.environ["PF_CHECKOUT_SHA"]
names = [
    "00-installed-apk.png", "01-native-entry.png", "02-native-workspace.png",
    "03-education-presenter.png", "04-education-late-join.png",
    "05-independent-review.png", "06-education-note-saved.png",
    "07-workshop-presenter.png", "08-workshop-released-text.png",
    "09-workshop-private-review.png", "10-workshop-ended.png",
]
diagnostic_names = [
    "diagnostic-workshop-resource-open.png",
    "diagnostic-workshop-resource-closed.png",
]

def verify_png(path, entry):
    data = path.read_bytes()
    assert len(data) == entry["bytes"] and len(data) > 1024, path
    assert hashlib.sha256(data).hexdigest() == entry["sha256"], path
    assert data[:8] == bytes.fromhex("89504e470d0a1a0a"), path
    assert data[12:16] == b"IHDR", path
    width, height = struct.unpack_from(">II", data, 16)
    assert width == entry["width"] and height == entry["height"], path
    assert min(width, height) >= 300, path
    # Validate chunk structure and CRCs, not just file signatures or names.
    cursor, seen_idat, seen_iend = 8, False, False
    while cursor < len(data):
        assert cursor + 12 <= len(data), path
        length, kind = struct.unpack_from(">I4s", data, cursor)
        end = cursor + 12 + length
        assert end <= len(data), path
        crc = struct.unpack_from(">I", data, end - 4)[0]
        assert zlib.crc32(data[cursor+4:end-4]) & 0xffffffff == crc, path
        if kind == b"IDAT":
            seen_idat = True
        if kind == b"IEND":
            assert length == 0 and end == len(data), path
            seen_iend = True
        cursor = end
    assert seen_idat and seen_iend, path

profiles = []
for profile in ("phone", "tablet"):
    directory = root / profile
    manifest_path = directory / "acceptance.json"
    manifest = json.loads(manifest_path.read_text())
    assert manifest["status"] == "PASS" and manifest["profile"] == profile
    assert manifest["commit"] == commit, "stale or different checkout"
    assert manifest["device_type"] == "Android emulator, not physical"
    assert manifest["backend"] == "disposable Fastify/PostgreSQL/Socket.IO"
    screenshots = manifest["screenshots"]
    diagnostics = manifest["resource_diagnostics"]
    assert [s["file"] for s in screenshots] == names
    assert [s["file"] for s in diagnostics] == diagnostic_names
    assert len({s["sha256"] for s in screenshots[1:]}) == len(screenshots) - 1
    assert diagnostics[0]["sha256"] != diagnostics[1]["sha256"]
    for entry in screenshots + diagnostics:
        verify_png(directory / entry["file"], entry)
    assert (directory / "integration.ok").read_text().strip() == "flutter drive exited 0"
    log = (directory / "flutter-drive.log").read_text(errors="replace")
    assert "PF_DEVICE_PASS: education and product workshop real native UI" in log
    assert "PF_DEVICE_CHECK: presenter resources expanded collapsed and reopened" in log
    multi_path = directory / "multi-client-acceptance.json"
    multi = json.loads(multi_path.read_text())
    assert multi["status"] == "PASS" and multi["checkout"] == commit and multi["profile"] == profile
    assert multi["cases"] == [f"MC-{i:02}" for i in range(1,10)]
    assert multi["rooms"] == 2 and multi["nativeClient"] == 1 and multi["webParticipantContexts"] == 4
    assert multi["nativeInterruptedSockets"] > 0 and multi["nativeNewTcpConnections"] > 0
    assert multi["webReconnected"] is True and multi["offlineDraftVersion"] == 2
    assert multi["missedSequences"] == {"education":[2,3,4],"workshop":[2,3]}
    assert "PF_MULTI_NATIVE_PASS:" in log
    assert "PF_MULTI_WEB_PASS:" in (directory / "multi-web.log").read_text(errors="replace")
    assert len(multi["nativeScreenshots"]) == len(multi["webScreenshots"]) == 6
    for prefix, entries in (("multi-native-",multi["nativeScreenshots"]),("multi-web-",multi["webScreenshots"])):
        for i, entry in enumerate(entries,1):
            assert entry["file"].startswith(prefix+f"{i:02}-") and "/" not in entry["file"]
            verify_png(directory / entry["file"],entry)
    assert len({x["sha256"] for x in multi["nativeScreenshots"]+multi["webScreenshots"]}) == 12
    transport_sha = validate_transport(directory, commit, profile)
    assert manifest["adb_transport_manifest_sha256"] == transport_sha
    attempts = re.findall(r"PF_DEVICE_FIXTURE_ATTEMPT: ([1-4])/4", log)
    assert attempts == [str(i) for i in range(1,len(attempts)+1)] and 1 <= len(attempts) <= 4
    assert manifest["fixture_attempts"] == len(attempts)
    assert "PF_DEVICE_FIXTURE: HTTP 200 from disposable loopback handoff" in log
    author_path = directory / "native-authoring-acceptance.json"
    author = json.loads(author_path.read_text())
    author_sha = hashlib.sha256(author_path.read_bytes()).hexdigest()
    assert manifest["native_authoring_manifest_sha256"] == author_sha
    assert author["status"] == "PASS" and author["checkout"] == commit and author["profile"] == profile
    assert author["cases"] == [f"FE-{i:02}" for i in range(1,9)]
    assert all(author[k] is True for k in ("realBackend","tcpLoss","pinnedRevision"))
    author_names = ["01-catalog","02-empty","03-manual","04-preview","05-conflict","06-offline","07-recovered","08-approved","09-clone","10-education"]
    assert [s["file"] for s in author["screenshots"]] == ["author-native-"+n+".png" for n in author_names]
    assert len({s["sha256"] for s in author["screenshots"]}) == 10
    for entry in author["screenshots"]:
        verify_png(directory / entry["file"],entry)
    assert re.findall(r"PF_NATIVE_AUTHOR_CASE_PASS (FE-\d\d)",log) == author["cases"]
    assert "PF_NATIVE_AUTHORING_PASS:" in log
    assert "PF_NATIVE_AUTHOR_PROXY_PASS" in (directory/"multi-web.log").read_text(errors="replace")
    # Isolated IME uses production editor UI with fixture transport, separate
    # from actual API acceptance. Bind both original and new OS-input proofs.
    candidates = list((root / ("input-"+profile)).rglob("input-diagnostic.json"))
    assert len(candidates) == 1
    input_path = candidates[0]
    native_input = json.loads(input_path.read_text())
    assert native_input["status"] == "PASS" and native_input["profile"] == profile and native_input["commit"] == commit
    assert native_input["authoring_ime"] == "PASS"
    assert [s["file"] for s in native_input["screenshots"]] == [f"native-ime-{i}.png" for i in range(1,5)]
    input_log = (input_path.parent / "input-drive.log").read_text(errors="replace")
    host_log = (input_path.parent / "native-host.log").read_text(errors="replace")
    for marker in ("PF_INPUT_NATIVE_READY_1","PF_INPUT_NATIVE_READY_2","PF_INPUT_NATIVE_PASS","PF_AUTHOR_IME_READY_1","PF_AUTHOR_IME_READY_2","PF_AUTHOR_IME_NATIVE_PASS"):
        assert marker in input_log
    for marker in ("PF_HOST_OS_INPUT_1","PF_HOST_OS_INPUT_2","PF_HOST_AUTHOR_OS_INPUT_1","PF_HOST_AUTHOR_OS_INPUT_2"):
        assert marker in host_log
    for entry in native_input["screenshots"]:
        img = input_path.parent / entry["file"]
        data = img.read_bytes()
        width, height = struct.unpack_from(">II",data,16)
        verify_png(img,{**entry,"bytes":len(data),"width":width,"height":height})
    pptx_path=directory/"native-pptx-acceptance.json"
    pptx=json.loads(pptx_path.read_text())
    pptx_sha=hashlib.sha256(pptx_path.read_bytes()).hexdigest()
    assert manifest["native_pptx_manifest_sha256"]==pptx_sha
    assert pptx["status"]=="PASS" and pptx["checkout"]==commit and pptx["profile"]==profile
    assert pptx["cases"]==[f"NI-{i:02}" for i in range(1,5)]
    assert pptx["realBackend"] is True and pptx["realParser"] is True and pptx["picker"]=="synthetic channel seam"
    assert [s["file"] for s in pptx["screenshots"]]==["pptx-native-"+n+".png" for n in ("01-review","02-applied","03-stale","04-rejected")]
    for entry in pptx["screenshots"]: verify_png(directory/entry["file"],entry)
    assert re.findall(r"PF_NATIVE_PPTX_CASE_PASS (NI-\d\d)",log)==pptx["cases"]
    profiles.append({"profile":profile,"multi_client_cases":len(multi["cases"]),
                     "native_pptx_cases":4,"native_pptx_screenshots":4,"native_pptx_manifest_sha256":pptx_sha,
                     "native_input_screenshots":4,"native_input_manifest_sha256":hashlib.sha256(input_path.read_bytes()).hexdigest(),
                     "native_authoring_cases":8,"native_authoring_screenshots":10,"native_authoring_manifest_sha256":author_sha,
                     "adb_transport_manifest_sha256":transport_sha,"fixture_attempts":len(attempts),
                     "multi_client_screenshots":12,"multi_client_manifest_sha256":hashlib.sha256(multi_path.read_bytes()).hexdigest(),
                     "acceptance_screenshots":len(screenshots),
                     "resource_diagnostics":len(diagnostics),
                     "manifest_sha256":hashlib.sha256(manifest_path.read_bytes()).hexdigest()})
assert sum(p["acceptance_screenshots"] for p in profiles) == 22
summary = {"status":"PASS","commit":commit,"profiles":profiles,
           "acceptance_screenshots":22,"acceptance_manifests":2,"resource_diagnostic_screenshots":4,
           "multi_client_cases_per_profile":9,"multi_client_screenshots":24,"multi_client_manifests":2,
           "adb_transport_manifests":2,"adb_preflight_manifests":2,
           "native_authoring_cases_per_profile":8,"native_authoring_screenshots":20,"native_authoring_manifests":2,
           "native_input_screenshots":8,"native_input_manifests":2,
           "native_pptx_cases_per_profile":4,"native_pptx_screenshots":8,"native_pptx_manifests":2,
           "device_type":"Android emulator, not physical"}
(root / "acceptance-matrix.json").write_text(json.dumps(summary,indent=2)+"\n")
print("PF_MATRIX_PASS: 22 acceptance PNGs, 2 acceptance.json, 4 resource diagnostic PNGs")
print("PF_MULTI_MATRIX_PASS: 9 cross-client cases per profile, 24 cross-client PNGs, 2 multi-client manifests")
print("PF_ADB_TRANSPORT_MATRIX_PASS: both profiles, controlled loss + real device health + bounded watch")
print("PF_NATIVE_AUTHORING_MATRIX_PASS: both profiles, 16 cases, 20 PNGs, 2 manifests")
print("PF_NATIVE_IME_MATRIX_PASS: original and editor real OS input evidence, 8 PNGs, 2 manifests")
print("PF_NATIVE_PPTX_MATRIX_PASS: both profiles, 8 cases, 8 PNGs, 2 manifests")
