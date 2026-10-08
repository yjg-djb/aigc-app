import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

spec=importlib.util.spec_from_file_location('studio_host',Path(__file__).with_name('host-template.py'))
H=importlib.util.module_from_spec(spec);spec.loader.exec_module(H)
class HostTests(unittest.TestCase):
    def test_runtime_pin_refuses_before_loading_any_parser(self):
        C=SimpleNamespace(read=Mock(return_value=b'{}'))
        with self.assertRaisesRegex(ValueError,'STUDIO_RUNTIME_CHANGED'):H.verify_runtime(C)
    def test_exact_manifest_does_not_allow_changed_runtime_file(self):
        manifest=dict(executionId='id',destination=str(H.RUNTIME),newTemplateSha256=H.TEMPLATE_SHA,files={'runtime/parser.py':dict(bytes=4,sha256=H.sha(b'good'))})
        raw=json.dumps(manifest).encode();C=SimpleNamespace(ID='id',read=Mock(side_effect=[raw,b'evil']))
        with patch.object(H,'MANIFEST_SHA',H.sha(raw)),self.assertRaisesRegex(ValueError,'STUDIO_RUNTIME_FILE_CHANGED'):H.verify_runtime(C)
    def fixture(self):
        frame=bytearray(b'{"synthetic":true}');secret=SimpleNamespace(frame=Mock(return_value=frame),close=Mock())
        result=dict(status='studio-models-imported',batchId=H.BATCH,modelCount=4,generationCalls=0,userCreditCharges=0,moderationPosts=4)
        C=SimpleNamespace(credentials=Mock(return_value=secret),canonical=lambda v:json.dumps(v).encode(),docker=Mock(return_value=json.dumps(result).encode()))
        files={'import.mjs':b'export async function run(){}','manifest.json':b'{}',**{'assets/'+str(i)+'.webp':b'image' for i in range(4)}}
        return C,secret,frame,files
    def test_credentials_go_only_to_stdin_and_are_wiped(self):
        C,secret,frame,files=self.fixture();result=H.dispatch(C,files,'a'*64)
        args,raw=C.docker.call_args.args
        self.assertNotIn('synthetic',str(args));self.assertTrue(all(b==0 for b in raw));self.assertTrue(all(b==0 for b in frame))
        secret.close.assert_called_once();self.assertEqual(result['modelCount'],4)
    def test_failed_dispatch_also_wipes_credentials(self):
        C,secret,frame,files=self.fixture();C.docker.side_effect=ValueError('LOST_REPLY')
        with self.assertRaisesRegex(ValueError,'LOST_REPLY'):H.dispatch(C,files,'a'*64)
        self.assertTrue(all(b==0 for b in frame));secret.close.assert_called_once();self.assertEqual(C.docker.call_count,1)
    def test_excess_review_or_wrong_batch_cannot_report_success(self):
        for change in (dict(moderationPosts=5),dict(batchId='other'),dict(userCreditCharges=1)):
            C,secret,frame,files=self.fixture();result=json.loads(C.docker.return_value);result.update(change);C.docker.return_value=json.dumps(result).encode()
            with self.assertRaisesRegex(ValueError,'STUDIO_IMPORT_UNCONFIRMED'):H.dispatch(C,files,'a'*64)
if __name__=='__main__':unittest.main()
