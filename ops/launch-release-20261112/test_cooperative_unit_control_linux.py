"""Explicit Linux fixture: real root lease, journals and selected systemd units.

Business writers, admission and host inventory authenticity remain synthetic.
The complete fixture is started only by the local driver with a sealed payload.
"""
import copy
import dbus
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid
from unittest.mock import patch

import deployment_lease as L
import maintenance_journal as M
import cooperative_unit_control as C

ROOT = Path(__fixture_root__)
SOURCE_PINS = __source_pins__
assert os.geteuid() == 0 and ROOT.parent == Path('/run')
assert ROOT.name.startswith('ido-cooperative-local-') and ROOT.is_dir()
assert Path('/proc/1/comm').read_text().strip() == 'systemd'
bus = dbus.SystemBus()
manager = dbus.Interface(bus.get_object('org.freedesktop.systemd1', '/org/freedesktop/systemd1'),
                         'org.freedesktop.systemd1.Manager')


def wait(predicate, seconds=10):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        answer = predicate()
        if answer: return answer
        time.sleep(.03)
    raise RuntimeError('LOCAL_WAIT_TIMEOUT')


def metadata(path):
    info = path.lstat()
    return M.file_identity(info)


def source_valid():
    return all(hashlib.sha256((ROOT/'code'/name).read_bytes()).hexdigest() == pin['sha256']
               for name,pin in SOURCE_PINS.items())


class Fixture:
    def __init__(self, name, actual_units=False):
        self.base = ROOT/name; self.base.mkdir(mode=0o700)
        self.private = self.base/'deployment'; self.private.mkdir(mode=0o700)
        self.closed = False; self.child = None; self.parent = None; self.lease = None
        self.units = []; self.refs = []; self.unit_sources = {}
        self.creation_pending = None
        self.parent_allowed = True; self.child_allowed = True; self.auth_allowed = True
        self.prefix = 'ido-cooperative-'+uuid.uuid4().hex
        self.timer, self.service = self.prefix+'.timer', self.prefix+'.service'
        self.inventory = dict(format='ido-cooperating-unit-inventory-v1', domains=[dict(role='backup',
            timer=self.timer, service=self.service, sourceEvidenceSha256=hashlib.sha256(b'explicit local cooperating fixture').hexdigest(),
            lockProtocol='original-root-lease-before-and-throughout')])
        self.full_inventory = dict(format='ido-maintenance-trigger-inventory-v1', domains=[
            *self.inventory['domains'],dict(role='old-owner', supportedByChild=False),
            dict(role='certbot', supportedByChild=False)])
        self.full_raw = M.canonical(self.full_inventory)
        self.progress = M.canonical(dict(format='ido-ai-deployment-progress-v1', executionId=L.EXECUTION,
            manifestSha256=L.MANIFEST, revision=289, phase='opened', history='synthetic local fixture'))
        for filename,raw in (('lock',b''),('progress.json',self.progress)):
            with (self.private/filename).open('xb') as out: out.write(raw)
            (self.private/filename).chmod(0o600)
        self.lease = L._Lease(self.private,L.EXECUTION,L.MANIFEST,M.sha(self.progress),source_valid,
                              lambda raw:raw == self.progress)
        self.plan = dict(format='ido-launch0149-maintenance-plan-v1',executionId=L.EXECUTION,
            operationId=str(uuid.uuid4()),sourceCommit=M.SOURCE,progressRevision=289,
            expiresAt=int(time.time())+900,recoveryMode='stop-only-no-replay',
            **{key:hashlib.sha256(key.encode()).hexdigest() for key in M.HASH_FIELDS})
        self.plan.update(progressSha256=M.sha(self.progress),triggerInventorySha256=M.sha(self.full_raw))
        self.parent = M.MaintenanceJournal.create(self.lease,self.plan,lambda value:value == self.plan,
                                                 lambda *_:self.parent_allowed)
        # Only a fixture admission file is closed. No production ingress exists here.
        token = self.parent.attempt('close-admission'); self.parent.authorize_dispatch(token)
        with (self.base/'fixture-admission-closed').open('xb') as out: out.write(b'closed\n'); out.flush(); os.fsync(out.fileno())
        self.parent.complete(token,'confirmed',M.sha(b'closed\n'),
                             lambda *_:(self.base/'fixture-admission-closed').read_bytes() == b'closed\n')
        self.token = self.parent.attempt('suppress-writers'); self.parent.authorize_dispatch(self.token)
        if actual_units: self.start_units()

    def authenticate(self, full_raw, selected):
        if not self.auth_allowed or full_raw != self.full_raw or selected != self.inventory: return False
        if not source_valid(): return False
        for unit in self.units:
            path = manager.GetUnit(unit)
            prop = dbus.Interface(bus.get_object('org.freedesktop.systemd1',path),'org.freedesktop.DBus.Properties')
            generic = prop.GetAll('org.freedesktop.systemd1.Unit')
            if not bool(generic['Transient']) or str(generic['Id']) != unit: return False
            if unit.endswith('.service'):
                service = prop.GetAll('org.freedesktop.systemd1.Service')
                if str(service['Restart']) != 'no' or list(map(str,service['ExecStart'][0][1])) != self.writer_argv: return False
        return True

    def create_child(self):
        self.child = C.UnitLedger.create(self.parent,self.token,self.full_raw,self.inventory,
                                         self.authenticate,lambda *_:self.child_allowed)
        return self.child

    def start_units(self):
        # A real contender uses the same actual flock. The marker would be written
        # only if exclusion failed. No application, Docker or PG action is present.
        script = """import fcntl,os,sys,time
fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW)
try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
except BlockingIOError:
 open(sys.argv[2],'xb').write(b'lease-busy\\n')
 time.sleep(120)
else:
 open(sys.argv[3],'xb').write(b'unexpected-writer-admitted\\n')
finally:os.close(fd)
"""
        self.writer_argv = ['/usr/bin/python3','-I','-B','-c',script,str(self.private/'lock'),
                            str(self.base/'lease-busy'),str(self.base/'unexpected-write')]
        properties=[('Type',dbus.String('exec')),('Restart',dbus.String('no')),('RemainAfterExit',dbus.Boolean(True)),
            ('TimeoutStopUSec',dbus.UInt64(3000000)),('StandardOutput',dbus.String('null')),('StandardError',dbus.String('null')),
            ('ExecStart',dbus.Array([dbus.Struct((self.writer_argv[0],dbus.Array(self.writer_argv,signature='s'),False),signature='sasb')],signature='(sasb)'))]
        self._start(self.service,properties)
        wait(lambda:(self.base/'lease-busy').exists())
        assert not (self.base/'unexpected-write').exists()
        timer=[('RemainAfterElapse',dbus.Boolean(True)),
               ('TimersMonotonic',dbus.Array([dbus.Struct(('OnActiveSec',dbus.UInt64(600000000)),signature='st')],signature='(st)'))]
        self._start(self.timer,timer)
        assert C.observe(self.service)['mainPid'] > 0

    def _start(self,name,properties):
        self.creation_pending = name
        with (self.base/'creation-pending').open('xb') as out:
            out.write(name.encode());out.flush();os.fsync(out.fileno())
        manager.StartTransientUnit(name,'fail',dbus.Array([dbus.Struct((k,v),signature='sv') for k,v in properties],signature='(sv)'),dbus.Array([],signature='(sa(sv))'))
        self.units.append(name)
        (self.base/'creation-pending').unlink();self.creation_pending = None
        wait(lambda:C.observe(name)['activeState'] == 'active')
        manager.RefUnit(name);self.refs.append(name)

    def assert_parent_pending(self):
        value = self.parent.snapshot()
        assert value['lastAction'] == 'suppress-writers' and value['lastPhase'] == 'attempted' and value['revision'] == 3
        try:self.parent.attempt('stop-old-owner')
        except ValueError:pass
        else:raise AssertionError('PARENT_ADVANCED')
        assert (self.private/'progress.json').read_bytes() == self.progress
        return value

    def close(self):
        if self.closed:return
        # Fixture cleanup is independent of production controller semantics. No
        # unit is started or restored. Only these UUID units may be stopped.
        for name in reversed(self.units):
            manager.StopUnit(name,'replace')
            wait(lambda:C.drained(C.observe(name)))
        for name in reversed(self.refs):manager.UnrefUnit(name)
        for name in self.units:
            def absent():
                try:manager.GetUnit(name);return False
                except dbus.DBusException as error:
                    if error.get_dbus_name() == 'org.freedesktop.systemd1.NoSuchUnit':return True
                    raise
            wait(absent)
        # A lost creation reply cannot be turned into an empty cleanup list.
        # The unlisted marker also prevents outer fixture-directory deletion.
        if self.creation_pending is not None:raise RuntimeError('LOCAL_UNIT_CREATION_OUTCOME_UNKNOWN')
        if self.child:self.child.close()
        if self.parent:self.parent.close()
        if self.lease:self.lease.close()
        self.closed=True


results=[]


def case(name, body, actual=False):
    fixture=None;body_completed=False
    out=dict(case=name,plannedManagerCase=actual,realManagerUnits=False,status='running')
    try:
        fixture=Fixture(name)
        if actual: fixture.start_units()
        body(fixture,out);body_completed=True;out['status']='passed'
    except BaseException as error:
        out.update(status='failed',errorType=type(error).__name__)
        raise
    finally:
        if fixture:
            try:fixture.close();out['ownUnitsRemoved']=True
            except BaseException as error:out.update(status='failed',cleanupErrorType=type(error).__name__)
            out['actualUnitCreationAcknowledgements']=len(fixture.units)
            out['unitCreationOutcomeUnknown']=fixture.creation_pending is not None
            out['realManagerUnits']=bool(fixture.units)
        else:
            out['actualUnitCreationAcknowledgements']=0
            out['unitCreationOutcomeUnknown']=False
        out['actualManagerCaseCompleted']=bool(actual and body_completed
            and out['actualUnitCreationAcknowledgements']==2 and not out['unitCreationOutcomeUnknown'])
        results.append(out)


def success(f,out):
    child=f.create_child()
    before={name:C.observe(name) for name in f.units}
    result=C.stop_cooperating_subset(child)
    assert result['subdomainComplete'] and not result['parentCompleted'] and not result['globalQuiescence']
    assert len(result['records']) == 2 and all(row['outcome']=='confirmed' for row in result['records'])
    assert child.sealed and child.snapshot()['files']==5
    out.update(result=result,initialUnits=before,parent=f.assert_parent_pending(),
               actualLeaseContenderRejected=(f.base/'lease-busy').read_bytes()==b'lease-busy\n')
    assert not (f.base/'unexpected-write').exists()


def lost_response(f,out):
    child=f.create_child();calls=[]
    def execute(args):
        calls.append(args)
        C.command(args,allowed_stops=(f.timer,f.service))
        raise TimeoutError('fixture response lost after real dispatch')
    result=C.stop_cooperating_subset(child,execute=execute)
    assert result['status']=='cooperating-subset-unknown' and len(calls)==1
    assert result['records'][0]['dispatchAttempted'] and not result['records'][0]['commandAcknowledged']
    assert child.poisoned and child.sealed
    out.update(result=result,parent=f.assert_parent_pending(),dispatchCount=len(calls))
    child.close();f.child=None;f.parent.close();f.parent=None
    parent=M.MaintenanceJournal.open_readonly(f.lease,f.plan,lambda value:value==f.plan)
    try:
        assert parent.snapshot()['lastPhase']=='attempted'
        try:parent.attempt('suppress-writers')
        except ValueError:pass
        else:raise AssertionError('PARENT_REPLAYED')
        out['readonlyParentReopenRejectedDispatch']=True
    finally:parent.close()


def guards(f,out):
    child=f.create_child();f.parent_allowed=False
    try:child.attempt(f.timer,{'synthetic':True})
    except ValueError:pass
    else:raise AssertionError('REVOKED_PARENT_ACCEPTED')
    assert child.snapshot()['files']==1
    f.parent_allowed=True
    t=child.attempt(f.timer,{'synthetic':True});f.child_allowed=False
    try:child.authorize_dispatch(t)
    except ValueError:pass
    else:raise AssertionError('REVOKED_CHILD_ACCEPTED')
    assert t.consumed and not t.authorized
    try:child.complete(t,{'outcome':'confirmed'})
    except ValueError:pass
    else:raise AssertionError('UNAUTHORIZED_CONFIRMATION')
    out.update(parent=f.assert_parent_pending(),commandDispatches=0)


def parent_callback(f,out):
    child=f.create_child();t=child.attempt(f.timer,{'synthetic':True})
    def verify(*_):
        assert f.token.completed and child.snapshot()['files']==2
        try:child.authorize_dispatch(t)
        except ValueError:pass
        else:raise AssertionError('DISPATCH_IN_PARENT_COMPLETION')
        try:child.attempt(f.timer,{'synthetic':True})
        except ValueError:pass
        else:raise AssertionError('WRITE_IN_PARENT_COMPLETION')
        assert not t.authorized
        return True
    # The test alone records an UNKNOWN whole-parent result. The child library
    # never calls complete and cannot confirm the complete suppression action.
    f.parent.complete(f.token,'unknown',M.sha(b'explicit fixture unknown'),verify)
    assert f.parent.snapshot()['lastPhase']=='unknown'
    out.update(actualParentCompletionCallbackReadOnly=True,testAloneRecordedParentUnknown=True,
               parentConfirmed=False,commandDispatches=0)


def existing(f,out):
    child=f.create_child();child.close();f.child=None
    try:f.create_child()
    except FileExistsError:pass
    else:raise AssertionError('EXISTING_CHILD_REOPENED')
    out.update(parent=f.assert_parent_pending(),commandDispatches=0)


def fsync_unknown(f,out):
    child=f.create_child();real=C.os.fsync
    def fail(_):raise OSError('fixture fsync response unknown')
    with patch.object(C.os,'fsync',side_effect=fail):
        try:child.attempt(f.timer,{'synthetic':True})
        except C.PersistenceUnknown:pass
        else:raise AssertionError('FSYNC_ACCEPTED')
    assert child.poisoned and child.token is None
    assert (f.private/M.DIRECTORY/C.DIRECTORY/'000.attempt.json').exists()
    out.update(parent=f.assert_parent_pending(),commandDispatches=0,partialAttemptPreserved=True)


def missing_cgroup_events(f,out):
    actual_path=C.Path;fake=f.base/'fixture-cgroup';fake.mkdir(mode=0o700)
    target=fake/'scope';target.mkdir(mode=0o700)
    def mapped(value):
        return fake if value=='/sys/fs/cgroup' else actual_path(value)
    with patch.object(C,'Path',side_effect=mapped):
        try:C.cgroup_empty('/scope')
        except ValueError as error:assert str(error)=='COOPERATIVE_CGROUP_EVENTS_MISSING'
        else:raise AssertionError('MISSING_EVENTS_TREATED_EMPTY')
        (target/'cgroup.events').write_bytes(b'populated 1\n')
        assert C.cgroup_empty('/scope') is False
        (target/'cgroup.events').write_bytes(b'populated 0\n')
        assert C.cgroup_empty('/scope') is True
        (target/'cgroup.events').unlink();target.rmdir()
        assert C.cgroup_empty('/scope') is True
    out.update(realLinuxFilesystem=True,actualCgroupKernelController=False,missingEventsRefused=True,
               directoryAbsentAccepted=True,commandDispatches=0,parent=f.assert_parent_pending())


try:
    case('real-manager-normal',success,True)
    case('real-manager-response-unknown',lost_response,True)
    case('parent-and-child-guard-revocation',guards)
    case('parent-completion-callback-boundary',parent_callback)
    case('existing-child-never-writable',existing)
    case('real-fsync-unknown',fsync_unknown)
    case('missing-cgroup-events',missing_cgroup_events)
finally:
    report=dict(format='ido-cooperative-unit-local-tests-v1',status='passed' if len(results)==7 and all(row['status']=='passed' for row in results) else 'failed',
        cases=results,plannedManagerCases=2,
        actualManagerCasesCompleted=sum(row['actualManagerCaseCompleted'] for row in results),
        actualManagerCasesPassed=sum(row['actualManagerCaseCompleted'] and row['status']=='passed' for row in results),
        actualUnitCreationAcknowledgements=sum(row['actualUnitCreationAcknowledgements'] for row in results),
        realRootLeaseAndParentChildFilesystem=True,
        fullInventoryContainsExcludedDomains=True,parentSuppressionConfirmed=False,
        productionAdmissionClosed=False,productionInventoryAuthenticated=False,
        businessWorkSynthetic=True,dockerOrDatabaseOperations=False,
        globalQuiescence=False,deploymentReady=False,sourcePins=SOURCE_PINS)
    print(json.dumps(report,sort_keys=True),flush=True)
    if report['status']!='passed':raise SystemExit(1)
