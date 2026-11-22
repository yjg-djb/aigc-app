"""Actual systemd projection and lost-ack tests; prior business stages synthetic."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import time
import unittest
from unittest.mock import patch
import uuid

import deployment_lease as L
import maintenance_journal as M
import host_unit_control as H
import cooperative_unit_control as C
import owner_unit_start as U


class StartTests(unittest.TestCase):
    old_notify=False
    def setUp(self):
        self.base=Path('/run')/('ido-owner-unit-'+uuid.uuid4().hex);self.base.mkdir(mode=0o700)
        self.private=self.base/'deployment';self.private.mkdir(mode=0o700)
        progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=L.EXECUTION,manifestSha256=L.MANIFEST,revision=289,phase='opened'))
        for n,b in (('lock',b''),('progress.json',progress)):(self.private/n).write_bytes(b);(self.private/n).chmod(0o600)
        self.lease=L._Lease(self.private,L.EXECUTION,L.MANIFEST,M.sha(progress),lambda:True,lambda b:b==progress)
        self.plan=dict(format='ido-launch0149-maintenance-plan-v1',executionId=L.EXECUTION,operationId=str(uuid.uuid4()),sourceCommit=M.SOURCE,
            progressRevision=289,expiresAt=int(time.time())+600,recoveryMode='stop-only-no-replay',**{k:M.sha(k.encode()) for k in M.HASH_FIELDS})
        self.plan['progressSha256']=M.sha(progress)
        self.journal=M.MaintenanceJournal.create(self.lease,self.plan,lambda v:v==self.plan,lambda *_:True)
        self.names={key:'ido-owner-unit-'+uuid.uuid4().hex+'-'+key+'.service' for key in ('main','recovery','other')}
        self.paths=[];self.extra=[];sources={}
        for n in self.names.values():
            path=H.SYSTEMD/n;raw=b'[Service]\nType=exec\nExecStart=/usr/bin/sleep 90\nRestart=no\n'
            if self.old_notify and n==self.names['main']:
                raw=b"[Service]\nType=notify\nNotifyAccess=all\nWatchdogSec=600\nExecStart=/bin/sh -c '/usr/bin/systemd-notify --ready; exec /usr/bin/sleep 600'\nRestart=no\n"
            H.new_file(path,raw,0o644);self.paths.append(path);sources[str(path)]=M.sha(raw)
        H.command(['/usr/bin/systemctl','daemon-reload'])
        if self.old_notify:H.command(['/usr/bin/systemctl','start',self.names['main']])
        contract=dict(format='ido-launch0149-host-units-v1',operationId=self.plan['operationId'],
            triggerInventorySha256=self.plan['triggerInventorySha256'],sources=sources,units=[dict(name=n,
                control='observe' if k=='recovery' else 'fence',configuration=H.configuration(n)) for k,n in self.names.items()])
        raw=M.canonical(contract);self.control=H.HostUnitControl(self.journal,raw,lambda a,b:a==raw and b==self.plan)
        for action in M.ACTIONS[:5]:
            t=self.journal.attempt(action);self.journal.authorize_dispatch(t)
            if action=='suppress-writers':self.control.apply(self.journal,t)
            if action=='stop-old-owner' and self.old_notify:H.command(['/usr/bin/systemctl','stop',self.names['main']])
            self.journal.complete(t,'confirmed','a'*64,lambda *_:True)
        self.files={str(H.SYSTEMD/(self.names[k]+'.d')/U.NAME):b'[Service]\nExecStart=\nExecStart=/usr/bin/sleep 120\n'+(b'RuntimeMaxSec=1800\n' if k=='main' else b'') for k in ('main','recovery')}
        self.files[str(H.SYSTEMD/(self.names['main']+'.d')/U.NAME)]+=b'WatchdogSec=300\nNotifyAccess=main\n'
        if self.old_notify:self.files[str(H.SYSTEMD/(self.names['main']+'.d')/U.NAME)]+=b'Type=exec\n'
        configs={r['name']:copy.deepcopy(r['configuration']) for r in contract['units'] if r['name'] in (self.names['main'],self.names['recovery'])}
        for n,c in configs.items():
            c['DropInPaths']=sorted(c['DropInPaths']+[str(H.SYSTEMD/(n+'.d')/U.NAME)],key=lambda p:Path(p).name)
            c['service']['ExecStart']=[['/usr/bin/sleep',['/usr/bin/sleep','120'],False]]
        configs[self.names['main']]['service']['WatchdogUSec']=300000000
        if self.old_notify:configs[self.names['main']]['service']['Type']='exec'
        self.selection=dict(format='ido-launch0149-owner-units-v1',operationId=self.plan['operationId'],runtimePins=dict(
            manifest=self.plan['toManifestSha256'],template=self.plan['toTemplateSha256']),main=self.names['main'],recovery=self.names['recovery'],
            configurations=configs,filePins={p:M.sha(b) for p,b in self.files.items()})
        self.start=U.OwnerUnitStart(self.control,self.selection,self.files,authenticate=lambda a,b:a==self.selection and b==self.files,guard=lambda:True)

    def tearDown(self):
        H.command(['/usr/bin/systemctl','stop','--',*self.names.values()])
        runtime=Path('/run/systemd/system')/(self.names['main']+'.d')
        if runtime.exists():
            assert set(p.name for p in runtime.iterdir())=={'zzzz-0149-runtime-handoff.conf'}
            path=runtime/'zzzz-0149-runtime-handoff.conf'
            assert path.is_file() and not path.is_symlink() and path.stat().st_uid==0
            path.unlink();runtime.rmdir()
        for path in self.paths:
            folder=Path(str(path)+'.d')
            if folder.exists():
                for item in folder.iterdir():
                    assert item.name in (U.NAME,'zz-ido-maintenance-'+self.plan['operationId']+'.conf','zzzz-foreign.conf')
                    assert item.is_file() and not item.is_symlink() and item.stat().st_uid==0;item.unlink()
                folder.rmdir()
            path.unlink()
        H.command(['/usr/bin/systemctl','daemon-reload'])
        for n in self.names.values():
            H.command(['/usr/bin/systemctl','reset-failed',n]) if C.observe(n)['activeState']=='failed' else None
            assert C.observe(n)['loadState']=='not-found'
        self.journal.close();self.lease.close()
        for path in (self.control.root,self.base):
            assert path.parent in (Path('/run'),Path('/var/lib')) and path.name.startswith(('ido-owner-unit-','ido-launch0149-fences-'))
            assert all(not n.is_symlink() and n.stat().st_uid==0 for n in (path,*path.rglob('*')));shutil.rmtree(path)

    def token(self):
        t=self.journal.attempt('start-maintenance-db');self.journal.authorize_dispatch(t);return t
    def blocked_other(self):
        self.assertTrue(H.configuration(self.names['other'])['RefuseManualStart'])
        self.assertTrue(self.control.marker.exists())
    def test_consecutive_owner_precedence_in_loaded_systemd_unit(self):
        name = self.names['other']
        directory = H.SYSTEMD/(name+'.d')
        high_id = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
        low_id = '00000000-0000-4000-8000-000000000001'
        def legacy(op):
            return 'zz-0149-owner.successor-'+uuid.UUID(op).hex+'.conf'
        def versioned(revision, op):
            return U.selection_filename(dict(format=M.COLD_PLAN, predecessorRevision=revision, operationId=op))
        created = []
        def add(filename, seconds):
            path = directory/filename
            H.new_file(path, f'[Service]\nExecStart=\nExecStart=/usr/bin/sleep {seconds}\n'.encode(), 0o644)
            created.append(path)
        def selected():
            H.command(['/usr/bin/systemctl','daemon-reload'])
            self.assertTrue(C.drained(C.observe(name)))
            return H.configuration(name)['service']['ExecStart'][0][1][-1]
        try:
            add(legacy(high_id), 101)
            add(legacy(low_id), 102)
            self.assertEqual(selected(), '101')
            add(versioned(6069, high_id), 103)
            self.assertEqual(selected(), '103')
            add(versioned(6083, low_id), 104)
            self.assertEqual(selected(), '104')
        finally:
            for path in created:
                path.unlink()
    def test_owner_rechecks_through_the_selected_configuration_reader(self):
        seen = set()
        other = self.names['other']

        def selected(name):
            seen.add(name)
            return H.configuration(name)

        self.control.configuration_reader = selected
        self.assertTrue(self.start.verify())
        self.assertEqual(seen, set(self.names.values()))

        def changed(name):
            observed = selected(name)
            if name == other:
                observed['DropInPaths'] = observed['DropInPaths'] + ['/unexpected.conf']
                observed['service']['ExecStart'] = [['/example', ['private-argument'], False]]
            return observed

        self.control.configuration_reader = changed
        with self.assertRaisesRegex(U.LoadedConfigurationMismatch, 'OWNER_START_LOADED_CONFIGURATION') as caught:
            self.start.verify()
        self.assertEqual(self.start.mismatch['unit'], other)
        self.assertEqual(caught.exception.detail, dict(unit=other, fields=['DropInPaths', 'service.ExecStart']))

    def test_exact_main_only_release_and_no_replay(self):
        t=self.token();self.start.dispatch(t)
        self.assertFalse(H.configuration(self.names['main'])['RefuseManualStart']);self.blocked_other()
        deadline=time.monotonic()+5
        while H.configuration(self.names['main'])['service']['WatchdogUSec']!=300000000:
            self.assertLess(time.monotonic(),deadline);time.sleep(.02)
        self.assertTrue(self.start.verify())
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.start.dispatch(t)
        self.assertEqual(self.journal.snapshot()['revision'],11)
    def test_later_unknown_dropin_blocks_before_unfencing(self):
        real=H.command;injected=False
        def execute(argv):
            nonlocal injected
            result=real(argv)
            if 'daemon-reload' in argv and not injected:
                injected=True;H.new_file(H.SYSTEMD/(self.names['main']+'.d')/'zzzz-foreign.conf',b'[Service]\nRestart=always\n',0o644)
                real(argv)
            return result
        t=self.token()
        with patch.object(H,'command',execute):
            with self.assertRaisesRegex(ValueError,'LOADED_CONFIGURATION'):self.start.dispatch(t)
        self.assertFalse(self.start.released);self.assertFalse(self.start.dispatched);self.blocked_other()
        self.assertEqual(C.observe(self.names['main'])['mainPid'],0)
    def test_reload_reply_lost_retains_all_fences(self):
        real=H.command
        def execute(argv):
            result=real(argv)
            if 'daemon-reload' in argv:raise ValueError('TEST_RELOAD_REPLY_LOST')
            return result
        t=self.token()
        with patch.object(H,'command',execute):
            with self.assertRaisesRegex(ValueError,'TEST_RELOAD_REPLY_LOST'):self.start.dispatch(t)
        self.assertTrue(self.control.overlay_path(self.names['main']).exists());self.blocked_other()
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.start.dispatch(t)
    def test_start_reply_lost_never_sends_second_start(self):
        real=H.command;starts=[]
        def execute(argv):
            result=real(argv)
            if 'start' in argv:starts.append(argv);raise ValueError('TEST_START_REPLY_LOST')
            return result
        t=self.token()
        with patch.object(H,'command',execute):
            with self.assertRaisesRegex(ValueError,'TEST_START_REPLY_LOST'):self.start.dispatch(t)
            with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.start.dispatch(t)
        self.assertEqual(len(starts),1);self.assertTrue(self.start.dispatched);self.blocked_other()
        self.assertEqual(self.journal.snapshot()['lastPhase'],'attempted')

    def test_runtime_release_requires_explicit_exact_dropin(self):
        self.start.dispatch(self.token())
        deadline=time.monotonic()+5
        while H.configuration(self.names['main'])['service']['WatchdogUSec']!=300000000:
            self.assertLess(time.monotonic(),deadline);time.sleep(.02)
        folder=Path('/run/systemd/system')/(self.names['main']+'.d');folder.mkdir(mode=0o755)
        path=folder/'zzzz-0149-runtime-handoff.conf';raw=b'[Service]\nRuntimeMaxSec=infinity\n'
        H.new_file(path,raw,0o444);H.command(['/usr/bin/systemctl','daemon-reload'])
        value=H.command(['/usr/bin/systemctl','show','--value','--property=RuntimeMaxUSec','--',self.names['main']])
        self.assertEqual(value.strip(),b'infinity')
        self.assertTrue(self.start.verify(runtime_dropin=(path,raw)))
        path.write_bytes(b'[Service]\nRuntimeMaxSec=1\n')
        with self.assertRaisesRegex(ValueError,'RUNTIME_DROPIN'):self.start.verify(runtime_dropin=(path,raw))
        self.blocked_other()

    def test_runtime_release_cannot_precede_owner_dispatch(self):
        path=Path('/run/systemd/system')/(self.names['main']+'.d')/'zzzz-0149-runtime-handoff.conf'
        with self.assertRaisesRegex(ValueError,'RUNTIME_DROPIN'):
            self.start.verify(runtime_dropin=(path,b'[Service]\nRuntimeMaxSec=infinity\n'))
        self.assertFalse(self.start.dispatched);self.blocked_other()


    def test_runtime_dropin_without_explicit_selection_poisoned(self):
        self.start.dispatch(self.token())
        folder=Path('/run/systemd/system')/(self.names['main']+'.d');folder.mkdir(mode=0o755)
        path=folder/'zzzz-0149-runtime-handoff.conf'
        H.new_file(path,b'[Service]\nRuntimeMaxSec=infinity\n',0o444)
        H.command(['/usr/bin/systemctl','daemon-reload'])
        with self.assertRaisesRegex(ValueError,'LOADED_CONFIGURATION'):self.start.verify()
        self.assertTrue(self.lease.poisoned)
        with self.assertRaisesRegex(ValueError,'NOT_HELD'):self.start.verify(runtime_dropin=(path,path.read_bytes()))

    def test_verify_has_fresh_source_boundaries(self):
        scans=[]
        self.lease.verify_sources=lambda:(scans.append(1) or True)
        for _ in range(2):
            before=len(scans);self.assertTrue(self.start.verify());self.assertEqual(len(scans)-before,2)

    def test_source_change_in_authenticator_refuses_return(self):
        source=self.base/'scope-source';source.write_bytes(b'original')
        self.lease.verify_sources=lambda:source.read_bytes()==b'original'
        def changed(*_):source.write_bytes(b'changed');return True
        self.start.authenticate=changed
        with self.assertRaisesRegex(ValueError,'SOURCE_AUTHENTICATION'):self.start.verify()
        self.assertTrue(self.lease.poisoned)

    def test_readonly_scope_cannot_record(self):
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():self.start.record('forbidden.json',{})
        self.assertFalse(self.start.root.exists())

    def test_readonly_scope_cannot_dispatch(self):
        token=self.token()
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():self.start.dispatch(token)
        self.assertFalse(self.start.used);self.assertFalse(self.start.dispatched)

class OldNotifyTests(StartTests):
    old_notify=True
    def test_old_notify_stopped_is_accepted(self):
        before=next(x['configuration'] for x in self.control.contract['units'] if x['name']==self.names['main'])
        self.assertEqual(before['service']['WatchdogUSec'],600000000)
        self.assertEqual(H.configuration(self.names['main'])['service']['WatchdogUSec'],0)
        self.assertTrue(C.drained(C.observe(self.names['main'])))
        self.assertTrue(self.start.verify())

if __name__=='__main__':unittest.main(verbosity=2)
