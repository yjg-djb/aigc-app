"""Local-only release packaging tests. No host connection, Docker calls, or credentials."""
import copy
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('erasure_prepare', HERE/'prepare.py')
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
B = types.ModuleType('builder'); exec(compile(P.builder(), 'build-images.py', 'exec'), B.__dict__)
COMMIT = '3f39f20b28bb82661c7a824e30d4eb6f2ad18bc6'
NEW = 'sha256:'+'a'*64

class Docker:
    def __init__(self, inputs):
        self.inputs, self.calls, self.builds = inputs, [], 0
        def parent(id): return dict(Id=id, Os='linux', Architecture='amd64', RootFS={'Layers':['base']}, Config={'User':'1000:1000','Labels':{'base':'true'}})
        self.images={B.API_PARENT:parent(B.API_PARENT),B.AGENT_PARENT:parent(B.AGENT_PARENT)}
        image=copy.deepcopy(self.images[B.API_PARENT]);image['Id']=NEW;image['RootFS']['Layers'].append('overlay');image['Config']['Labels'].update(inputs['api']['labels']);self.images[NEW]=image
        self.live={'api':B.API_PARENT,'agent':B.AGENT_PARENT}
        self.parent_proof=B.API_PARENT_PROOF
    def __call__(self,*args,timeout=60):
        self.calls.append(args)
        if args[:3]==('inspect','--type','container'):
            role=args[-1].rsplit('-',1)[1];return json.dumps(dict(image=self.live[role],running=True,deployment=B.DEPLOYMENT,role=role)).encode()
        if args[:2]==('image','inspect'):
            id=B.API_PARENT if args[2]==self.inputs['api']['parentAlias'] else args[2];return json.dumps([self.images[id]]).encode()
        if args[:2] in [('image','ls'),('image','tag')]:return b''
        if args[0]=='build':
            self.builds+=1;Path(args[args.index('--iidfile')+1]).write_text(NEW);return b''
        if args[0]=='run':
            if B.API_PARENT in args and '/app/verify-review28-release-image.mjs' in args:return json.dumps(self.parent_proof).encode()
            if B.AGENT_PARENT in args and '/app/verify-creation-review12-agent.py' in args:return json.dumps(B.AGENT_PARENT_PROOF).encode()
            if NEW in args and '/app/verify-display-erasure-image.mjs' in args:
                return json.dumps({**B.API_PARENT_PROOF,'displayErasureCompatibility':True,'status':'display-erasure-api-source-verified',
                    'sourceCommit':COMMIT,'serverFiles':607,'changedServerFiles':3,'addedServerFiles':3}).encode()
        raise AssertionError(args)

class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.contents,cls.server,cls.manifest,cls.raw=P.assemble(COMMIT);cls.inputs=json.loads(cls.raw)
    def setUp(self):
        self.folder=Path(tempfile.mkdtemp(prefix='ido-erasure-package-'));self.addCleanup(shutil.rmtree,self.folder)
        for name,raw in self.contents.items():
            path=self.folder/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
        runtime=dict(directory=str(B.BEFORE),manifestSha256=B.RUNTIME_MANIFEST,templateSha256=B.RUNTIME_TEMPLATE,verifiedFiles=108)
        for p in [patch.object(B,'public_runtime',return_value=runtime),patch.object(B.sys,'platform','linux'),
                  patch.object(B.os,'geteuid',lambda:0,create=True),patch.object(B.socket,'gethostname',return_value='ido-staging-app-01'),
                  patch.object(B.os,'fchmod',getattr(B.os,'fchmod',lambda *args:None),create=True)]:
            p.start();self.addCleanup(p.stop)
    def run_build(self,docker):
        with patch.object(B,'docker',docker):return B.build(self.folder/'context',P.sha(self.raw),self.folder/'receipt.json')
    def test_exact_observed_baseline_and_six_file_scope(self):
        observed=json.loads((P.ROOT/'ops/flatten-api-20261104/observed-flatten-receipt.json').read_bytes())['receipt']
        self.assertEqual(B.API_PARENT,observed['flatImage']);self.assertEqual(B.API_PARENT_PROOF,observed['apiProof'])
        self.assertEqual(B.API_PARENT_SOURCE,P.PARENT_SOURCE)
        source=json.loads(self.manifest);self.assertEqual((source['serverFiles'],source['changedServerFiles'],source['addedServerFiles']),(607,3,3))
        paths=[n for n in self.contents if '/payload/server/' in n]
        self.assertEqual(len(paths),6);self.assertFalse(any('/apps/mobile/' in n for n in self.contents))
    def test_successful_build_changes_no_service_or_database(self):
        docker=Docker(self.inputs);receipt=self.run_build(docker)
        self.assertEqual(receipt['status'],'display-erasure-images-built-not-deployed')
        self.assertEqual(receipt['apiImage'],NEW);self.assertEqual(docker.builds,1)
        for flag in ['servicesChanged','databaseWrites','mobileBuilds','paidCalls']:self.assertFalse(receipt[flag])
        self.assertFalse(any(c[0] in ('stop','rm','start','restart','exec','compose','push') for c in docker.calls))
    def test_live_image_drift_refuses_before_build(self):
        docker=Docker(self.inputs);docker.live['api']=NEW
        with self.assertRaisesRegex(ValueError,'LIVE_API_CHANGED'):self.run_build(docker)
        self.assertEqual(docker.builds,0)
    def test_parent_proof_drift_refuses_before_build(self):
        docker=Docker(self.inputs);docker.parent_proof={**docker.parent_proof,'accountDeletion':False}
        with self.assertRaisesRegex(ValueError,'API_PARENT_PROOF'):self.run_build(docker)
        self.assertEqual(docker.builds,0)
    def test_changed_archive_file_refuses_before_build(self):
        (self.folder/'context/api/payload/server/storage/postgres/account-display-erasure.ts').write_text('changed')
        docker=Docker(self.inputs)
        with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):self.run_build(docker)
        self.assertEqual(docker.builds,0)
    def test_image_configuration_drift_refuses_receipt(self):
        docker=Docker(self.inputs);docker.images[NEW]['Config']['Env']=['UNEXPECTED=true']
        with self.assertRaisesRegex(ValueError,'IMAGE_CONFIG_CHANGED'):self.run_build(docker)
        self.assertFalse((self.folder/'receipt.json').exists())
    def test_existing_receipt_is_never_overwritten(self):
        (self.folder/'receipt.json').write_text('{}');docker=Docker(self.inputs)
        with self.assertRaisesRegex(ValueError,'RECEIPT_ALREADY_EXISTS'):self.run_build(docker)
        self.assertEqual(docker.builds,0)
    def test_sealed_bytes_match_deliverable(self):
        out=Path(r'C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/deliverables/display-erasure-release-20261106-v2')
        if not out.is_dir():self.skipTest('Operator artifact lives outside repository')
        expected=json.loads((out/'image-handoff.json').read_bytes())
        packed=P.old_exporter().tar_bytes(self.contents)
        self.assertEqual(P.sha(packed),expected['archiveSha256']);self.assertEqual(packed,(out/P.FILENAME).read_bytes())

if __name__=='__main__':unittest.main()
