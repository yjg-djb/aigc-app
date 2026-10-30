"""Pure archive validation only; no Docker/SQL/main() invocation in these tests."""
import hashlib,importlib.util,io,json,sys,types,unittest,zipfile
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'));m=importlib.util.module_from_spec(spec)
 # Windows has no fcntl. The pure archive validator does not use it; any accidental call fails.
 with patch.dict(sys.modules,{'fcntl':types.SimpleNamespace()}):spec.loader.exec_module(m)
 return m
I=load('install')
class ArchiveTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.manifest=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'))
  # Tiny synthetic payload: size/digest constraints are recalculated to test the parser.
  cls.files={n:(HERE/n).read_bytes() for n in ('install.py','publish.sql','verify.sql','withdraw-new.sql')}
  cls.manifest['files']=[dict(name=sku+ext,bytes=1,sha256=I.sha(b'x')) for sku in I.SKUS for ext in ('.jpg','.mp4')]
  cls.files.update({f['name']:b'x' for f in cls.manifest['files']});cls.files['manifest.json']=json.dumps(cls.manifest).encode()
 def packed(self,files=None,duplicate=False):
  stream=io.BytesIO()
  with zipfile.ZipFile(stream,'w') as z:
   for n,raw in (files or self.files).items():z.writestr(n,raw)
   if duplicate:z.writestr('manifest.json',self.files['manifest.json'])
  return stream.getvalue()
 def test_valid_exact_batch(self):
  raw=self.packed();m,_=I.validate_archive(raw,I.sha(raw));self.assertEqual(len(m['items']),5)
 def test_changed_upload(self):
  raw=self.packed()
  with self.assertRaisesRegex(RuntimeError,'ARCHIVE_DIGEST'):I.validate_archive(raw,'0'*64)
 def test_extra_path_or_duplicate(self):
  for raw in [self.packed({**self.files,'../foreign':b'x'}),self.packed(duplicate=True)]:
   with self.assertRaisesRegex(RuntimeError,'ARCHIVE_MEMBERS'):I.validate_archive(raw,I.sha(raw))
 def test_changed_media(self):
  raw=self.packed({**self.files,I.SKUS[0]+'.mp4':b'y'})
  with self.assertRaisesRegex(RuntimeError,'MEDIA_CHANGED'):I.validate_archive(raw,I.sha(raw))
 def test_changed_sql(self):
  raw=self.packed({**self.files,'publish.sql':b'SELECT 1;'})
  with self.assertRaisesRegex(RuntimeError,'CODE_CHANGED'):I.validate_archive(raw,I.sha(raw))
 def test_consumer_publisher_or_invented_product_refused(self):
  for change in [dict(publisherId='unapproved'),dict(items=[{**self.manifest['items'][0],'relatedProductIds':['fake']}]+self.manifest['items'][1:])]:
   raw=self.packed({**self.files,'manifest.json':json.dumps({**self.manifest,**change}).encode()})
   with self.assertRaisesRegex(RuntimeError,'MANIFEST_SCOPE|MANIFEST_POSTS'):I.validate_archive(raw,I.sha(raw))
if __name__=='__main__':unittest.main()
