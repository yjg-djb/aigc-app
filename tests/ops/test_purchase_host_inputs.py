"""Real Progress/lock/current credential parsers; explicit host/Docker fixtures."""
import copy
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

import test_purchase_stop as F

M = F.load(F.ROOT / 'ops/designer-orders/purchase-host-inputs.py')


class HostInputsTests(unittest.TestCase):
    setUpClass = classmethod(F.StopTests.setUpClass.__func__)

    def setUp(self):
        self.fixture = F.StopTests()
        self.fixture.files = self.files
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        f = self.fixture
        os.close(f.fd)
        f.fd = os.open(f.lock, os.O_RDWR)  # Release fixture lease before real Progress acquires it.
        self.C = M.R.module('actual_common', f.current_files['operations/deployment-common.py'], Path('/fixed/common.py'))
        self.C.PRIVATE = f.root
        self.C.target = lambda: None
        self.C.directory = f.common.directory
        original_read = f.common.read
        self.prepared = {'ai-deployment-manifest.json': b'fixture-manifest', 'runtime/linux-admission.py': b'fixture-gate'}
        def read(path, *args, **kwargs):
            if path.is_relative_to(Path(M.D.AFTER)):
                return self.prepared[path.relative_to(M.D.AFTER).as_posix()]
            if path.parent == Path('/etc/ido-mobile-candidate-v1'):
                return b'encrypted-fixture'
            return original_read(path, **{k:v for k,v in kwargs.items() if k=='mode'})
        self.C.read = read
        self.C.inspect = lambda kind, identifier: dict(Id=identifier, Os='linux', Architecture='amd64',
            Config={'User':'1000:1000'}, RootFS={'Layers':['fixed']})
        self.C.docker = lambda *args, **kwargs: b''
        value = {**f.initial, 'format':'ido-ai-deployment-progress-v1', 'executionId':M.R.ID,
                 'manifestSha256':M.PROGRESS_MANIFEST, 'phase':'opened', 'revision':287}
        f.path.write_bytes(self.C.canonical(value))
        self.initial = f.path.read_bytes()
        self.patch(M, 'BASELINE', dict(baseline_sha256=M.R.sha(self.C.canonical(value)),
                                     baseline_revision=287, baseline_phase='opened'))
        self.patch(M.R, 'CurrentRuntime', lambda common:f.runtime)
        self.patch(M, 'read_receipt', lambda:b'fixed-receipt')
        self.patch(M.D, 'receipt_image', lambda *args:M.IMAGE)
        self.patch(M.D, 'derive', lambda *args:self.prepared.copy())
        self.patch(M, 'MANIFEST', M.R.sha(self.prepared['ai-deployment-manifest.json']))
        self.patch(M, 'CONFIGURATION', f.runtime.configuration())
        self.patch(M.I, 'verify_successor', lambda *args:None)
        self.patch(M.K, 'HostKey', lambda common:types.SimpleNamespace(check=lambda:None))
        real_module=M.R.module
        self.patch(M.R, 'module', lambda name,*args,**kwargs:
            types.SimpleNamespace(verify=lambda:False) if name=='prepared_gate' else real_module(name,*args,**kwargs))
        self.verified = True
        self.inputs = None
        self.addCleanup(self.close)

    def patch(self, target, name, value):
        item=patch.object(target,name,value);item.start();self.addCleanup(item.stop)

    def close(self):
        if self.inputs is not None:self.inputs.close()

    def new(self):
        self.inputs=M.HostInputs(self.C,lambda:self.verified)
        return self.inputs

    def test_check_preserves_progress_and_loads_current_private_modules_without_decrypt(self):
        self.C.systemd_secret=lambda *args:self.fail('check must not decrypt')
        result=self.new().check()
        self.assertEqual(result['status'],'purchase-host-inputs-verified')
        self.assertFalse(result['executionReady'])
        self.assertFalse(result['credentialsDecrypted'])
        self.assertEqual(self.fixture.path.read_bytes(),self.initial)
        self.assertEqual({p.name for p in self.fixture.root.glob('*.json')},{'progress.json'})

    def test_changed_baseline_and_missing_lock_do_not_create_or_adopt(self):
        value=json.loads(self.initial);value['revision']+=1
        self.fixture.path.write_bytes(self.C.canonical(value))
        with self.assertRaises(ValueError):self.new()
        self.fixture.path.write_bytes(self.initial)
        self.fixture.lock.unlink()
        with self.assertRaises(FileNotFoundError):self.new()
        self.assertFalse(self.fixture.lock.exists())

    def test_other_owner_and_changed_source_refuse(self):
        import fcntl
        fcntl.flock(self.fixture.fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with self.assertRaises(BlockingIOError):self.new()
        fcntl.flock(self.fixture.fd,fcntl.LOCK_UN)
        self.new();self.verified=False
        with self.assertRaises(ValueError):self.inputs.delivery()

    def test_prior_worker_and_prior_purchase_record_refuse(self):
        context=self.new()
        inspect=self.C.inspect
        self.C.docker=lambda *args,**kwargs:('a'*64).encode()
        self.C.inspect=lambda kind,identifier:dict(Id=identifier,Name='/ido-designer-migration-'+M.R.ID)
        with self.assertRaisesRegex(ValueError,'PURCHASE_PREVIOUS_WORKER_STILL_RUNNING'):context.previous_workers()
        self.C.docker=lambda *args,**kwargs:b''
        self.C.inspect=inspect
        (self.fixture.root/'purchase-session.json').write_bytes(b'{}')
        with self.assertRaises(ValueError):context.check()

    def test_real_private_parser_frames_and_cleanup(self):
        context=self.new()
        _,parser,ai=context.private_modules()
        envelopes={
            'runtime':dict(format='ido-linux-runtime-credentials-v1',executionId=M.R.ID,
                           secrets={name:str(i+1)*64 for i,name in enumerate(parser.NAMES)}),
            'ai':dict(format='ido-ai-credentials-v1',executionId=M.R.ID,secrets=dict(
                ALIYUN_ACCESS_KEY_ID='LTAI'+'A'*20,ALIYUN_SECRET_ACCESS_KEY='B'*32,
                ARK_API_KEY='C'*32,AGENT_SERVICE_TOKEN='d'*64))}
        self.C.systemd_secret=lambda name,op,raw:json.dumps(envelopes[name]).encode()
        result=context.credentials()
        self.assertEqual(result.execution_id,M.R.ID)
        self.assertEqual(result.frame('app-db'),bytearray(b'1'*64+b'\n'))
        self.assertEqual(result.frame('identity-db'),bytearray(b'2'*64+b'\n'))
        ai.validate_frame(result.frame('api'),'api',M.R.ID)
        held=list(result.values.values())
        result.close()
        self.assertTrue(result.closed and all(not any(value) for value in held))
        self.C.systemd_secret=lambda *args:b'invalid-private-input'
        with self.assertRaises(parser.CredentialError):
            # Parser modules are private instances; compare the owned class name
            # below rather than substituting a permissive parser.
            parser.parse_credentials(b'invalid-private-input',M.R.ID)
        with self.assertRaises(Exception) as failure:context.credentials()
        self.assertEqual(type(failure.exception).__name__,'CredentialError')
        self.assertEqual(self.fixture.path.read_bytes(),self.initial)


class ReceiptTests(unittest.TestCase):
    def test_public_receipt_bounded_hashed_no_symlink(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'receipt.json';path.write_bytes(b'public-receipt')
            with patch.object(M,'RECEIPT_PATH',path),patch.object(M,'RECEIPT_SHA',M.R.sha(b'public-receipt')):
                self.assertEqual(M.read_receipt(),b'public-receipt')
                path.write_bytes(b'changed')
                with self.assertRaises(ValueError):M.read_receipt()
                path.unlink();path.symlink_to(Path(folder)/'other')
                with self.assertRaises(OSError):M.read_receipt()


if __name__=='__main__':unittest.main()
