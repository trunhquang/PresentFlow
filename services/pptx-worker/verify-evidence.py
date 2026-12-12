"""Host-side exact-checkout verifier of isolated acceptance output."""
import hashlib
import json
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
checkout = sys.argv[2]
assert re.fullmatch(r"[0-9a-f]{40}", checkout)
raw = (root / "worker-result.json").read_bytes()
r = json.loads(raw)
expected = [
    "OK","OK","OK","OK","OK","INVALID_ZIP","COMPRESSED_LIMIT","ENTRY_LIMIT",
    "UNSAFE_PATH","DUPLICATE_PART","DUPLICATE_PART","ENCRYPTED_ZIP","HEADER_MISMATCH",
    "CRC_MISMATCH","ENTRY_SIZE_LIMIT","RATIO_LIMIT","ACTUAL_SIZE_LIMIT","EXPANDED_LIMIT",
    "ACTIVE_CONTENT","ACTIVE_CONTENT","UNSAFE_XML","UNSAFE_XML","XML_DEPTH_LIMIT",
    "INVALID_XML","EXTERNAL_RELATIONSHIP","UNSAFE_RELATIONSHIP","MISSING_RELATIONSHIP_TARGET",
    "SLIDE_LIMIT","TEXT_LIMIT","TEXT_LIMIT","ACTIVE_CONTENT","UNSUPPORTED_CONTENT_TYPE",
    "OK","XML_NODE_LIMIT","INVALID_ZIP","UNSAFE_RELATIONSHIP","OK","OK","EXPANDED_LIMIT",
    "UNSAFE_ENTRY_TYPE","INVALID_RELATIONSHIP","TIME_LIMIT","INVALID_DEFLATE",
    "UNSAFE_RELATIONSHIP","ENTRY_COUNT_MISMATCH","UNSUPPORTED_PACKAGE",
]
assert r["status"]=="PASS" and r["feature"]=="F002-06" and r["caseCount"]==len(r["cases"])==len(expected)==46
for i,(row,code) in enumerate(zip(r["cases"],expected),1):
    assert row["id"]==f"PX-{i:02}" and row["status"]=="PASS" and row["expected"]==row["actual"]==code
    assert 0<=row["elapsedMs"]<=31000
    assert (row["fixtureSha256"] is None and i==42) or re.fullmatch(r"[0-9a-f]{64}",row["fixtureSha256"])
assert 27000<=r["cases"][41]["elapsedMs"]<=31000
limits=r["limits"]
assert {k:limits[k] for k in ("compressedBytes","expandedBytes","entryBytes","entries","ratio","slides","xmlDepth","memoryBytes","wallSeconds")}=={
    "compressedBytes":20971520,"expandedBytes":104857600,"entryBytes":20971520,"entries":1500,
    "ratio":100,"slides":60,"xmlDepth":64,"memoryBytes":268435456,"wallSeconds":30}
s=r["sandbox"]
assert all(s[k] is True for k in ("externalRouteBlocked","readOnlyRoot","capabilitiesDropped","noNewPrivileges"))
assert s["uid"]==s["gid"]==65534 and s["networkInterfaces"]==["lo"]
assert s["memoryBytes"]==s["workerAddressSpaceBytes"]==268435456 and s["swapBytes"]==0
assert s["pids"]==32 and s["cpuCores"]==1 and s["workerCpuSoftSeconds"]==25 and s["workerCpuHardSeconds"]==26
assert s["fileDescriptors"]==64 and s["coreDumpBytes"]==0
assert set(r["samples"])=={"education","workshop","fidelity"}
for name,sample in r["samples"].items():
    result=sample["result"]
    assert result["status"]=="OK" and result["requiresReview"] is True and result["format"]=="pptx-text-v1"
    assert result["stats"]["slideCount"]==2 and len(result["slides"])==2
    assert all(x["slideId"] is None and x["ordinal"]==i and x["template"] in ("title","content") for i,x in enumerate(result["slides"],1))
    assert result["slides"][0]["speakerNotes"]=="SYNTHETIC_PRIVATE_NOTE"
    assert sample["fixtureSha256"]==r["cases"][{"education":0,"workshop":1,"fidelity":3}[name]]["fixtureSha256"]
assert [x["title"] for x in r["samples"]["education"]["result"]["slides"]]==["TicketBox — Giữ ghế","Xác nhận đặt chỗ"]
assert [x["title"] for x in r["samples"]["workshop"]["result"]["slides"]]==["Product Workshop","Thảo luận giải pháp"]
assert "MEDIA_NOT_IMPORTED" in r["samples"]["fidelity"]["result"]["warnings"]
assert r["samples"]["fidelity"]["result"]["slides"][0]["title"]=="Slide 1"
assert r["samples"]["fidelity"]["result"]["slides"][0]["body"]=="x"*201+"\nBody"
image=(root/"image-id.txt").read_text().strip()
assert re.fullmatch(r"sha256:[0-9a-f]{64}",image)
runtime_image=(root/"runtime-image-id.txt").read_text().strip()
assert re.fullmatch(r"sha256:[0-9a-f]{64}",runtime_image) and runtime_image!=image
runtime_bytes=(root/"runtime-result.json").read_bytes()
runtime_result=json.loads(runtime_bytes)
sample=r["samples"]["education"]["result"]
assert runtime_result["status"]=="OK" and runtime_result["requiresReview"] is True
assert runtime_result["slides"]==sample["slides"] and runtime_result["warnings"]==sample["warnings"]
fixture_bytes=(root/"synthetic-education.pptx").read_bytes()
assert runtime_result["stats"]["compressedBytes"]==len(fixture_bytes)
assert json.loads((root/"runtime-rejected.json").read_bytes())=={"status":"REJECTED","code":"INVALID_ZIP"}
assert all(not (root/p).read_bytes() for p in ("worker-stderr.log","runtime-stderr.log","runtime-rejected-stderr.log"))
source={}
for path in ("parser.py","worker.py","tests.py","Dockerfile","run-isolated.sh","verify-evidence.py"):
    source[path]=hashlib.sha256(Path("services/pptx-worker",path).read_bytes()).hexdigest()
manifest={"status":"PASS","feature":"F002-06","checkout":checkout,"caseCount":46,
          "validAccepted":expected.count("OK"),"unsafeRejected":len(expected)-expected.count("OK"),
          "cases":r["cases"],"sandbox":s,"limits":limits,"runtime":r["runtime"],
          "imageId":image,"runtimeImageId":runtime_image,"runtimeCliVerified":True,
          "runtimeFixtureSha256":hashlib.sha256(fixture_bytes).hexdigest(),
          "runtimeResultSha256":hashlib.sha256(runtime_bytes).hexdigest(),
          "sourceSha256":source,"resultSha256":hashlib.sha256(raw).hexdigest(),
          "sampleContexts":["education","workshop","fidelity"],"wallAlarmObservedMs":r["cases"][41]["elapsedMs"],
          "scope":"Isolated parser spike. No upload route, storage, draft mutation, UI, AI or full PowerPoint fidelity."}
(root/"pptx-parser-acceptance.json").write_text(json.dumps(manifest,indent=2,ensure_ascii=False)+"\n")
print("PF_PPTX_PARSER_PASS cases=46 valid="+str(manifest["validAccepted"])+" rejected="+str(manifest["unsafeRejected"]))
print("PF_PPTX_SANDBOX_PASS: no network, unprivileged, read-only, 256MiB, observed worker limits and wall alarm")
print("PF_PPTX_RUNTIME_CLI_PASS: separate runtime image accepted synthetic PPTX and rejected invalid bytes")
print("PF_PPTX_EVIDENCE_VERIFIED: exact checkout and actual worker results")
