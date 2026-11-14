"""No Docker: explicit uncertain-load and exact-owned cleanup boundaries."""
import importlib.util
import json
import hashlib
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
SPEC=importlib.util.spec_from_file_location('local_roundtrip_cleanup',HERE/'run_local_flatten.py')
M=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(M)
IMAGE='sha256:'+'a'*64
TAG='ido-flat-local:synthetic-owned'

class CleanupTests(unittest.TestCase):
    def run_case(self,present,complete,tags=None):
        M.OWN_IMAGES=[dict(id=IMAGE,tag=TAG,loadResponseComplete=complete)]
        commands=[]
        def memory(step,args):
            if step.startswith('owned-container-list'):return b''
            if step=='owned-image-presence':return (IMAGE+'\n').encode() if present else b''
            if step=='owned-image-reference':return json.dumps({'id':IMAGE,'tags':[TAG] if tags is None else tags}).encode()
            if step=='image-list-after-removal':return b''
            raise AssertionError(step)
        with patch.object(M,'memory_command',side_effect=memory),patch.object(M.O,'command',side_effect=lambda name,args:commands.append(args)):
            errors=M.cleanup()
        return errors,commands

    def test_known_complete_absent_needs_no_remove(self):
        errors,commands=self.run_case(False,True)
        self.assertEqual(errors,[]);self.assertEqual(commands,[])

    def test_known_owned_present_removed_by_immutable_id(self):
        errors,commands=self.run_case(True,True)
        self.assertEqual(errors,[]);self.assertEqual(commands,[['image','rm',IMAGE]])

    def test_unknown_load_absence_does_not_claim_cleaned(self):
        errors,commands=self.run_case(False,False)
        self.assertEqual(errors,['ROUNDTRIP_IMAGE_CLEANUP_FAILED']);self.assertEqual(commands,[])

    def test_unknown_load_owned_present_is_removed_but_still_unknown(self):
        errors,commands=self.run_case(True,False)
        self.assertEqual(errors,['ROUNDTRIP_IMAGE_CLEANUP_FAILED']);self.assertEqual(commands,[['image','rm',IMAGE]])

    def test_conflicting_tags_never_removed(self):
        errors,commands=self.run_case(True,True,[TAG,'unrelated:latest'])
        self.assertEqual(errors,['ROUNDTRIP_IMAGE_CLEANUP_FAILED']);self.assertEqual(commands,[])

class FreshSaveTests(unittest.TestCase):
    def test_fresh_source_needs_no_historical_archive(self):
        data=b'fixed-cached-archive'
        binding={'fixture':'fresh'}
        def save(args,out,max_bytes,seconds):
            self.assertEqual(args,[M.C.DOCKER,'--context','desktop-linux','image','save',M.C.IMAGE])
            self.assertEqual(max_bytes,M.M.A.DEFAULT_LIMITS['archiveBytes'])
            out.write(data)
            return dict(code='LOCAL_SAVE_COMPLETE',bytesWritten=len(data),sha256=hashlib.sha256(data).hexdigest(),cleanupErrors=[])
        with tempfile.TemporaryDirectory() as tmp,patch.object(M.C,'capture',side_effect=save),patch.object(M.C,'binding',return_value=binding):
            root=Path(tmp)
            source,result=M.acquire_source(root,binding)
            self.assertEqual(source,root/'source.tar');self.assertEqual(source.read_bytes(),data)
            self.assertEqual(json.loads((root/'source-binding.json').read_bytes()),binding)
            self.assertEqual(result['code'],'LOCAL_SAVE_COMPLETE')
            self.assertEqual(set(x.name for x in root.iterdir()),{'source.tar','save-process.json','source-binding.json'})

    def test_failed_fresh_save_retains_partial_evidence(self):
        def fail(args,out,max_bytes,seconds):
            out.write(b'partial')
            return dict(code='LOCAL_SAVE_TIMEOUT',bytesWritten=7,sha256=hashlib.sha256(b'partial').hexdigest(),cleanupErrors=[])
        with tempfile.TemporaryDirectory() as tmp,patch.object(M.C,'capture',side_effect=fail),patch.object(M.C,'binding') as inspect:
            root=Path(tmp)
            with self.assertRaisesRegex(RuntimeError,'ROUNDTRIP_SOURCE_SAVE_FAILED'):M.acquire_source(root,{})
            self.assertEqual((root/'source.tar').read_bytes(),b'partial')
            self.assertEqual(json.loads((root/'save-process.json').read_bytes())['code'],'LOCAL_SAVE_TIMEOUT')
            inspect.assert_not_called()

if __name__=='__main__':unittest.main(verbosity=2)
