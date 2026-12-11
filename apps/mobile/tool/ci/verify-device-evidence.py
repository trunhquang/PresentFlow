#!/usr/bin/env python3
"""Gate device acceptance on actual integration results and PNG evidence."""
import hashlib
import json
import os
from pathlib import Path
import struct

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
files = []
for name in names:
    data = (root / name).read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR", name
    assert len(data) > 1024, name
    width, height = struct.unpack(">II", data[16:24])
    assert width >= 300 and height >= 300, (name, width, height)
    files.append({"file": name, "width": width, "height": height,
                  "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
logs = "\n".join((root / name).read_text(errors="replace")
                 for name in ("flutter-drive.log", "logcat.txt")
                 if (root / name).exists())
assert "PF_DEVICE_PASS: education and product workshop real native UI" in logs, "missing test pass marker"
assert len({f["sha256"] for f in files[1:]}) == len(files[1:]), "duplicate integration screenshot"
result = {"status": "PASS", "profile": os.environ["PF_DEVICE_PROFILE"],
          "commit": os.environ["PF_CHECKOUT_SHA"], "screenshots": files,
          "backend": "disposable Fastify/PostgreSQL/Socket.IO",
          "device_type": "Android emulator, not physical"}
(root / "acceptance.json").write_text(json.dumps(result, indent=2) + "\n")
print("PF_EVIDENCE_PASS", result["profile"], len(files), "verified PNGs")
