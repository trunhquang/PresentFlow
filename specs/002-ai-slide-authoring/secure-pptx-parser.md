# F002-06 — Secure PPTX Parser (R04 / T14 parser-only)

Status: accepted and merged in parser-only scope (PR26 c77d18a). F002-05 merged df31eba2010ea368905ac7ebd2a94a2c87a2dc18. R04 remains PARTIAL until actual authenticated upload, storage, review and explicit draft application in F002-07/11. No user-upload endpoint, UI, AI request, database mutation, rendering, or publish operation added here.

## Threat boundary and architecture
```text
Private bounded input bytes (future F002-07 gateway)
  -> one isolated worker via stdin (no uploaded filename or shell args)
  -> restricted ZIP32 headers + actual bounded inflate / CRC
  -> content-type / safe OPC relationship graph + all XML validation
  -> presentation relationship order / title / body / body-placeholder notes
  -> private JSON review candidate OR single stable rejection code
  -> future human review and CAS application (never auto-approve or start)
```
Python 3.12 standard library, no new npm/PyPI dependencies. Docker runtime contains only parser and worker, non-root 65534, read-only filesystem, network none, no host bind mounts or DB/provider credentials, capabilities dropped, no-new-privileges, no IPC sharing, 32 PIDs, one CPU, 256 MiB cgroup RAM/no swap, 64 descriptors/no core dumps. Worker applies RLIMIT_AS 256 MiB, CPU 25/26s and 29s alarm, internal parse checks, outer launcher timeout 30s plus bounded kill/cleanup. CI checks actual cgroups, root mount, uid, CapEff/NoNewPrivs, network interfaces and no external route; observes worker rlimits through /proc, and actual wall alarm. Separate acceptance/runtime Docker targets. Base image uses maintained python:3.12-slim-bookworm tag for spike; exact image IDs and Python/zlib/Expat versions recorded; pin audited digest, scan image, deploy dedicated least-privilege runner and quota before public service. Never mount Docker socket inside worker. Container is defense in depth, not an absolute security guarantee.

## Limits (F002-01 approved)
| Dimension | Hard boundary |
|---|---:|
| Compressed input | 20 MiB |
| Actual total expanded | 100 MiB |
| Expanded entry | 20 MiB |
| Entries | 1500 |
| Per-entry expansion ratio | 100:1 |
| Slides | 1–60 |
| XML depth | 64 |
| XML nodes | 100,000/part; 500,000/package |
| Relationships | 6000 |
| Draft title/body/notes | 200 / 8000 / 8000 Unicode scalars |
| JSON response | 12 MiB |
| Worker memory/deadline | 256 MiB / 30s |

ZIP32 single disk, stored/deflate only; local/central flags, name, time, size, CRC and data descriptors checked; no ZIP64, encryption, duplicate/case-conflicting paths, symlink/special entries, traversal, overlap, hidden/prefixed data or unknown binary types. Preflight declared sizes then stream actual inflate in bounded chunks, reject overrun, truncated/trailing stream, CRC or exact size mismatch; all members read, never extracted to filesystem. Strict ASCII part names and OPC relative paths (legal parent segments within archive accepted, percent-encoded/unusual names/URIs rejected). Validate content types and every relationship including unused parts; no external TargetMode, URL schemes, missing targets, ambiguous relationship IDs, macro/OLE/embedded packages/ActiveX or active XML. Expat explicit DTD/entity/external callbacks reject, no external resolution, no processing instructions/XInclude, bounded depth/node/name/attribute/namespace counts. Reject whole package; no partial success. Runtime malformed input error returns only status/code, no raw exception or path.

## Extraction / fidelity contract
Accept transitional OOXML .pptx package content type, not ppsx/pptm/encrypted or Strict namespace; reject unsupported variants rather than claiming broad compatibility. Extension/MIME verification at authenticated upload boundary in F002-07; worker itself validates bytes and content type, accepts no filename. Actual presentation XML relationship order, unique slide parts, text of shape/group/table paragraphs; title placeholder preferred, otherwise infer, or generated Slide N with long original title retained in body. Notes only body placeholder from linked notesSlide; no slide number/footer, comments or private raw files. Title/content templates, no slide IDs assigned. Plain Unicode text may contain HTML-like literals; clients must render as text, never HTML. Oversized body/notes reject rather than truncate; review mandatory. Warnings for layout/fonts, animations/transitions, charts, SmartArt, media, comments, alternate markup, inferred/generated/empty titles, non-body notes and hidden slides. Embedded media is never decoded/rendered; safe recognized inert media types allowed only for archive integrity. Some valid Office packages with active/external relationships, SVG, unusual part names, ZIP64, unsupported media/markup or strict OOXML are deliberately refused. No pixel-level PowerPoint fidelity, no text in images, no master/layout inheritance or equations conversion. Validate actual user compatibility with separately approved real Office samples later.

Success: status OK, format pptx-text-v1, requiresReview true, warnings[], slides[{ordinal,slideId:null,title,body,speakerNotes,template,warnings[]}], stats. Rejection: status REJECTED, stable code, exit2. OOM/kill/timeout/truncated JSON/no output/nonzero unknown are hard failures at caller. F002-07 must validate exact output schema and authoring DTO, strip warning metadata on explicit apply, enforce owner/entitlement/version and no source exposure. No storage here: input only stdin/RAM; process exit discards it. Future private source <=24h, delete on success/cancel/failure + abandoned cleanup. No raw deck or notes in participant/projector payload, no direct AI dispatch.

## Mandatory test and evidence gate
PX-01–46 execute actual worker CLI under isolated Docker, synthetic OOXML archives (not actual Office-authored decks). Positive: Education, Product Workshop, stored/deflated/data descriptor, nonnumeric slide order, Unicode, literal HTML-like text, notes, fidelity, empty slide and 60/64 boundaries. Negative: truncated/malformed/encrypted/duplicate/case/path/symlink/headers/CRC, actual inflate forged size, ratio/absolute/aggregate ceilings (including real 108 MiB expanded fixture), false counts, invalid deflate, XML DTD/XXE/internal entity/depth/nodes, active content/unknown binaries, external URI/escape/missing/duplicate relationships, 61 slides, title/body/notes constraints, non-PPTX subtype and actual wall timeout. Independent runtime target test: valid synthetic .pptx accepted, invalid input rejected with exact error and exit2. Host verifier binds worker output, runtime results, image IDs, source SHA256, per-fixture SHA256, actual limits and checkout to pptx-parser-acceptance.json. Artifact f002-06-pptx-parser-evidence includes synthetic education fixture and extraction samples, no customer data. No fake parse evidence. Preserve Foundation existing 4 jobs and new parser job (5/5), Android 6/6, 103 existing required PNGs and 19 manifests + new parser manifest = 20. Baseline FIX-40 history preserved, one-time PR25 reproduction does not run on PR26. No acceptance until actual CI and evidence review.

## F002-06 closure

Exact head b7be84286376501c08121e63871cb7d6310b44a7; tested checkout 6c1d5f3e17fa2a714d3cd1da68e9e6e910b38162; merged c77d18a73d49e74b4cbd926f1abca9130435fe8c, identical tested tree 192c6950cc191f0b427e084aba8a7c275fa374b5. [Acceptance comment](https://github.com/trunhquang/PresentFlow/pull/26#issuecomment-7650848163).

- [x] PX-01–46: 8 accepted / 38 rejected; real forged-size inflation rejection, actual 108 MiB expansion fixture rejected, wall alarm observed 29.198 s.
- [x] Actual isolated worker and separate runtime CLI valid/invalid inputs; observed non-root, read-only, no capabilities/new privileges, loopback-only/no external route, 256 MiB, no swap, resource/CPU/process/FD limits.
- [x] Synthetic Education and Workshop extraction: relationship order, Unicode title/body, private speaker notes, explicit fidelity warnings.
- [x] Foundation [48965890250](https://github.com/trunhquang/PresentFlow/actions/runs/48965890250) 5/5; Android [48965890255](https://github.com/trunhquang/PresentFlow/actions/runs/48965890255) 6/6, both attempt 1. Twelve artifact ZIPs verified; 103 PNGs and 20 acceptance manifests. Parser artifact 16613456392; scale 16612833145; web 16613501430; phone 16613458992; tablet 16612724857; input-phone 16613790025; input-tablet 16613323113; matrix 16613627997; draft 16612569674; schema 16613585475; TX 16612504979; SEC 16613431447.

Scope: parser-only acceptance. No broad Office compatibility, full visual fidelity, production deployment/penetration test, physical device or iOS acceptance. Actual upload, retention, owner isolation and CAS application are F002-07; [private import contract](private-pptx-import.md).
