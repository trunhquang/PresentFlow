#!/usr/bin/env python3
"""Validate traceability coverage and provenance structure (not rerun evidence)."""
import json
import re
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1]
d = json.loads((root / "docs/implementation/traceability.json").read_text())
assert d["schemaVersion"] == 1 and d["feature"] == "001"
expected = re.findall(r"^\| (R\d\d) \| (.+?) \| (P\d) \| (\d{3}) \|$", (root / "docs/PRD.md").read_text(), re.M)
actual = [(r["id"], r["requirement"], r["priority"], r["feature"]) for r in d["requirements"]]
assert len(expected) == 25 and actual == expected, "PRD requirements/owner/priority changed or missing"
assert [r[0] for r in actual] == [f"R{i:02}" for i in range(1,26)]
qa = re.findall(r"^\| (T\d\d) \| (.+?) \| (.+?) \|$", (root / "docs/QA.md").read_text(), re.M)
# Only the original three-column QA matrix is matched. Supplemental rows use
# a different number of columns; parse exactly one row per ID.
actual_qa = [(r["id"], r["requirements"], r["expected"]) for r in d["qa"]]
assert len(actual_qa) == 14 and actual_qa == qa, "QA matrix drift"
assert [r[0] for r in actual_qa] == [f"T{i:02}" for i in range(1,15)]
evidence = {e["id"]: e for e in d["evidence"]}
assert len(evidence) == len(d["evidence"]) and evidence
baseline = d["baseline"]
for k in ("head","checkout","mergedMain"):
    assert re.fullmatch(r"[0-9a-f]{40}",baseline[k])
for e in evidence.values():
    assert e["checkout"] == baseline["checkout"]
    assert e["run"] in (baseline["foundationRun"],baseline["androidRun"])
    assert e["attempt"] >= 1 and e["artifact"] > 0
    assert e["url"].endswith(f'/actions/runs/{e["run"]}/artifacts/{e["artifact"]}')
    if e["verification"] == "DOWNLOADED_CRC_AND_CONTENT_VERIFIED":
        assert re.fullmatch(r"[0-9a-f]{64}",e["zipSha256"])
    else:
        assert e["verification"] == "LOG_OR_METADATA_VERIFIED" and e["zipSha256"] is None
for r in d["requirements"]:
    assert r["status"] in ("PASS_CI","PARTIAL","NOT_IMPLEMENTED")
    assert r["remaining"].strip()
    if r["status"] != "NOT_IMPLEMENTED":
        assert r["implementation"] and r["tests"] and r["evidence"]
    else:
        assert not r["implementation"] and not r["tests"] and not r["evidence"]
    for p in r["implementation"] + r["tests"]:
        assert (root / p).is_file(), p
    assert set(r["evidence"]) <= evidence.keys()
for r in d["qa"]:
    assert r["status"] in ("PASS_CI","PARTIAL","NOT_RUN") and r["observed"].strip()
    assert set(r["evidence"]) <= evidence.keys()
    if r["status"] != "NOT_RUN":
        assert r["tests"] and r["evidence"]
    else:
        assert not r["tests"] and not r["evidence"]
    for p in r["tests"]:
        assert (root / p).is_file(), p
counts = Counter(r["status"] for r in d["requirements"])
assert counts == {"PASS_CI":3,"PARTIAL":6,"NOT_IMPLEMENTED":16}, "baseline classification drift; review new evidence before changing"
assert {r["id"] for r in d["requirements"] if r["status"]=="PASS_CI"} == {"R09","R10","R14"}
assert {r["id"] for r in d["qa"] if r["status"]=="PASS_CI"} == {"T03","T12"}
assert baseline["foundationJobsPassed"] == 4 and baseline["androidJobsPassed"] == 6
assert baseline["apiTestsPassed"] == 103 and baseline["apiTestsFailed"] == baseline["apiTestsSkipped"] == 0
assert baseline["transactionGroups"] == 9 and baseline["observedLockQueues"] == 6 and baseline["securityGroups"] == 12
assert baseline["securityCounts"]["unauthorizedAssetStoreReads"] == 0
assert baseline["crossClientGroupsPerProfile"] == 9 and baseline["deviceScreenshots"] == 50 and baseline["deviceManifests"] == 5
for p in baseline["deviceProfiles"]:
    assert p["interruptedSockets"] > 0 and p["newTcpConnections"] > 0
    for k in ("manifestSha256","multiManifestSha256"):
        assert re.fullmatch(r"[0-9a-f]{64}",p[k])
assert [p["profile"] for p in baseline["deviceProfiles"]] == ["phone","tablet"]
assert {r["id"] for r in d["requirements"] if r["feature"] == "002"} == {"R01","R02","R03","R04","R05","R08"}
for filename in ("spec.md","plan.md","tasks.md"):
    assert (root / "specs/002-ai-slide-authoring" / filename).is_file()
print("PF_TRACEABILITY_PASS: 25 PRD rows, 14 QA rows, 12 evidence records, exact baseline; structural check only")
