"""Validate the sealed controller and its exact build receipt gate before service staging."""
import copy,gzip,importlib.util,json,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent;ROOT=HERE.parents[1]
def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
P=load(HERE/'prepare-switch.py')

class Packaging(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.destination=Path(self.temp.name)
        p=patch.object(P,'blob',lambda commit,name:(ROOT/name).read_bytes());p.start();self.addCleanup(p.stop)
        runtime=ROOT/'.tmp/live-review31';manifest=json.loads((runtime/'ai-deployment-manifest.json').read_bytes())
        self.old={n:(runtime/n).read_bytes() for n in ['ai-deployment-manifest.json',*manifest['files']]}
    def sealed(self):
        raw,expected,value=P.assemble('f'*40,self.old,{})
        RUN=types.ModuleType('sealed');RUN.__file__='/sealed/run.py';exec(compile(raw,RUN.__file__,'exec'),RUN.__dict__)
        return RUN,expected,value
    def test_export_round_trip_and_launcher_compile(self):
        report=P.export('f'*40,self.old,{},self.destination)
        packed=(self.destination/P.FILENAME).read_bytes()
        self.assertEqual(P.sha(packed),report['archiveSha256'])
        self.assertEqual(P.sha(gzip.decompress(packed)),report['scriptSha256'])
        RUN,expected,value=self.sealed();decoded,files=RUN.payload()
        self.assertEqual(decoded,value)
        self.assertEqual(value['runtimeManifestSha256'],P.sha(expected['ai-deployment-manifest.json']))
        self.assertEqual(RUN.RECEIPT_FOLDER,'ido-display-erasure-images-3f39f20b28bb')
        self.assertEqual(value['imageReceipt']['runtime']['directory'],'/srv/ido-mobile-candidate-v1/creation-review31-20261104-v1')
    def test_damaged_bundle_or_image_archive_is_refused(self):
        RUN,expected,value=self.sealed();RUN.BUNDLE_SHA='0'*64
        with self.assertRaises(ValueError):RUN.payload()
        with patch.object(P,'IMAGE_ARCHIVE_SHA','0'*64),self.assertRaisesRegex(ValueError,'IMAGE_ARCHIVE_CHANGED'):P.assemble('f'*40,self.old,{})
    def test_changed_receipt_is_rejected_before_any_staging(self):
        RUN,expected,value=self.sealed();real_load=RUN.load;calls=[]
        C=types.SimpleNamespace(target=lambda:None)
        RUN.load=lambda name,raw,path:C if name=='mainline_common' else real_load(name,raw,path)
        RUN.stage=lambda *args:calls.append('STAGE')
        for field,changed in (('servicesChanged',True),('apiImage',value['imageReceipt']['apiParentImage']),('databaseWrites',1)):
            receipt={**value['imageReceipt'],field:changed}
            with self.subTest(field=field),patch.object(RUN,'read_image_receipt',lambda:receipt):
                with self.assertRaisesRegex(ValueError,'BUILD_RECEIPT_CHANGED'):RUN.main('switch-creation-review32-service')
        self.assertEqual(calls,[])
    def test_parent_manifest_tampering_blocks_derivation(self):
        old={**self.old,'ai-deployment-manifest.json':self.old['ai-deployment-manifest.json']+b'\n'}
        with self.assertRaisesRegex(ValueError,'PARENT_MANIFEST_CHANGED'):P.assemble('f'*40,old,{})

if __name__=='__main__':unittest.main(verbosity=2)
