"""Offline structural verification of the artifacts exported in S10."""
from pathlib import Path
import sys, json, zipfile, base64, hashlib, re
from xml.etree import ElementTree as ET
p=Path(sys.argv[1])
def record(i):
    return json.loads((p/f'S10-{i}.json').read_text(encoding='utf8'))['result']['project']['slides']
a,b,c=[record(i) for i in (1,2,3)]
assert len(a)==len(b)==len(c)==4
assert a[:3]==b[:3]==c[:3] and a[-1]!=b[-1] and b==c
assert [s['image']['kind'] for s in b]==['equipment','equipment','tree','tree']
assert b[2]['image']['whole'] and len(b[3]['image']['marks'])==3
def digest(x):return hashlib.sha256(x).hexdigest()
with zipfile.ZipFile(p/'S10.pptx') as z:
    assert z.testzip() is None
    for i,s in enumerate(c,1):
        slide=ET.fromstring(z.read(f'ppt/slides/slide{i}.xml'))
        assert s['title'] in ''.join(slide.itertext())
        assert slide.findall('.//{*}pic')
        notes=ET.fromstring(z.read(f'ppt/notesSlides/notesSlide{i}.xml'))
        assert s['notes'] and s['notes'] in ''.join(notes.itertext())
    pics=[digest(z.read(n)) for n in z.namelist() if re.search(r'ppt/media/.+\.png$',n)]
    assert len(set(pics))==4
html=(p/'S10.html').read_text(encoding='utf8')
assert not re.search(r'(src|href)="(https?:|//|file:)',html)
images=re.findall('src="data:image/png;base64,([^"]+)"',html)
assert len(images)==4 and html.count('contenteditable="true"')==4
assert all(base64.b64decode(s,validate=True).startswith(b'\x89PNG') for s in images)
print('Four distinct pages, PNG assets and speaker notes verified. Only page four changed. HTML is self contained.')
