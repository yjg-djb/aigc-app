"""Continuation authenticates the v1 and v2 failures/recoveries and never rewrites their journals."""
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
        self.root=Path(self.temp.name)
        self.folders={'v1':self.root/S.FAILED_FOLDER,'v2':self.root/S.SECOND_FOLDER}
        for folder in self.folders.values():folder.mkdir()
        self.entries={'v1':self.root/'ido-account-erasure-switch-5b70d963327c/run.py','v2':self.root/'ido-account-erasure-switch-80a35e2870ee/run.py'}
        for key,size,attribute in [('v1',162069,'FAILED_ENTRY_SHA'),('v2',S.SECOND_ENTRY_BYTES,'SECOND_ENTRY_SHA')]:
            raw=b'x'*size;self.entries[key].parent.mkdir();self.entries[key].write_bytes(raw)
            pin=patch.object(S,attribute,D.sha(raw));pin.start();self.addCleanup(pin.stop)
        stopped=dict(ActiveState='failed',SubState='failed',MainPID='0',ControlPID='0',ExecMainStatus='2')
        self.units={S.FAILED_UNIT:dict(stopped),S.SECOND_UNIT:dict(stopped)}
        def read(path,mode):self.assertEqual(mode,0o400);return path.read_bytes()
        def command(args,timeout):
            self.assertEqual(args[:2],['/usr/bin/systemctl','show'])
            return '\n'.join(k+'='+v for k,v in self.units[args[2]].items()).encode()
        self.C=types.SimpleNamespace(PRIVATE=self.root,directory=lambda p:self.assertTrue(p.is_dir()),read=read,command=command)
        recovered=dict(runtime='before',manifestSha256=D.PARENT,servicesHealthy=True,admissionOpen=True,accountErasureApiLive=False,
            publicErasureAdmissionEnabled=False,erasureWorkerStarted=False,automaticDatabaseRestore=False,retentionOwner='creation-review20',schemaChanges=None)
        self.records={
            'v1':{'failure':dict(phase='backup-and-restore-rehearsal',code='AI_DEPLOY_COMMAND_FAILED',automaticRetry=False),
                'erasure-install-claim':dict(scriptSha256=S.FAILED_SCHEMA_SHA,sourceCommit=D.IMAGE_SOURCE,restoreRehearsed=True,automaticRetry=False,atomic=True,publicErasureAdmissionEnabled=False),
                'intent':dict(scope=dict(operation=S.FAILED_FOLDER,beforeManifest=D.PARENT,beforeImage=D.OLD_IMAGE,afterImage=D.IMAGE)),
                'recovered-old':dict(recovered)},
            'v2':{'failure':dict(phase='backup-and-restore-rehearsal',code='MAINLINE_RESTORE_FINGERPRINT_MISMATCH',automaticRetry=False),
                'erasure-schema-rehearsal':dict(status='account-erasure-schema-installed-closed',scope='rehearsal'),
                'intent':dict(scope=dict(operation=S.SECOND_FOLDER,beforeManifest=D.PARENT,beforeImage=D.OLD_IMAGE,afterImage=D.IMAGE)),
                'recovered-old':dict(recovered)}}
        self.write()
    def write(self):
        for key,records in self.records.items():
            for n,v in records.items():(self.folders[key]/(n+'.json')).write_text(json.dumps(v))
    def test_known_failures_accepted_without_changing_prior_files(self):
        before={p:(p.read_bytes(),p.stat().st_mtime_ns) for p in self.root.rglob('*') if p.is_file()}
        self.assertTrue(S.verify_failed_attempt(self.C,D))
        self.assertEqual(before,{p:(p.read_bytes(),p.stat().st_mtime_ns) for p in before})
        self.assertNotIn(S.FOLDER,(S.FAILED_FOLDER,S.SECOND_FOLDER))
        self.assertEqual(S.FOLDER,'account-erasure-switch-20261102-v3')
    def test_active_or_unconfirmed_old_task_is_refused(self):
        for unit,prefix in [(S.FAILED_UNIT,'PRIOR'),(S.SECOND_UNIT,'SECOND')]:
            for key,value in [('ActiveState','activating'),('MainPID','1'),('ControlPID','2'),('ExecMainStatus','0')]:
                original=self.units[unit][key];self.units[unit][key]=value
                with self.subTest(unit=unit,key=key),self.assertRaisesRegex(ValueError,prefix+'_TASK_NOT_STOPPED'):S.verify_failed_attempt(self.C,D)
                self.units[unit][key]=original
    def test_changed_entry_rejected(self):
        for key,prefix in [('v1','PRIOR'),('v2','SECOND')]:
            raw=self.entries[key].read_bytes();self.entries[key].write_bytes(b'y'*len(raw))
            with self.subTest(key=key),self.assertRaisesRegex(ValueError,prefix+'_ENTRY_CHANGED'):S.verify_failed_attempt(self.C,D)
            self.entries[key].write_bytes(raw)
    def test_changed_failure_or_claim_rejected(self):
        for attempt,name,key,value in [('v1','failure','phase','start-new'),('v1','failure','automaticRetry',True),
                ('v1','erasure-install-claim','atomic',False),('v1','erasure-install-claim','scriptSha256','0'*64),
                ('v2','failure','code','AI_DEPLOY_COMMAND_FAILED'),('v2','failure','phase','start-new'),('v2','intent','scope',{})]:
            original=self.records[attempt][name][key];self.records[attempt][name][key]=value;self.write()
            with self.subTest(attempt=attempt,key=key),self.assertRaises((ValueError,KeyError)):S.verify_failed_attempt(self.C,D)
            self.records[attempt][name][key]=original;self.write()
    def test_second_attempt_must_not_have_claimed_production_install(self):
        path=self.folders['v2']/'erasure-install-claim.json';path.write_text('{}')
        with self.assertRaisesRegex(ValueError,'SECOND_CLAIM_CHANGED'):S.verify_failed_attempt(self.C,D)
    def test_unconfirmed_recovery_refused(self):
        for attempt,prefix in [('v1','PRIOR'),('v2','SECOND')]:
            for key,value in [('admissionOpen',False),('publicErasureAdmissionEnabled',True),('erasureWorkerStarted',True),
                    ('runtime','after'),('manifestSha256','0'*64),('servicesHealthy',1)]:
                original=self.records[attempt]['recovered-old'][key];self.records[attempt]['recovered-old'][key]=value;self.write()
                with self.subTest(attempt=attempt,key=key),self.assertRaisesRegex(ValueError,prefix+'_RECOVERY_UNCONFIRMED'):S.verify_failed_attempt(self.C,D)
                self.records[attempt]['recovered-old'][key]=original;self.write()
    def test_forward_or_unknown_outcome_refused(self):
        for attempt,prefix in [('v1','PRIOR'),('v2','SECOND')]:
            for name in ['complete','recovery-required','stop-claim','erasure-installed-closed','mobile-auth-install-claim','mobile-auth-verified']:
                path=self.folders[attempt]/(name+'.json');path.write_text('{}')
                with self.subTest(attempt=attempt,name=name),self.assertRaisesRegex(ValueError,prefix+'_OUTCOME_CHANGED'):S.verify_failed_attempt(self.C,D)
                path.unlink()

if __name__=='__main__':unittest.main()
