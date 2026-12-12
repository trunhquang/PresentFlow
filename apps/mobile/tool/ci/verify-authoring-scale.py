#!/usr/bin/env python3
"""Require actual Flutter 2x renders, passing viewport tests and exact checkout."""
import hashlib
import json
import re
import struct
import sys
import zlib
from pathlib import Path

root=Path(sys.argv[1])
checkout=sys.argv[2]
assert re.fullmatch(r'[0-9a-f]{40}',checkout)
profiles=[
    ('phone-375',375,812,300),
    ('phone-390',390,844,320),
    ('tablet-800',800,960,360),
    ('tablet-960-landscape',960,800,300),
    ('phone-844-landscape',844,390,140),
    ('tablet-1024-landscape',1024,768,280),
]
log=(root/'widget-tests.log').read_text()
observed=re.findall(r'PF_AUTHOR_SCALE_CASE_PASS ([\w-]+) (\d+)x(\d+) scale=2 inset=(\d+)',log)
expected=[(p,str(w),str(h),str(i)) for p,w,h,i in profiles]
assert sorted(observed)==sorted(expected), observed
assert sorted(re.findall(r'PF_AUTHOR_LAYOUT_PROBE_PASS viewport=(\d+x\d+)',log))==sorted(['390x844','800x960','844x390'])
assert 'PF_AUTHOR_LAYOUT_ERROR' not in log

def png(name,width,height):
    data=(root/name).read_bytes()
    assert len(data)>1024 and data[:8]==bytes.fromhex('89504e470d0a1a0a')
    assert data[12:16]==b'IHDR'
    assert struct.unpack_from('>II',data,16)==(width,height),(name,struct.unpack_from('>II',data,16))
    at=8
    idat=[]
    ended=False
    while at<len(data):
        n=struct.unpack_from('>I',data,at)[0]
        assert at+12+n<=len(data)
        chunk=data[at+4:at+8+n]
        crc=struct.unpack_from('>I',data,at+8+n)[0]
        assert zlib.crc32(chunk)&0xffffffff==crc,name
        if chunk[:4]==b'IDAT':idat.append(chunk[4:])
        at+=12+n
        if chunk[:4]==b'IEND':
            assert n==0 and at==len(data)
            ended=True
            break
    assert ended and idat and zlib.decompress(b''.join(idat)),name
    return {'file':name,'width':width,'height':height,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}

cases=[]
for name,width,height,inset in profiles:
    cases.append({'id':name,'status':'PASS','viewport':[width,height],'textScale':2,'simulatedImeInset':inset,
                  'screenshots':[png(name+'-closed.png',width,height),png(name+'-ime-inset.png',width,height)]})
images=[s for c in cases for s in c['screenshots']]
assert len(images)==12 and len({s['sha256'] for s in images})==12
assert sorted(p.name for p in root.glob('*.png'))==sorted(s['file'] for s in images)
manifest={'status':'PASS','feature':'F002-05','checkout':checkout,'fixes':['FIX-40','FIX-41','FIX-42','FIX-43'],
          'caseCount':6,'probeCount':3,'screenshotCount':12,'cases':cases,
          'testLogSha256':hashlib.sha256((root/'widget-tests.log').read_bytes()).hexdigest(),
          'scope':'Flutter widget render, 2x text, simulated keyboard insets and fixture save; not OS IME or physical device'}
(root/'authoring-scale-acceptance.json').write_text(json.dumps(manifest,indent=2)+'\n')
print('PF_AUTHOR_SCALE_EVIDENCE_VERIFIED: 6 viewport cases, 3 original probes, 12 PNGs, exact checkout')
