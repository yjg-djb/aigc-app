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

    def test_recorded_image_matches_both_wrapped_screenshot_lines(self):
        RUN,_,value=self.sealed()
        image='sha256:66515b6db4640850'+'f968d6686823e6373e028b05b9eb5474516ff8d9398294e7'
        self.assertEqual(value['imageReceipt']['apiImage'],image)
        RUN.validate_receipt_pins(value['imageReceipt'])

    def test_original_62_digit_error_is_rejected_even_when_both_pins_agree(self):
        original=P.blob
        good=b'sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7'
        bad=b'sha256:66515b6db4640850f968d66823e6373e028b05b9eb5474516ff8d9398294e7'
        def corrupted(commit,name):
            raw=original(commit,name)
            return raw.replace(good,bad) if name.endswith(('observed-image-receipt.json','derive-runtime.py')) else raw
        with patch.object(P,'blob',corrupted),self.assertRaisesRegex(ValueError,'IMAGE_DIGEST_INVALID'):
            P.assemble('f'*40,self.old,{})

    def test_every_image_pin_requires_exactly_64_lowercase_hex_digits(self):
        RUN,_,value=self.sealed()
        for field in ('apiImage','apiParentImage','agentImage','agentParentImage'):
            for invalid in ('sha256:'+'a'*62,'sha256:'+'a'*65,'sha256:'+'G'*64,'sha256:'+'A'*64,None):
                receipt={**value['imageReceipt'],field:invalid}
                with self.subTest(field=field,invalid=invalid),self.assertRaisesRegex(ValueError,'IMAGE_DIGEST_INVALID'):
                    RUN.validate_receipt_pins(receipt)

    def test_mismatches_report_only_known_paths_and_reject_type_drift(self):
        RUN,_,value=self.sealed();actual=copy.deepcopy(value['imageReceipt'])
        actual['apiImage']='private-value';actual['apiProof']['accountDeletion']=False
        actual['unknown-sensitive-field']='private-value'
        with patch.object(RUN,'read_image_receipt',lambda:actual),patch('builtins.print') as out:
            with self.assertRaisesRegex(ValueError,'BUILD_RECEIPT_CHANGED'):RUN.require_build_receipt(value['imageReceipt'])
        message=json.loads(out.call_args.args[0])
        self.assertEqual(set(message['fields']),{'receipt.$extraKeys','receipt.apiImage','receipt.apiProof.accountDeletion'})
        self.assertNotIn('private-value',str(message));self.assertNotIn('unknown-sensitive-field',str(message))
        actual=copy.deepcopy(value['imageReceipt']);actual['databaseWrites']=False
        self.assertEqual(RUN.receipt_difference_paths(value['imageReceipt'],actual),['receipt.databaseWrites'])

    def test_exact_successful_receipt_passes_before_continuing(self):
        RUN,_,value=self.sealed()
        with patch.object(RUN,'read_image_receipt',lambda:copy.deepcopy(value['imageReceipt'])):
            RUN.require_build_receipt(value['imageReceipt'])

if __name__=='__main__':unittest.main(verbosity=2)
