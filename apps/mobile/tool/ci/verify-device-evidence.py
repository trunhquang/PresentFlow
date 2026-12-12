#!/usr/bin/env python3
"""Gate device acceptance on actual integration results and PNG evidence."""
import hashlib
import json
import os
from pathlib import Path
import struct
import re
from adb_reverse_guard import validate_transport

root = Path(os.environ["PF_ANDROID_EVIDENCE"])
names = [
    "00-installed-apk.png", "01-native-entry.png", "02-native-workspace.png",
    "03-education-presenter.png", "04-education-late-join.png",
    "05-independent-review.png", "06-education-note-saved.png",
    "07-workshop-presenter.png", "08-workshop-released-text.png",
    "09-workshop-private-review.png", "10-workshop-ended.png",
]
assert (root / "integration.ok").read_text().strip() == "flutter drive exited 0"
assert (root / "standalone-apk.sha256").stat().st_size > 0
assert (root / "device.txt").stat().st_size > 0
def inspect_png(name):
    data = (root / name).read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR", name
    assert len(data) > 1024, name
    width, height = struct.unpack(">II", data[16:24])
    assert width >= 300 and height >= 300, (name, width, height)
    return {"file": name, "width": width, "height": height,
            "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}

files = [inspect_png(name) for name in names]
diagnostics = [inspect_png(name) for name in (
    "diagnostic-workshop-resource-open.png", "diagnostic-workshop-resource-closed.png")]
assert diagnostics[0]["sha256"] != diagnostics[1]["sha256"], "resource states must differ"
logs = "\n".join((root / name).read_text(errors="replace")
                 for name in ("flutter-drive.log", "logcat.txt")
                 if (root / name).exists())
assert "PF_DEVICE_PASS: education and product workshop real native UI" in logs, "missing test pass marker"
assert "PF_DEVICE_CHECK: presenter resources expanded collapsed and reopened" in logs, "missing resource interaction pass marker"
assert len({f["sha256"] for f in files[1:]}) == len(files[1:]), "duplicate integration screenshot"
native_multi_names = [
    "multi-native-01-workshop-presenter.png", "multi-native-02-review.png",
    "multi-native-03-offline-draft.png", "multi-native-04-recovered-draft.png",
    "multi-native-05-go-live.png", "multi-native-06-ended.png",
]
web_multi_names = [
    "multi-web-01-workshop-native-command.png", "multi-web-02-education-review.png",
    "multi-web-03-workshop-offline-review.png", "multi-web-04-workshop-reconnected-review.png",
    "multi-web-05-education-late-join.png", "multi-web-06-workshop-still-live.png",
]
cross = json.loads((root / "multi-web-result.json").read_text())
assert cross["status"] == "PASS" and cross["checkout"] == os.environ["PF_CHECKOUT_SHA"]
assert cross["profile"] == os.environ["PF_DEVICE_PROFILE"]
assert cross["cases"] == [f"MC-{i:02}" for i in range(1, 10)]
assert cross["rooms"] == 2 and cross["webParticipantContexts"] == 4 and cross["nativeClient"] == 1
assert cross["nativeInterruptedSockets"] > 0 and cross["nativeNewTcpConnections"] > 0
assert cross["webReconnected"] is True and cross["offlineDraftVersion"] == 2
assert cross["missedSequences"] == {"education":[2,3,4],"workshop":[2,3]}
assert "PF_MULTI_NATIVE_PASS:" in logs
assert "PF_MULTI_WEB_PASS:" in (root / "multi-web.log").read_text(errors="replace")
native_multi = [inspect_png(n) for n in native_multi_names]
web_multi = [inspect_png(n) for n in web_multi_names]
assert len({x["sha256"] for x in native_multi + web_multi}) == 12
cross["nativeScreenshots"] = native_multi
cross["webScreenshots"] = web_multi
(root / "multi-client-acceptance.json").write_text(json.dumps(cross,indent=2)+"\n")
print("PF_MULTI_EVIDENCE_PASS", cross["profile"], "9 cases, 12 verified PNGs")
transport_sha = validate_transport(root, os.environ["PF_CHECKOUT_SHA"], os.environ["PF_DEVICE_PROFILE"])
driver_log = (root / "flutter-drive.log").read_text(errors="replace")
attempts = re.findall(r"PF_DEVICE_FIXTURE_ATTEMPT: ([1-4])/4", driver_log)
assert attempts == [str(i) for i in range(1,len(attempts)+1)] and 1 <= len(attempts) <= 4
assert "PF_DEVICE_FIXTURE: HTTP 200 from disposable loopback handoff" in driver_log
print("PF_ADB_TRANSPORT_EVIDENCE_VERIFIED", os.environ["PF_DEVICE_PROFILE"], "fixture_attempts="+str(len(attempts)))

author_cases = re.findall(r"PF_NATIVE_AUTHOR_CASE_PASS (FE-\d\d)", driver_log)
assert author_cases == [f"FE-{i:02}" for i in range(1,9)]
assert "PF_NATIVE_AUTHORING_PASS:" in driver_log
proxy_log = (root / "multi-web.log").read_text(errors="replace")
for marker in ("PF_NATIVE_AUTHOR_PROXY_OFFLINE","PF_NATIVE_AUTHOR_PROXY_ONLINE","PF_NATIVE_AUTHOR_PROXY_PASS"):
    assert marker in proxy_log
author_names = ["01-catalog","02-empty","03-manual","04-preview","05-conflict","06-offline","07-recovered","08-approved","09-clone","10-education"]
author_files = [inspect_png("author-native-"+n+".png") for n in author_names]
assert len({f["sha256"] for f in author_files}) == 10
author = {"status":"PASS","checkout":os.environ["PF_CHECKOUT_SHA"],"profile":os.environ["PF_DEVICE_PROFILE"],
          "cases":author_cases,"screenshots":author_files,"realBackend":True,"tcpLoss":True,"pinnedRevision":True}
author_path = root / "native-authoring-acceptance.json"
author_path.write_text(json.dumps(author,indent=2)+"\n")
author_sha = hashlib.sha256(author_path.read_bytes()).hexdigest()
print("PF_NATIVE_AUTHORING_EVIDENCE_VERIFIED: 8 cases, 10 PNGs")


pptx_cases = re.findall(r"PF_NATIVE_PPTX_CASE_PASS (NI-\d\d)", driver_log)
assert pptx_cases == [f"NI-{i:02}" for i in range(1,5)]
assert "PF_NATIVE_PPTX_PASS:" in driver_log
pptx_names = ["01-review","02-applied","03-stale","04-rejected"]
pptx_files = [inspect_png("pptx-native-"+n+".png") for n in pptx_names]
assert len({f["sha256"] for f in pptx_files}) == 4
pptx = {"status":"PASS","feature":"F002-07","checkout":os.environ["PF_CHECKOUT_SHA"],"profile":os.environ["PF_DEVICE_PROFILE"],
        "cases":pptx_cases,"screenshots":pptx_files,"realBackend":True,"realParser":True,"picker":"synthetic channel seam"}
pptx_path=root/"native-pptx-acceptance.json"
pptx_path.write_text(json.dumps(pptx,indent=2)+"\n")
pptx_sha=hashlib.sha256(pptx_path.read_bytes()).hexdigest()
print("PF_NATIVE_PPTX_EVIDENCE_VERIFIED: 4 cases, 4 PNGs")

result = {"status": "PASS", "profile": os.environ["PF_DEVICE_PROFILE"],
          "commit": os.environ["PF_CHECKOUT_SHA"], "screenshots": files,
          "resource_diagnostics": diagnostics,
          "adb_transport_manifest_sha256": transport_sha,
          "fixture_attempts": len(attempts),
          "native_authoring_manifest_sha256": author_sha,
          "native_pptx_manifest_sha256": pptx_sha,
          "backend": "disposable Fastify/PostgreSQL/Socket.IO",
          "device_type": "Android emulator, not physical"}
(root / "acceptance.json").write_text(json.dumps(result, indent=2) + "\n")
print("PF_EVIDENCE_PASS", result["profile"], len(files), "verified PNGs")
