"""Continuation authenticates v1 failure/recovery and never rewrites its journal."""
import importlib.util,json,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
S=load('switch');D=load('derive-runtime')

class RetryTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.folder=self.root/S.FAILED_FOLDER;self.folder.mkdir()
        self.entry=self.root/'ido-account-erasure-switch-5b70d963327c/run.py';self.entry.parent.mkdir()
        raw=b'x'*162069;self.entry.write_bytes(raw)
        pin=patch.object(S,'FAILED_ENTRY_SHA',D.sha(raw));pin.start();self.addCleanup(pin.stop)
        self.unit=dict(ActiveState='failed',SubState='failed',MainPID='0',ControlPID='0',ExecMainStatus='2')
        def read(path,mode):self.assertEqual(mode,0o400);return path.read_bytes()
        def command(args,timeout):
            self.assertEqual(args[:3],['/usr/bin/systemctl','show',S.FAILED_UNIT])
            return '\n'.join(k+'='+v for k,v in self.unit.items()).encode()
        self.C=types.SimpleNamespace(PRIVATE=self.root,directory=lambda p:self.assertTrue(p.is_dir()),read=read,command=command)
        self.records={
            'failure':dict(phase='backup-and-restore-rehearsal',code='AI_DEPLOY_COMMAND_FAILED',automaticRetry=False),
            'erasure-install-claim':dict(scriptSha256=S.FAILED_SCHEMA_SHA,sourceCommit=D.IMAGE_SOURCE,restoreRehearsed=True,automaticRetry=False,atomic=True,publicErasureAdmissionEnabled=False),
            'intent':dict(scope=dict(operation=S.FAILED_FOLDER,beforeManifest=D.PARENT,beforeImage=D.OLD_IMAGE,afterImage=D.IMAGE)),
            'recovered-old':dict(runtime='before',manifestSha256=D.PARENT,servicesHealthy=True,admissionOpen=True,accountErasureApiLive=False,
                publicErasureAdmissionEnabled=False,erasureWorkerStarted=False,automaticDatabaseRestore=False,retentionOwner='creation-review20',schemaChanges=None)}
        self.write()
    def write(self):
        for n,v in self.records.items():(self.folder/(n+'.json')).write_text(json.dumps(v))
    def test_known_failure_accepted_without_changing_prior_files(self):
        before={p:(p.read_bytes(),p.stat().st_mtime_ns) for p in self.root.rglob('*') if p.is_file()}
        self.assertTrue(S.verify_failed_attempt(self.C,D))
        self.assertEqual(before,{p:(p.read_bytes(),p.stat().st_mtime_ns) for p in before})
        self.assertNotEqual(S.FOLDER,S.FAILED_FOLDER)
    def test_active_or_unconfirmed_old_task_is_refused(self):
        for key,value in [('ActiveState','activating'),('MainPID','1'),('ControlPID','2'),('ExecMainStatus','0')]:
            original=self.unit[key];self.unit[key]=value
            with self.subTest(key=key),self.assertRaisesRegex(ValueError,'NOT_STOPPED'):S.verify_failed_attempt(self.C,D)
            self.unit[key]=original
    def test_changed_entry_rejected(self):
        self.entry.write_bytes(b'y'*162069)
        with self.assertRaisesRegex(ValueError,'ENTRY_CHANGED'):S.verify_failed_attempt(self.C,D)
    def test_changed_failure_or_claim_rejected(self):
        for name,key,value in [('failure','phase','start-new'),('failure','automaticRetry',True),
                ('erasure-install-claim','atomic',False),('erasure-install-claim','scriptSha256','0'*64)]:
            original=self.records[name][key];self.records[name][key]=value;self.write()
            with self.subTest(key=key),self.assertRaises(ValueError):S.verify_failed_attempt(self.C,D)
            self.records[name][key]=original;self.write()
    def test_unconfirmed_recovery_refused(self):
        for key,value in [('admissionOpen',False),('publicErasureAdmissionEnabled',True),('erasureWorkerStarted',True),
                ('runtime','after'),('manifestSha256','0'*64),('servicesHealthy',1)]:
            original=self.records['recovered-old'][key];self.records['recovered-old'][key]=value;self.write()
            with self.subTest(key=key),self.assertRaisesRegex(ValueError,'RECOVERY_UNCONFIRMED'):S.verify_failed_attempt(self.C,D)
            self.records['recovered-old'][key]=original;self.write()
    def test_forward_or_unknown_outcome_refused(self):
        for name in ['complete','recovery-required','stop-claim','erasure-installed-closed','mobile-auth-install-claim','mobile-auth-verified']:
            path=self.folder/(name+'.json');path.write_text('{}')
            with self.subTest(name=name),self.assertRaisesRegex(ValueError,'OUTCOME_CHANGED'):S.verify_failed_attempt(self.C,D)
            path.unlink()

if __name__=='__main__':unittest.main()
