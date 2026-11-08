"""New release checks in addition to the inherited full switch/recovery suite. Synthetic local fixtures only."""
import copy, importlib.util, json, os, socket, tempfile, types, unittest
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
T=load(HERE/'test_switch.py');D,S=T.D,T.S
RUN=load(HERE/'run-template.py')
ROOT=HERE.parents[1]

class ErasureChecks(unittest.TestCase):
    def host(self):
        base=T.load(ROOT/'ops/management/switch-management-login-runtime.py')
        H=S.host_class(base,D,T.expected,{}, {},types.SimpleNamespace(),lambda c:None,'')
        return H.__new__(H)
    def test_catalog_reads_no_accounts_and_refuses_any_drift(self):
        h=self.host();seen=[]
        with patch.object(S,'DATABASE',types.SimpleNamespace(query=lambda h,sql:seen.append(sql) or dict(S.ERASURE_CATALOG))):
            self.assertTrue(h.erasure_catalog())
        self.assertEqual(seen,[S.ERASURE_CATALOG_SQL])
        for field in S.ERASURE_CATALOG:
            wrong={**S.ERASURE_CATALOG,field:not S.ERASURE_CATALOG[field]}
            with self.subTest(field=field),patch.object(S,'DATABASE',types.SimpleNamespace(query=lambda h,sql:wrong)):
                with self.assertRaisesRegex(ValueError,'ERASURE_CATALOG_CHANGED'):h.erasure_catalog()
        self.assertNotIn('FROM public.account_deletion_requests',S.ERASURE_CATALOG_SQL)
        for keyword in ('DELETE ','UPDATE ','INSERT ','DROP ','ALTER '):self.assertNotIn(keyword,S.ERASURE_CATALOG_SQL.upper())
    def test_unauthenticated_routes_require_auth_without_touching_an_account(self):
        h=self.host();seen=[]
        h.https=lambda method,path,**kw:seen.append((method,path)) or (401,b'{}')
        self.assertTrue(h.account_deletion_health())
        self.assertEqual(seen,[('GET','/api/account'),('POST','/api/account/deletion')])
        for status in (200,404,500,503):
            h.https=lambda *a,**kw:(status,b'{}')
            with self.subTest(status=status),self.assertRaisesRegex(ValueError,'ACCOUNT_DELETION_ROUTE_NOT_LIVE'):h.account_deletion_health()
    def test_erasure_checks_precede_success_and_failure_restores_once(self):
        helper=T.LifecycleTests();self.addCleanup(helper.doCleanups)
        for method in ('erasure_catalog','account_deletion_health'):
            with self.subTest(method=method):
                h,events=helper.make()
                def fail():events.append(method);raise ValueError('ERASURE_PROBE_FAILED')
                setattr(h,method,fail)
                result=h.apply()
                self.assertEqual(result['status'],'mainline-restored-old')
                self.assertEqual(events.count('start-before'),1)
                self.assertNotIn('complete',events)
                self.assertNotIn('retention-takeover',events)
        h,events=helper.make();h.apply()
        self.assertLess(events.index('erasure_catalog'),events.index('gate-open'))
        self.assertLess(events.index('account_deletion_health'),events.index('complete'))

class ImageChecks(unittest.TestCase):
    def fixture(self):
        receipt=json.loads((HERE/'observed-image-receipt.json').read_bytes())
        value=dict(imageReceipt=receipt,imageInputs=json.loads((ROOT/'image-inputs.json').read_bytes()))
        def image(id):return dict(Id=id,Os='linux',Architecture='amd64',RootFS={'Layers':['base','flat-metadata']},Config={'User':'1000:1000','Labels':{'base':'true'}})
        images={id:image(id) for id in (D.OLD_IMAGE,D.IMAGE,D.AGENT_IMAGE)}
        images[D.IMAGE]['RootFS']['Layers'].append('erasure-overlay')
        images[D.IMAGE]['Config']['Labels'].update(value['imageInputs']['api']['labels'])
        calls=[]
        def transient(args,id,**kw):
            calls.append((args,id,kw))
            return json.dumps(receipt['apiProof' if id==D.IMAGE else 'agentProof']).encode()
        C=types.SimpleNamespace(inspect=lambda kind,id:images[id],transient=transient)
        return C,value,{'build-images.py':(ROOT/'build-images.py').read_bytes()},images,calls
    def test_verifies_successor_and_full_offline_proofs_without_network(self):
        C,value,files,images,calls=self.fixture();RUN.verify_images(C,D,value,files)
        self.assertEqual([c[1] for c in calls],[D.IMAGE,D.AGENT_IMAGE])
        self.assertIn('/app/verify-display-erasure-image.mjs',calls[0][0])
        for args,_,kwargs in calls:
            self.assertTrue(all(flag in args for flag in ('--pull=never','--network=none','--read-only','--cap-drop=ALL')))
    def test_missing_or_foreign_layers_config_labels_and_proof_are_refused(self):
        for field in ('id','layers','config','labels','proof'):
            C,value,files,images,calls=self.fixture()
            if field=='id':images[D.IMAGE]['Id']=D.OLD_IMAGE
            if field=='layers':images[D.IMAGE]['RootFS']['Layers']=['foreign','overlay']
            if field=='config':images[D.IMAGE]['Config']['User']='root'
            if field=='labels':images[D.IMAGE]['Config']['Labels']['foreign']='yes'
            if field=='proof':C.transient=lambda *a,**kw:b'{}'
            with self.subTest(field=field),self.assertRaises(ValueError):RUN.verify_images(C,D,value,files)

@unittest.skipUnless(hasattr(os,'geteuid') and os.geteuid()==0,'disposable Linux only')
class ReceiptFiles(unittest.TestCase):
    def setUp(self):
        if not Path('/.dockerenv').exists() or socket.gethostname().split('.')[0]=='ido-staging-app-01':raise RuntimeError('NEVER_RUN_ON_SERVER')
        self.temp=tempfile.TemporaryDirectory(prefix='erasure-receipt-test-',dir='/var/tmp');self.addCleanup(self.temp.cleanup)
        self.folder=Path(self.temp.name);self.folder.chmod(0o700)
        p=patch.object(RUN,'RECEIPT_FOLDER',self.folder.name);p.start();self.addCleanup(p.stop)
        self.file=self.folder/'receipt.json';self.raw=(HERE/'observed-image-receipt.json').read_bytes()
        self.file.write_bytes(self.raw);self.file.chmod(0o600)
    def test_reads_exact_receipt_then_refuses_links_or_bad_modes(self):
        self.assertEqual(RUN.read_image_receipt(),json.loads(self.raw))
        self.file.chmod(0o644)
        with self.assertRaisesRegex(ValueError,'RECEIPT_UNSAFE'):RUN.read_image_receipt()
        self.file.chmod(0o600);renamed=self.folder/'actual.json';self.file.rename(renamed);self.file.symlink_to(renamed)
        with self.assertRaises(OSError):RUN.read_image_receipt()
    def test_refuses_shared_job_folder_and_hard_link(self):
        self.folder.chmod(0o755)
        with self.assertRaisesRegex(ValueError,'RECEIPT_JOB_UNSAFE'):RUN.read_image_receipt()
        self.folder.chmod(0o700);os.link(self.file,self.folder/'extra.json')
        with self.assertRaisesRegex(ValueError,'RECEIPT_UNSAFE'):RUN.read_image_receipt()
    def test_refuses_overlarge_or_invalid_json(self):
        self.file.write_bytes(b' '*16385)
        with self.assertRaisesRegex(ValueError,'RECEIPT_UNSAFE'):RUN.read_image_receipt()
        self.file.write_bytes(b'{')
        with self.assertRaises(ValueError):RUN.read_image_receipt()

if __name__=='__main__':unittest.main(verbosity=2)
