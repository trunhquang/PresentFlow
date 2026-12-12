"""F002-06: restricted, text-only OPC/PPTX parser. Never extracts to disk.

This module is run only inside the isolated worker. Reject unsupported ZIP
features rather than interpreting ambiguous headers or trusting declared sizes.
"""
from dataclasses import dataclass
import re
import struct
import time
import zlib
from xml.etree import ElementTree as ET
from xml.parsers import expat

MIB = 1024 * 1024
LIMITS = {
    "compressedBytes": 20 * MIB, "expandedBytes": 100 * MIB,
    "entryBytes": 20 * MIB, "entries": 1500, "ratio": 100,
    "slides": 60, "xmlDepth": 64, "xmlNodesPerPart": 100000,
    "xmlNodesTotal": 500000, "relationships": 6000,
    "title": 200, "body": 8000, "notes": 8000,
    "memoryBytes": 256 * MIB, "wallSeconds": 30,
}
P = "http://schemas.openxmlformats.org/presentationml/2006/main"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
MAIN_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"
SLIDE_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
NOTES_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"
REL_TYPE = "application/vnd.openxmlformats-package.relationships+xml"
NAME = re.compile(r"[A-Za-z0-9_.\-/\[\]]+\Z")
UNSAFE = re.compile(r"macro|vba|activex|oleobject|embedding|externallink|webextension|customui|ctrlprop|attachedtemplate|digital-signature", re.I)
# Binary data is validated for archive integrity, never decoded or returned.
MEDIA = {
    "png": {"image/png"}, "jpg": {"image/jpeg"}, "jpeg": {"image/jpeg"},
    "gif": {"image/gif"}, "bmp": {"image/bmp", "image/x-ms-bmp"},
    "tif": {"image/tiff"}, "tiff": {"image/tiff"},
    "emf": {"image/x-emf", "image/emf"}, "wmf": {"image/x-wmf", "image/wmf"},
    "webp": {"image/webp"}, "mp4": {"video/mp4"}, "mp3": {"audio/mpeg", "audio/mp3"},
    "wav": {"audio/wav", "audio/x-wav"}, "m4a": {"audio/mp4"},
    "fntdata": {"application/x-fontdata", "application/vnd.openxmlformats-officedocument.obfuscatedfont"},
    "odttf": {"application/vnd.openxmlformats-officedocument.obfuscatedfont"},
}
EOCD = struct.Struct("<4s4H2IH")
CENTRAL = struct.Struct("<4s6H3I5H2I")
LOCAL = struct.Struct("<4s5H3I2H")
CHUNK = 65536

class Rejected(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)

def require(ok, code):
    if not ok:
        raise Rejected(code)

def tag(ns, local):
    return "{" + ns + "}" + local

def safe_name(raw):
    try:
        name = raw.decode("ascii")
    except UnicodeError:
        raise Rejected("UNSUPPORTED_PART_NAME") from None
    require(0 < len(name) <= 512 and NAME.fullmatch(name), "UNSAFE_PATH")
    require(not name.startswith("/") and not name.endswith("//") and all(x not in ("", ".", "..") for x in name.rstrip("/").split("/")), "UNSAFE_PATH")
    require(not UNSAFE.search(name) and not any(x.lower() in ("_xmlsignatures",) for x in name.split("/")), "ACTIVE_CONTENT")
    return name

def extra_fields(data):
    at = 0
    while at < len(data):
        require(at + 4 <= len(data), "INVALID_ZIP")
        kind, n = struct.unpack_from("<HH", data, at)
        at += 4
        require(at + n <= len(data), "INVALID_ZIP")
        require(kind not in (0x0001, 0x9901, 0x7075), "UNSUPPORTED_ZIP")
        at += n

@dataclass(frozen=True)
class Entry:
    name: str
    flags: int
    method: int
    crc: int
    compressed: int
    expanded: int
    offset: int
    data_at: int
    end: int

class Archive:
    def __init__(self, data, deadline):
        self.data = data
        self.deadline = deadline
        self.entries = {}
        self.expanded = 0
        self._index()

    def check_time(self):
        require(time.monotonic() < self.deadline, "TIME_LIMIT")

    def _index(self):
        data = self.data
        require(22 <= len(data) <= LIMITS["compressedBytes"], "COMPRESSED_LIMIT" if len(data) > LIMITS["compressedBytes"] else "INVALID_ZIP")
        end = data.rfind(b"PK\x05\x06", max(0, len(data) - 65557))
        require(end >= 0 and end + EOCD.size <= len(data), "INVALID_ZIP")
        _, disk, cd_disk, disk_count, count, cd_size, cd_at, comment = EOCD.unpack_from(data, end)
        require(end + EOCD.size + comment == len(data), "INVALID_ZIP")
        require(disk == cd_disk == 0 and disk_count == count and count != 65535 and cd_size != 0xffffffff and cd_at != 0xffffffff, "UNSUPPORTED_ZIP")
        require(0 < count <= LIMITS["entries"], "ENTRY_LIMIT")
        require(cd_at + cd_size == end, "INVALID_ZIP")
        at, seen, intervals = cd_at, set(), []
        for _ in range(count):
            self.check_time()
            require(at + CENTRAL.size <= end, "INVALID_ZIP")
            (sig, made, needed, flags, method, mtime, mdate, crc, comp, size,
             nl, xl, cl, start_disk, _internal, external, offset) = CENTRAL.unpack_from(data, at)
            require(sig == b"PK\x01\x02", "INVALID_ZIP")
            require(not flags & 0x41, "ENCRYPTED_ZIP")
            require(needed <= 20 and start_disk == 0 and method in (0, 8) and not flags & ~0x080e, "UNSUPPORTED_ZIP")
            require(method == 8 or not flags & 6, "UNSUPPORTED_ZIP")
            require(size <= LIMITS["entryBytes"], "ENTRY_SIZE_LIMIT")
            require(size <= LIMITS["ratio"] * max(comp, 1), "RATIO_LIMIT")
            require(method != 0 or comp == size, "INVALID_ZIP")
            self.expanded += size
            require(self.expanded <= LIMITS["expandedBytes"], "EXPANDED_LIMIT")
            name_at = at + CENTRAL.size
            next_at = name_at + nl + xl + cl
            require(next_at <= end, "INVALID_ZIP")
            raw = data[name_at:name_at + nl]
            name = safe_name(raw)
            extra_fields(data[name_at + nl:name_at + nl + xl])
            at = next_at
            folded = name.rstrip("/").casefold()
            require(folded not in seen, "DUPLICATE_PART")
            seen.add(folded)
            mode = (external >> 16) & 0xf000
            require((made >> 8) != 3 or mode in (0, 0x4000 if name.endswith("/") else 0x8000), "UNSAFE_ENTRY_TYPE")
            require(not name.endswith("/") or size == 0, "UNSAFE_ENTRY_TYPE")
            # Match every local header to its central entry, including name.
            require(offset + LOCAL.size <= cd_at, "INVALID_ZIP")
            lsig, lv, lf, lm, lt, ld, lc, lcomp, lsize, ln, lx = LOCAL.unpack_from(data, offset)
            require(lsig == b"PK\x03\x04" and (lv, lf, lm, lt, ld) == (needed, flags, method, mtime, mdate), "HEADER_MISMATCH")
            h = offset + LOCAL.size
            data_at = h + ln + lx
            data_end = data_at + comp
            require(data_end <= cd_at and data[h:h + ln] == raw, "HEADER_MISMATCH")
            extra_fields(data[h + ln:data_at])
            entry_end = data_end
            if flags & 8:
                require(lc in (0, crc) and lcomp in (0, comp) and lsize in (0, size), "HEADER_MISMATCH")
                if data[data_end:data_end + 4] == b"PK\x07\x08":
                    entry_end += 4
                require(entry_end + 12 <= cd_at, "HEADER_MISMATCH")
                require(struct.unpack_from("<III", data, entry_end) == (crc, comp, size), "HEADER_MISMATCH")
                entry_end += 12
            else:
                require((lc, lcomp, lsize) == (crc, comp, size), "HEADER_MISMATCH")
            intervals.append((offset, entry_end))
            self.entries[name] = Entry(name, flags, method, crc, comp, size, offset, data_at, entry_end)
        require(at == end, "ENTRY_COUNT_MISMATCH")
        # No overlap, prepended executable, hidden local members or gaps.
        cursor = 0
        for start, stop in sorted(intervals):
            require(start == cursor and stop >= start, "OVERLAPPING_OR_HIDDEN_ENTRY")
            cursor = stop
        require(cursor == cd_at, "OVERLAPPING_OR_HIDDEN_ENTRY")
        files = {n.casefold() for n in self.entries if not n.endswith("/")}
        for n in self.entries:
            components = n.rstrip("/").casefold().split("/")
            require(not any("/".join(components[:i]) in files for i in range(1, len(components))), "DUPLICATE_PART")

    def read(self, name, collect=True):
        self.check_time()
        require(name in self.entries, "MISSING_PART")
        e = self.entries[name]
        pieces, actual, crc = [], 0, 0
        def consume(block):
            nonlocal actual, crc
            actual += len(block)
            require(actual <= e.expanded and actual <= LIMITS["entryBytes"], "ACTUAL_SIZE_LIMIT")
            require(actual <= LIMITS["ratio"] * max(e.compressed, 1), "RATIO_LIMIT")
            crc = zlib.crc32(block, crc)
            if collect:
                pieces.append(block)
        decoder = zlib.decompressobj(-15) if e.method == 8 else None
        try:
            for pos in range(e.data_at, e.data_at + e.compressed, CHUNK):
                self.check_time()
                block = self.data[pos:min(pos + CHUNK, e.data_at + e.compressed)]
                if decoder is None:
                    consume(block)
                    continue
                require(not decoder.eof, "DEFLATE_TRAILING_DATA")
                while block:
                    self.check_time()
                    out = decoder.decompress(block, min(CHUNK, e.expanded - actual + 1))
                    consume(out)
                    require(not decoder.unused_data, "DEFLATE_TRAILING_DATA")
                    tail = decoder.unconsumed_tail
                    require(not tail or len(tail) < len(block) or out, "INVALID_DEFLATE")
                    block = tail
            if decoder is not None:
                while not decoder.eof:
                    self.check_time()
                    out = decoder.decompress(b"", min(CHUNK, e.expanded - actual + 1))
                    consume(out)
                    require(not decoder.unused_data, "DEFLATE_TRAILING_DATA")
                    require(out or decoder.eof, "INVALID_DEFLATE")
        except zlib.error:
            raise Rejected("INVALID_DEFLATE") from None
        require(actual == e.expanded, "ACTUAL_SIZE_MISMATCH")
        require(crc & 0xffffffff == e.crc, "CRC_MISMATCH")
        return b"".join(pieces) if collect else None

class Xml:
    def __init__(self, archive):
        self.archive = archive
        self.nodes = 0
        self.max_depth = 0

    def parse(self, name, *, keep=True, count=True):
        # Expat never resolves external entities; DTD is explicitly rejected
        # before any declaration can expand. No XML library default assumption.
        raw = self.archive.read(name)
        parser = expat.ParserCreate(namespace_separator="}")
        parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
        depth, nodes, namespaces = 0, 0, 0
        builder = ET.TreeBuilder() if keep else None
        def deny(*_args):
            raise Rejected("UNSAFE_XML")
        def expanded(n):
            return "{" + n if "}" in n else n
        def namespace(prefix, uri):
            nonlocal namespaces
            namespaces += 1
            require(namespaces <= 4096 and len(prefix or "") <= 128 and len(uri or "") <= 512, "XML_TOKEN_LIMIT")
        def start(n, attrs):
            nonlocal depth, nodes
            self.archive.check_time()
            depth += 1
            nodes += 1
            require(depth <= LIMITS["xmlDepth"], "XML_DEPTH_LIMIT")
            require(nodes <= LIMITS["xmlNodesPerPart"], "XML_NODE_LIMIT")
            require(len(n) <= 512 and len(attrs) <= 128 and all(len(k) <= 512 and len(v) <= 8192 for k, v in attrs.items()), "XML_TOKEN_LIMIT")
            local = n.rsplit("}", 1)[-1].lower()
            require(local not in ("oleobj", "oleobject", "control", "controls", "activex", "script", "vbaproject", "webextension", "altchunk"), "ACTIVE_CONTENT")
            require(not n.startswith("http://www.w3.org/2001/XInclude}") and "http://www.w3.org/XML/1998/namespace}base" not in attrs, "UNSAFE_XML")
            if local in ("hlinkclick", "hlinkmouseover"):
                action = attrs.get("action", "")
                require(not action or action in ("ppaction://hlinksldjump", "ppaction://hlinkshowjump?jump=nextslide",
                                                   "ppaction://hlinkshowjump?jump=previousslide"), "ACTIVE_CONTENT")
            if count:
                self.nodes += 1
                require(self.nodes <= LIMITS["xmlNodesTotal"], "XML_NODE_LIMIT")
                self.max_depth = max(self.max_depth, depth)
            if builder is not None:
                builder.start(expanded(n), {expanded(k): v for k, v in attrs.items()})
        def end(n):
            nonlocal depth
            if builder is not None:
                builder.end(expanded(n))
            depth -= 1
        def text(s):
            self.archive.check_time()
            if builder is not None:
                builder.data(s)
        parser.StartNamespaceDeclHandler = namespace
        parser.StartElementHandler = start
        parser.EndElementHandler = end
        parser.CharacterDataHandler = text
        parser.StartDoctypeDeclHandler = deny
        parser.EntityDeclHandler = deny
        parser.UnparsedEntityDeclHandler = deny
        parser.ExternalEntityRefHandler = deny
        parser.SkippedEntityHandler = deny
        parser.ProcessingInstructionHandler = deny
        try:
            for i in range(0, len(raw), CHUNK):
                self.archive.check_time()
                parser.Parse(raw[i:i + CHUNK], False)
            parser.Parse(b"", True)
        except expat.ExpatError:
            raise Rejected("INVALID_XML") from None
        return builder.close() if builder is not None else None

def part_kind(name, mime):
    require(not UNSAFE.search(mime), "ACTIVE_CONTENT")
    suffix = name.rsplit(".", 1)[-1].lower()
    if suffix in ("xml", "rels"):
        require(mime in ("application/xml", "text/xml") or mime.endswith("+xml"), "UNSUPPORTED_CONTENT_TYPE")
        require(suffix != "rels" or mime == REL_TYPE, "UNSUPPORTED_CONTENT_TYPE")
        require(suffix == "rels" or mime != REL_TYPE, "UNSUPPORTED_CONTENT_TYPE")
        require(not mime.startswith("image/"), "UNSUPPORTED_CONTENT_TYPE")
        return "xml"
    require(suffix in MEDIA and mime.lower() in MEDIA[suffix], "UNSUPPORTED_CONTENT_TYPE")
    return "media"

def content_types(archive, xml):
    root = xml.parse("[Content_Types].xml")
    require(root.tag == tag(CT, "Types"), "INVALID_PACKAGE")
    defaults, overrides = {}, {}
    for child in root:
        mime = child.get("ContentType", "")
        require(0 < len(mime) <= 256 and not UNSAFE.search(mime), "ACTIVE_CONTENT")
        if child.tag == tag(CT, "Default"):
            ext = child.get("Extension", "").lower()
            require(re.fullmatch(r"[a-z0-9]+", ext) and ext not in defaults, "INVALID_CONTENT_TYPES")
            defaults[ext] = mime
        elif child.tag == tag(CT, "Override"):
            path = child.get("PartName", "")
            require(path.startswith("/") and path[1:] in archive.entries and not path.endswith("/") and path[1:] not in overrides, "INVALID_CONTENT_TYPES")
            overrides[path[1:]] = mime
        else:
            raise Rejected("INVALID_CONTENT_TYPES")
    result = {}
    for name in archive.entries:
        if name.endswith("/") or name == "[Content_Types].xml":
            continue
        mime = overrides.get(name, defaults.get(name.rsplit(".", 1)[-1].lower(), ""))
        require(mime, "MISSING_CONTENT_TYPE")
        result[name] = (mime, part_kind(name, mime))
    return result

def rel_source(name):
    if name == "_rels/.rels":
        return ""
    prefix, sep, tail = name.rpartition("/_rels/")
    if not sep and name.startswith("_rels/"):
        prefix, sep, tail = "", "/", name[len("_rels/"):]
    require(sep and tail.endswith(".rels") and "/" not in tail and len(tail) > 5, "INVALID_RELATIONSHIP")
    return (prefix + "/" if prefix else "") + tail[:-5]

def target_path(source, value):
    # OPC relative parent segments are legal if they stay within package.
    # No URI decoding, queries, fragments, schemes, UNC or network paths.
    require(0 < len(value) <= 512 and NAME.fullmatch(value) and not value.startswith("//") and not value.endswith("/"), "UNSAFE_RELATIONSHIP")
    parts = [] if value.startswith("/") else source.split("/")[:-1]
    for item in value.lstrip("/").split("/"):
        require(item != "", "UNSAFE_RELATIONSHIP")
        if item == ".":
            continue
        if item == "..":
            require(parts, "UNSAFE_RELATIONSHIP")
            parts.pop()
        else:
            parts.append(item)
    require(parts, "UNSAFE_RELATIONSHIP")
    return "/".join(parts)

def relationships(archive, xml, types):
    result, count = {}, 0
    for name, (mime, _) in types.items():
        if mime != REL_TYPE:
            continue
        source = rel_source(name)
        require(source == "" or source in types and types[source][0] != REL_TYPE, "INVALID_RELATIONSHIP")
        require(source not in result, "INVALID_RELATIONSHIP")
        root = xml.parse(name)
        require(root.tag == tag(REL, "Relationships"), "INVALID_RELATIONSHIP")
        links = {}
        for child in root:
            count += 1
            require(count <= LIMITS["relationships"], "RELATIONSHIP_LIMIT")
            require(child.tag == tag(REL, "Relationship"), "INVALID_RELATIONSHIP")
            mode = child.get("TargetMode", "Internal")
            require(mode == "Internal", "EXTERNAL_RELATIONSHIP")
            rid, kind = child.get("Id", ""), child.get("Type", "")
            require(0 < len(rid) <= 128 and rid not in links and 0 < len(kind) <= 512, "INVALID_RELATIONSHIP")
            require(not UNSAFE.search(kind) and kind.rsplit("/", 1)[-1].lower() not in ("package", "control", "oleobject"), "ACTIVE_CONTENT")
            dest = target_path(source, child.get("Target", ""))
            require(dest in types and types[dest][0] != REL_TYPE, "MISSING_RELATIONSHIP_TARGET")
            links[rid] = (kind, dest)
        result[source] = links
    return result, count

def paragraphs(node):
    result = []
    for para in node.iter(tag(A, "p")):
        pieces = []
        for x in para.iter():
            if x.tag == tag(A, "t"):
                pieces.append(x.text or "")
            elif x.tag == tag(A, "br"):
                pieces.append("\n")
            elif x.tag == tag(A, "tab"):
                pieces.append("\t")
        line = "".join(pieces)
        if line.strip():
            result.append(line)
    return "\n".join(result)

def blocks(root):
    """Traverse actual slide shape tree in document order, not masters."""
    containers = root.findall(tag(P, "cSld"))
    require(len(containers) == 1, "INVALID_SLIDE")
    trees = containers[0].findall(tag(P, "spTree"))
    require(len(trees) == 1, "INVALID_SLIDE")
    tree = trees[0]
    def visit(parent):
        for shape in parent:
            if shape.tag == tag(P, "grpSp"):
                yield from visit(shape)
            elif shape.tag in (tag(P, "sp"), tag(P, "graphicFrame"), tag(P, "cxnSp")):
                ph = shape.find(".//" + tag(P, "ph"))
                yield (ph.get("type", "obj") if ph is not None else "", paragraphs(shape))
    return list(visit(tree))

def text_valid(value, limit, title=False):
    require(len(value) <= limit, "TEXT_LIMIT")
    for c in value:
        n = ord(c)
        require(n != 127 and not 0xd800 <= n <= 0xdfff and (n >= 32 or not title and n in (9, 10, 13)), "INVALID_TEXT")
    return value.replace("\r\n", "\n").replace("\r", "\n")

def extract(data):
    deadline = time.monotonic() + 28
    archive = Archive(data, deadline)
    xml = Xml(archive)
    types = content_types(archive, xml)
    rels, relationship_count = relationships(archive, xml, types)
    roots = [dest for kind, dest in rels.get("", {}).values() if kind == R + "/officeDocument"]
    require(len(roots) == 1 and types[roots[0]][0] == MAIN_TYPE, "UNSUPPORTED_PACKAGE")
    main = roots[0]
    warnings = {"TEXT_ONLY", "LAYOUT_NOT_PRESERVED", "FONTS_NOT_PRESERVED"}
    # Validate EVERY remaining XML and binary member, including unused parts.
    for name, (mime, kind) in types.items():
        if mime == REL_TYPE:
            continue
        low = name.lower()
        if kind == "xml":
            xml.parse(name, keep=False)
        else:
            archive.read(name, collect=False)
            warnings.add("MEDIA_NOT_IMPORTED" if "font" not in mime.lower() else "EMBEDDED_FONTS_NOT_IMPORTED")
        if "/charts/" in low:
            warnings.add("CHARTS_NOT_RENDERED")
        if "/diagrams/" in low:
            warnings.add("SMARTART_NOT_RENDERED")
        if "/comments/" in low or "comment" in mime.lower():
            warnings.add("COMMENTS_NOT_IMPORTED")
    for name in archive.entries:
        if name.endswith("/"):
            archive.read(name, collect=False)
    presentation = xml.parse(main, count=False)
    require(presentation.tag == tag(P, "presentation"), "UNSUPPORTED_PACKAGE")
    listings = presentation.findall(tag(P, "sldIdLst"))
    require(len(listings) == 1, "INVALID_PRESENTATION")
    listing = listings[0]
    require(1 <= len(listing) <= LIMITS["slides"], "SLIDE_LIMIT")
    slides, used = [], set()
    for ordinal, ref in enumerate(listing, 1):
        archive.check_time()
        require(ref.tag == tag(P, "sldId"), "INVALID_PRESENTATION")
        link = rels.get(main, {}).get(ref.get(tag(R, "id")))
        require(link and link[0] == R + "/slide" and types[link[1]][0] == SLIDE_TYPE and link[1] not in used, "INVALID_SLIDE_RELATIONSHIP")
        dest = link[1]
        used.add(dest)
        slide = xml.parse(dest, count=False)
        require(slide.tag == tag(P, "sld"), "INVALID_SLIDE")
        local = set()
        rows = blocks(slide)
        title_idx = next((i for i, (ph, txt) in enumerate(rows) if ph in ("title", "ctrTitle") and txt.strip()), None)
        if title_idx is None:
            title_idx = next((i for i, (_, txt) in enumerate(rows) if txt.strip()), None)
            local.add("TITLE_INFERRED")
        title = " ".join(rows[title_idx][1].split()) if title_idx is not None else ""
        if not title or len(title) > LIMITS["title"]:
            title = "Slide " + str(ordinal)
            title_idx = None
            local.add("TITLE_GENERATED")
        body = "\n".join(txt for i, (_, txt) in enumerate(rows) if i != title_idx and txt.strip())
        if any(x.tag in (tag(P, "timing"), tag(P, "transition")) for x in slide.iter()):
            local.add("ANIMATION_TRANSITION_NOT_IMPORTED")
        if slide.find(".//" + tag(P, "graphicFrame")) is not None:
            local.add("TABLE_CHART_LAYOUT_NOT_PRESERVED")
        if slide.find(".//" + tag(P, "pic")) is not None:
            local.add("MEDIA_NOT_IMPORTED")
        if slide.find(".//{http://schemas.openxmlformats.org/markup-compatibility/2006}AlternateContent") is not None:
            local.add("ALTERNATE_CONTENT_NOT_IMPORTED")
        notes_links = [target for kind, target in rels.get(dest, {}).values() if kind == R + "/notesSlide"]
        require(len(notes_links) <= 1, "INVALID_NOTES_RELATIONSHIP")
        notes = ""
        if notes_links:
            notes_path = notes_links[0]
            require(types[notes_path][0] == NOTES_TYPE, "INVALID_NOTES_RELATIONSHIP")
            note_root = xml.parse(notes_path, count=False)
            require(note_root.tag == tag(P, "notes"), "INVALID_NOTES")
            note_rows = blocks(note_root)
            notes = "\n".join(txt for ph, txt in note_rows if ph == "body" and txt.strip())
            if any(ph not in ("body", "sldImg", "sldNum", "dt", "hdr", "ftr") and txt.strip() for ph, txt in note_rows):
                local.add("NON_BODY_NOTES_NOT_IMPORTED")
        if not body and title_idx is None:
            local.add("NO_EDITABLE_TEXT")
        if slide.get("show") == "0":
            local.add("HIDDEN_SLIDE_REVIEW")
        slides.append({"ordinal": ordinal, "slideId": None, "title": text_valid(title, LIMITS["title"], True),
                       "body": text_valid(body, LIMITS["body"]), "speakerNotes": text_valid(notes, LIMITS["notes"]),
                       "template": "title" if ordinal == 1 else "content", "warnings": sorted(local)})
    require(len(slides) == len(listing), "INVALID_PRESENTATION")
    return {"status": "OK", "format": "pptx-text-v1", "requiresReview": True,
            "warnings": sorted(warnings), "slides": slides,
            "stats": {"compressedBytes": len(data), "expandedBytes": archive.expanded,
                      "entries": len(archive.entries), "xmlNodes": xml.nodes, "maxXmlDepth": xml.max_depth,
                      "relationships": relationship_count, "slideCount": len(slides)}}
