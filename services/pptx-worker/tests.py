"""Synthetic, deterministic OPC fixtures exercising the actual worker CLI.

No real user deck, no network, no production storage. Each assertion runs
before its PASS record; any unexpected result fails the container/CI.
"""
import base64
import errno
import hashlib
import io
import json
import os
from pathlib import Path
import random
import resource
import socket
import stat
import struct
import subprocess
import sys
import time
import warnings
import zipfile

sys.path.insert(0, "/opt/pptx")
from parser import A, P, R, REL, CT, MAIN_TYPE, SLIDE_TYPE, NOTES_TYPE, REL_TYPE, LIMITS, MIB, CENTRAL, LOCAL

def xml(s):
    return s.encode("utf-8")

def rels(rows):
    return xml('<Relationships xmlns="'+REL+'">'+''.join(
        '<Relationship Id="'+rid+'" Type="'+kind+'" Target="'+target+'"'+(' TargetMode="'+mode+'"' if mode else '')+'/>'
        for rid,kind,target,mode in rows)+'</Relationships>')

def shape(text, ph="body", extra=""):
    from xml.sax.saxutils import escape
    return ('<p:sp><p:nvSpPr><p:cNvPr id="1" name="Synthetic"/><p:cNvSpPr/><p:nvPr>'
            + ('<p:ph type="'+ph+'"/>' if ph else '')+'</p:nvPr></p:nvSpPr><p:spPr/><p:txBody>'
            '<a:bodyPr/><a:lstStyle/>'+''.join('<a:p><a:r><a:t>'+escape(line)+'</a:t></a:r></a:p>' for line in text.split('\n'))
            +'</p:txBody>'+extra+'</p:sp>')

def page(kind, shapes, extra=""):
    return xml('<p:'+kind+' xmlns:p="'+P+'" xmlns:a="'+A+'" xmlns:r="'+R+'"><p:cSld><p:spTree>'
               '<p:nvGrpSpPr/><p:grpSpPr/>'+shapes+'</p:spTree></p:cSld>'+extra+'</p:'+kind+'>')

def package(context="education", count=2):
    slides = [("TicketBox — Giữ ghế", "Giao dịch\nKhóa đồng thời"),
              ("Xác nhận đặt chỗ", "Kiểm tra trạng thái")] if context=="education" else [
              ("Product Workshop", "Nhu cầu khách hàng\nRoadmap"),
              ("Thảo luận giải pháp", "Ưu tiên và đo lường")]
    files = {}
    cts = ['<Default Extension="rels" ContentType="'+REL_TYPE+'"/>',
           '<Default Extension="xml" ContentType="application/xml"/>',
           '<Override PartName="/ppt/presentation.xml" ContentType="'+MAIN_TYPE+'"/>',
           '<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="'+NOTES_TYPE+'"/>']
    links = []
    # Non-numeric order: slide2.xml before slide1.xml, so numeric sorting fails.
    names = ["slide2.xml","slide1.xml"] + ["slide"+str(i)+".xml" for i in range(3,count+1)]
    names = names[:count]
    for i,name in enumerate(names):
        dest = "ppt/slides/"+name
        cts.append('<Override PartName="/'+dest+'" ContentType="'+SLIDE_TYPE+'"/>')
        title,body = slides[i] if i<len(slides) else ("Slide "+str(i+1),"Synthetic")
        files[dest] = page("sld",shape(title,"title")+shape(body))
        links.append(("rId"+str(i+1),R+"/slide","slides/"+name,None))
    files["ppt/presentation.xml"] = xml('<p:presentation xmlns:p="'+P+'" xmlns:r="'+R+'"><p:sldIdLst>'+
        ''.join('<p:sldId id="'+str(256+i)+'" r:id="rId'+str(i+1)+'"/>' for i in range(count))+'</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>')
    files["_rels/.rels"]=rels([("office",R+"/officeDocument","ppt/presentation.xml",None)])
    files["ppt/_rels/presentation.xml.rels"]=rels(links)
    files["ppt/slides/_rels/"+names[0]+".rels"]=rels([("notes",R+"/notesSlide","../notesSlides/notesSlide1.xml",None)])
    files["ppt/notesSlides/notesSlide1.xml"]=page("notes",shape("SYNTHETIC_PRIVATE_NOTE","body")+shape("1","sldNum")+shape("Footer","ftr"))
    files["[Content_Types].xml"]=xml('<Types xmlns="'+CT+'">'+''.join(cts)+'</Types>')
    return files

def add_type(files, declaration):
    files["[Content_Types].xml"]=files["[Content_Types].xml"].replace(b"</Types>",xml(declaration)+b"</Types>")

def archive(files, *, method=zipfile.ZIP_DEFLATED, extra=(), nonseekable=False):
    class Pipe(io.BytesIO):
        def seek(self, *_):
            raise io.UnsupportedOperation("nonseekable")
    target=Pipe() if nonseekable else io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        with zipfile.ZipFile(target,"w",compression=method,allowZip64=False) as z:
            for name,data in list(files.items())+list(extra):
                info=zipfile.ZipInfo(name,date_time=(2026,1,1,0,0,0))
                info.compress_type=method
                z.writestr(info,data)
    return target.getvalue()

def headers(data, name):
    # Locate exact synthetic member metadata via stdlib's trusted fixture reader.
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        local=z.getinfo(name).header_offset
        at=z.start_dir
    while data[at:at+4]==b"PK\x01\x02":
        fields=CENTRAL.unpack_from(data,at)
        n,x,c=fields[10:13]
        if data[at+46:at+46+n]==name.encode():
            return local,at
        at+=46+n+x+c
    raise AssertionError("fixture header missing")

def patch_member(data,name,*,expanded=None,encrypted=False,crc=None,offset=None,local_name=None):
    local,central=headers(data,name)
    result=bytearray(data)
    if expanded is not None:
        struct.pack_into("<I",result,local+22,expanded)
        struct.pack_into("<I",result,central+24,expanded)
    if encrypted:
        for pos in (local+6,central+8):
            struct.pack_into("<H",result,pos,struct.unpack_from("<H",result,pos)[0]|1)
    if crc is not None:
        struct.pack_into("<I",result,local+14,crc)
        struct.pack_into("<I",result,central+16,crc)
    if offset is not None:
        struct.pack_into("<I",result,central+42,offset)
    if local_name:
        assert len(local_name)==len(name)
        result[local+30:local+30+len(name)]=local_name.encode()
    return bytes(result)

CASES=[]
samples={}
def invoke(data):
    started=time.monotonic()
    proc=subprocess.run(["python","-I","-B","/opt/pptx/worker.py"],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30)
    assert not proc.stderr, "worker leaked stderr"
    assert len(proc.stdout)<=12*MIB+1, "oversized output"
    result=json.loads(proc.stdout)
    assert proc.returncode==(0 if result.get("status")=="OK" else 2),(proc.returncode,result.get("code"))
    if result.get("status")=="REJECTED":
        assert set(result)=={"status","code"}
    return result, round((time.monotonic()-started)*1000)

def run(id, name, data, expected, check=None, sample=None):
    result,ms=invoke(data)
    actual=result.get("code",result.get("status"))
    assert actual==expected,(id,expected,actual)
    if check:
        check(result)
    if sample:
        samples[sample]={"result":result,"fixtureSha256":hashlib.sha256(data).hexdigest()}
    CASES.append({"id":id,"name":name,"status":"PASS","expected":expected,"actual":actual,
                  "fixtureSha256":hashlib.sha256(data).hexdigest(),"compressedBytes":len(data),
                  "elapsedMs":ms})

def valid(r):
    assert r["requiresReview"] is True and r["format"]=="pptx-text-v1"
    assert set(("TEXT_ONLY","LAYOUT_NOT_PRESERVED","FONTS_NOT_PRESERVED"))<=set(r["warnings"])
    assert r["stats"]["slideCount"]==len(r["slides"])
    for i,s in enumerate(r["slides"],1):
        assert set(s)=={"ordinal","slideId","title","body","speakerNotes","template","warnings"}
        assert s["ordinal"]==i and s["slideId"] is None and 1<=len(s["title"])<=200
        assert len(s["body"])<=8000 and len(s["speakerNotes"])<=8000
        assert s["template"]==("title" if i==1 else "content")

def education(r):
    valid(r)
    assert [s["title"] for s in r["slides"]]==["TicketBox — Giữ ghế","Xác nhận đặt chỗ"]
    assert r["slides"][0]["body"]=="Giao dịch\nKhóa đồng thời"
    assert r["slides"][0]["speakerNotes"]=="SYNTHETIC_PRIVATE_NOTE" and not r["slides"][1]["speakerNotes"]

def workshop(r):
    valid(r)
    assert [s["title"] for s in r["slides"]]==["Product Workshop","Thảo luận giải pháp"]
    assert r["slides"][0]["body"]=="Nhu cầu khách hàng\nRoadmap"
    assert r["slides"][0]["speakerNotes"]=="SYNTHETIC_PRIVATE_NOTE"

def isolation():
    assert os.geteuid()==65534 and os.getegid()==65534
    status=Path("/proc/self/status").read_text()
    assert "CapEff:\t0000000000000000" in status and "NoNewPrivs:\t1" in status
    assert {name for _,name in socket.if_nameindex()}=={"lo"}
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1",9))
        except OSError as e:
            assert e.errno in (errno.ENETUNREACH,errno.EHOSTUNREACH)
        else:
            raise AssertionError("unexpected external route")
    root=[line for line in Path("/proc/self/mountinfo").read_text().splitlines() if line.split()[4]=="/"]
    assert len(root)==1 and "ro" in root[0].split()[5].split(",")
    cg=Path("/sys/fs/cgroup")
    assert int((cg/"memory.max").read_text())==LIMITS["memoryBytes"]
    assert (cg/"memory.swap.max").read_text().strip()=="0"
    assert int((cg/"pids.max").read_text())==32
    quota,period=map(int,(cg/"cpu.max").read_text().split())
    assert quota==period
    assert resource.getrlimit(resource.RLIMIT_NOFILE)==(64,64)
    # Worker waits for input, permitting independent observation of its
    # actual OS rlimits before any hostile bytes are delivered.
    p=subprocess.Popen(["python","-I","-B","/opt/pptx/worker.py"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    try:
        end=time.monotonic()+5
        while time.monotonic()<end:
            lines=Path("/proc/"+str(p.pid)+"/limits").read_text().splitlines()
            addr=next(line for line in lines if line.startswith("Max address space"))
            cpu=next(line for line in lines if line.startswith("Max cpu time"))
            core=next(line for line in lines if line.startswith("Max core file size"))
            if addr.split()[3:5]==["268435456","268435456"] and cpu.split()[3:5]==["25","26"] and core.split()[4:6]==["0","0"]:
                break
            time.sleep(.02)
        else:
            raise AssertionError("worker limits not observed")
        out,err=p.communicate(input=b"invalid",timeout=5)
        assert p.returncode==2 and not err and json.loads(out)=={"status":"REJECTED","code":"INVALID_ZIP"}
    finally:
        if p.poll() is None:
            p.kill()
            p.communicate()
    return {"uid":65534,"gid":65534,"networkInterfaces":["lo"],"externalRouteBlocked":True,
            "readOnlyRoot":True,"capabilitiesDropped":True,"noNewPrivileges":True,
            "memoryBytes":LIMITS["memoryBytes"],"swapBytes":0,"pids":32,"cpuCores":1,
            "workerAddressSpaceBytes":268435456,"workerCpuSoftSeconds":25,"workerCpuHardSeconds":26,
            "workerWallDeadlineSeconds":29,"fileDescriptors":64,"coreDumpBytes":0}

def main():
    sandbox=isolation()
    original=archive(package())
    run("PX-01","Education ordered slides and private body notes",original,"OK",education,"education")
    run("PX-02","Workshop stored ZIP",archive(package("workshop"),method=zipfile.ZIP_STORED),"OK",workshop,"workshop")
    run("PX-03","Streaming data descriptor ZIP",archive(package(),nonseekable=True),"OK",education)
    f=package()
    f["ppt/slides/slide2.xml"]=page("sld",shape("x"*201,"title")+shape("Body"),"<p:transition/><p:timing/>")
    f["ppt/media/image1.png"]=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSx8AAAAASUVORK5CYII=")
    f["ppt/charts/chart1.xml"]=b"<chart/>"
    f["ppt/diagrams/data1.xml"]=b"<diagram/>"
    add_type(f,'<Default Extension="png" ContentType="image/png"/>')
    def fidelity(r):
        valid(r)
        s=r["slides"][0]
        assert s["title"]=="Slide 1" and s["body"]=="x"*201+"\nBody"
        assert {"TITLE_GENERATED","ANIMATION_TRANSITION_NOT_IMPORTED"}<=set(s["warnings"])
        assert {"MEDIA_NOT_IMPORTED","CHARTS_NOT_RENDERED","SMARTART_NOT_RENDERED"}<=set(r["warnings"])
    run("PX-04","Fidelity warnings and no silent text truncation",archive(f),"OK",fidelity,"fidelity")
    f=package();f["ppt/slides/slide2.xml"]=page("sld","")
    def empty(r):
        valid(r);assert r["slides"][0]["title"]=="Slide 1"
        assert "NO_EDITABLE_TEXT" in r["slides"][0]["warnings"]
    run("PX-05","Empty slide remains reviewable",archive(f),"OK",empty)
    run("PX-06","Truncated ZIP",original[:-10],"INVALID_ZIP")
    run("PX-07","Compressed input ceiling",b"x"*(20*MIB+1),"COMPRESSED_LIMIT")
    run("PX-08","More than 1500 entries",archive(package(),extra=[("unused/x"+str(i)+".xml",b"<x/>") for i in range(1501)]),"ENTRY_LIMIT")
    run("PX-09","Traversal path",archive(package(),extra=[("../escape.xml",b"<x/>")]),"UNSAFE_PATH")
    run("PX-10","Duplicate member",archive(package(),extra=[("ppt/presentation.xml",b"<x/>")]),"DUPLICATE_PART")
    run("PX-11","Case-folded duplicate member",archive(package(),extra=[("PPT/presentation.xml",b"<x/>")]),"DUPLICATE_PART")
    run("PX-12","Encrypted header",patch_member(original,"ppt/presentation.xml",encrypted=True),"ENCRYPTED_ZIP")
    run("PX-13","Local-central name mismatch",patch_member(original,"ppt/presentation.xml",local_name="ppt/presentatioX.xml"),"HEADER_MISMATCH")
    run("PX-14","CRC mismatch",patch_member(original,"ppt/presentation.xml",crc=0),"CRC_MISMATCH")
    run("PX-15","Per-entry absolute ceiling",patch_member(original,"ppt/presentation.xml",expanded=20*MIB+1),"ENTRY_SIZE_LIMIT")
    f=package();f["unused/bomb.xml"]=b"x"*(2*MIB)
    run("PX-16","Compression ratio bomb",archive(f),"RATIO_LIMIT")
    # Forged metadata claims small output; actual bounded inflate must reject.
    f=package();f["unused/forged.xml"]=b"<x>"+random.Random(12).randbytes(8192).hex().encode()+b"</x>"
    raw=archive(f)
    run("PX-17","Forged expanded size detected during inflate",patch_member(raw,"unused/forged.xml",expanded=32),"ACTUAL_SIZE_LIMIT")
    # Each claimed member is <=20MiB and <=100:1. The aggregate is not.
    f=package()
    for i in range(6):
        f["unused/a"+str(i)+".xml"]=random.Random(i+100).randbytes(225000)
    raw=archive(f)
    for i in range(6):
        raw=patch_member(raw,"unused/a"+str(i)+".xml",expanded=20*MIB)
    run("PX-18","Aggregate expanded metadata ceiling",raw,"EXPANDED_LIMIT")
    f=package();f["ppt/vbaProject.bin"]=b"macro"
    run("PX-19","Macro or active part",archive(f),"ACTIVE_CONTENT")
    f=package();f["ppt/embeddings/object1.bin"]=b"OLE"
    run("PX-20","OLE/embedded package",archive(f),"ACTIVE_CONTENT")
    f=package();f["unused/xxe.xml"]=b'<!DOCTYPE x [<!ENTITY evil SYSTEM "file:///etc/passwd">]><x>&evil;</x>'
    run("PX-21","DTD/external entity even in unused XML",archive(f),"UNSAFE_XML")
    f=package();f["unused/entity.xml"]=b'<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><x>&b;</x>'
    run("PX-22","Internal entity expansion",archive(f),"UNSAFE_XML")
    f=package();f["unused/deep.xml"]=b"<a>"*65+b"</a>"*65
    run("PX-23","XML depth 65",archive(f),"XML_DEPTH_LIMIT")
    f=package();f["unused/malformed.xml"]=b"<a><b></a>"
    run("PX-24","Malformed unused XML",archive(f),"INVALID_XML")
    f=package();f["ppt/slides/_rels/slide2.xml.rels"]=rels([("bad",R+"/hyperlink","https://example.invalid","External")])
    run("PX-25","External relationship anywhere",archive(f),"EXTERNAL_RELATIONSHIP")
    f=package();f["ppt/slides/_rels/slide2.xml.rels"]=rels([("bad",R+"/slide","../../../escape.xml",None)])
    run("PX-26","Relationship escapes package",archive(f),"UNSAFE_RELATIONSHIP")
    f=package();f["ppt/_rels/presentation.xml.rels"]=rels([("rId1",R+"/slide","slides/missing.xml",None)])
    run("PX-27","Missing relationship target",archive(f),"MISSING_RELATIONSHIP_TARGET")
    run("PX-28","61-slide package",archive(package(count=61)),"SLIDE_LIMIT")
    f=package();f["ppt/slides/slide2.xml"]=page("sld",shape("Title","title")+shape("z"*8001))
    # Use stored so the text limit, not compression ratio, is tested.
    run("PX-29","Body exceeds authoring limit",archive(f,method=zipfile.ZIP_STORED),"TEXT_LIMIT")
    f=package();f["ppt/notesSlides/notesSlide1.xml"]=page("notes",shape("z"*8001,"body"))
    run("PX-30","Speaker notes exceed authoring limit",archive(f,method=zipfile.ZIP_STORED),"TEXT_LIMIT")
    f=package();f["ppt/slides/slide2.xml"]=page("sld",shape("Title","title",'<p:oleObj/>'))
    run("PX-31","Active XML element without binary part",archive(f),"ACTIVE_CONTENT")
    f=package();f["unused/binary.bin"]=b"unknown";add_type(f,'<Default Extension="bin" ContentType="application/octet-stream"/>')
    run("PX-32","Unknown binary part",archive(f),"UNSUPPORTED_CONTENT_TYPE")
    f=package();f["ppt/slides/slide2.xml"]=page("sld",shape("Unicode 😀","title")+shape("<script>alert(1)</script>\nA & B"))
    def literal(r):
        valid(r);assert r["slides"][0]["body"]=="<script>alert(1)</script>\nA & B"
    run("PX-33","HTML-like text remains literal data",archive(f),"OK",literal)
    f=package();f["unused/nodes.xml"]=b"<x>"+b"<a/>"*100001+b"</x>"
    run("PX-34","XML node ceiling",archive(f,method=zipfile.ZIP_STORED),"XML_NODE_LIMIT")
    f=package();f["ppt/slides/slide2.xml"]=page("sld",shape("Title","title"))
    run("PX-35","ZIP prefix/hidden bytes",b"JUNK"+archive(f),"INVALID_ZIP")
    f=package();f["ppt/slides/_rels/slide2.xml.rels"]=rels([("bad",R+"/slide","%2e%2e/slide.xml",None)])
    run("PX-36","Ambiguous percent-encoded relationship",archive(f),"UNSAFE_RELATIONSHIP")
    def sixty(r):
        valid(r);assert r["stats"]["slideCount"]==60
    run("PX-37","Exactly 60 ordered slides accepted",archive(package(count=60)),"OK",sixty)
    f=package();f["unused/depth64.xml"]=b"<a>"*64+b"</a>"*64
    def depth64(r):
        valid(r);assert r["stats"]["maxXmlDepth"]==64
    run("PX-38","XML depth exactly 64 accepted",archive(f),"OK",depth64)
    # Stream >100 MiB actual expanded data into a small fixture archive.
    out=io.BytesIO()
    with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_DEFLATED,allowZip64=False) as z:
        for name,data in package().items():
            z.writestr(name,data)
        for i in range(6):
            info=zipfile.ZipInfo("unused/large"+str(i)+".xml",date_time=(2026,1,1,0,0,0))
            info.compress_type=zipfile.ZIP_DEFLATED;info.file_size=18*MIB
            block=random.Random(i+200).randbytes(32768)+bytes(MIB-32768)
            with z.open(info,"w") as member:
                for _ in range(18):
                    member.write(block)
    raw=out.getvalue()
    assert len(raw)<LIMITS["compressedBytes"]
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert sum(x.file_size for x in z.infolist())>LIMITS["expandedBytes"]
        assert all(x.file_size<=LIMITS["ratio"]*max(x.compress_size,1) for x in z.infolist())
    run("PX-39","Actual 108 MiB expanded fixture exceeds package ceiling",raw,"EXPANDED_LIMIT")
    out=io.BytesIO(original)
    with zipfile.ZipFile(out,"a",allowZip64=False) as z:
        info=zipfile.ZipInfo("unused/link.xml")
        info.create_system=3;info.external_attr=(stat.S_IFLNK|0o777)<<16
        z.writestr(info,b"../../target")
    run("PX-40","Symlink entry rejected",out.getvalue(),"UNSAFE_ENTRY_TYPE")
    f=package()
    f["ppt/_rels/presentation.xml.rels"]=rels([("rId1",R+"/slide","slides/slide2.xml",None),("rId1",R+"/slide","slides/slide1.xml",None)])
    run("PX-41","Duplicate relationship ID",archive(f),"INVALID_RELATIONSHIP")
    # Observe the actual wall alarm while input remains blocked.
    start=time.monotonic()
    child=subprocess.Popen(["python","-I","-B","/opt/pptx/worker.py"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    try:
        child.wait(timeout=31)
        elapsed=round((time.monotonic()-start)*1000)
        assert 27000<=elapsed<=31000,(elapsed,"wall alarm")
        result=json.loads(child.stdout.read())
        assert child.returncode==2 and not child.stderr.read() and result=={"status":"REJECTED","code":"TIME_LIMIT"}
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
        child.stdin.close();child.stdout.close();child.stderr.close()
    CASES.append({"id":"PX-42","name":"Actual worker wall alarm with blocked stdin","status":"PASS",
                  "expected":"TIME_LIMIT","actual":"TIME_LIMIT","elapsedMs":elapsed,"fixtureSha256":None,"compressedBytes":0})
    local,_=headers(original,"ppt/presentation.xml")
    fields=LOCAL.unpack_from(original,local)
    broken=bytearray(original);broken[local+LOCAL.size+fields[-2]+fields[-1]]=7
    run("PX-43","Invalid deflate bitstream",bytes(broken),"INVALID_DEFLATE")
    f=package()
    f["ppt/slides/_rels/slide2.xml.rels"]=rels([("bad",R+"/hyperlink","https://example.invalid",None)])
    run("PX-44","URI scheme even without External mode",archive(f),"UNSAFE_RELATIONSHIP")
    broken=bytearray(original)
    eocd=original.rfind(b"PK\x05\x06")
    count=struct.unpack_from("<H",original,eocd+10)[0]
    struct.pack_into("<HH",broken,eocd+8,count-1,count-1)
    run("PX-45","False central entry count",bytes(broken),"ENTRY_COUNT_MISMATCH")
    f=package()
    f["[Content_Types].xml"]=f["[Content_Types].xml"].replace(MAIN_TYPE.encode(),b"application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml")
    run("PX-46","Non-PPTX presentation subtype",archive(f),"UNSUPPORTED_PACKAGE")
    assert [c["id"] for c in CASES]==["PX-"+str(i).zfill(2) for i in range(1,47)]
    print(json.dumps({"status":"PASS","feature":"F002-06","caseCount":len(CASES),"cases":CASES,
                      "samples":samples,"sandbox":sandbox,"limits":LIMITS,
                      "runtime":{"python":sys.version.split()[0],"zlib":__import__("zlib").ZLIB_RUNTIME_VERSION,
                                 "expat":__import__("xml.parsers.expat",fromlist=["EXPAT_VERSION"]).EXPAT_VERSION},
                      "scope":"Synthetic OPC fixtures via actual isolated worker CLI; no upload/API/UI/storage"},ensure_ascii=False))

if __name__=="__main__":
    main()
