"""Bind one 0149 successor to the immutable evidence of a recovered 0148."""
import copy
import ctypes
import json
import os
import re
import stat
import uuid
from pathlib import Path

import execution_bundle as E

BINDING = 'retained-0148-binding.json'
CLAIM = Path('/etc/ido-account-deletion/launch0149-execution-claim.json')
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
MAIN = 'ido-mobile-candidate-v1.service'
TIMERS = ('certbot.timer', 'ido-creation-review33-retention-' + DEPLOYMENT + '.timer',
          'ido-db-backup-' + DEPLOYMENT + '.timer')
SYSTEMD = Path('/etc/systemd/system')
PRIVATE = Path('/var/lib') / ('ido-ai-deployment-' + DEPLOYMENT)
OWNER = Path('/var/lib/ido-mobile-candidate-v1')
STAGED = Path('/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1')
JOURNAL = PRIVATE/'launch0149-maintenance'


def require(ok, code):
    E.require(ok, 'RETAINED_' + code)


SINGLE = 'ido-0149-restored-predecessor-v1'
PAIR = 'ido-0149-restored-predecessors-v2'
TRIPLE = 'ido-0149-restored-predecessors-v3'


def validate_predecessor(value):
    require(type(value) is dict and set(value) ==
            {'format', 'operationId', 'sourceBundle', 'handoffSha256', 'oldTemplate'}
            and value['format'] == SINGLE, 'BINDING')
    require(type(value['operationId']) is str
            and str(uuid.UUID(value['operationId'])) == value['operationId']
            and all(type(value[n]) is str and re.fullmatch('[a-f0-9]{64}', value[n])
                    for n in ('sourceBundle', 'handoffSha256', 'oldTemplate')), 'BINDING_IDENTITY')


def binding(raw):
    value = json.loads(raw)
    require(type(value) is dict and E.canonical(value) == raw, 'BINDING')
    if value.get('format') in (PAIR, TRIPLE):
        length = 2 if value['format'] == PAIR else 3
        require(set(value) == {'format', 'predecessors'} and type(value['predecessors']) is list
                and len(value['predecessors']) == length, 'BINDING_PAIR')
        history = value['predecessors']
        for previous in history:
            validate_predecessor(previous)
        require(len({row['operationId'] for row in history}) == length and len({row['oldTemplate'] for row in history}) == 1,
                'BINDING_PAIR_IDENTITY')
    else:
        validate_predecessor(value)
    return value


class Handoff:
    def __init__(self, raw):
        value = binding(raw)
        self.parent = None
        if value['format'] in (PAIR, TRIPLE):
            *earlier, value = value['predecessors']
            parent = earlier[0] if len(earlier) == 1 else dict(format=PAIR, predecessors=earlier)
            self.parent = Handoff(E.canonical(parent))
        self.bound = value
        self.operation = value['operationId']
        self.work = Path('/var/lib') / ('ido-launch0149-execution-' + uuid.UUID(self.operation).hex)
        self.claim = self.work / '0149-successor-claim.json'

    def record(self, name):
        return E.read(self.work / name, 1024 * 1024, owner=0, mode=0o400)

    @property
    def history(self):
        return (*self.parent.history, self) if self.parent is not None else (self,)

    def verify(self, successor=None):
        op = self.operation
        if successor is not None:
            require(str(uuid.UUID(successor)) == successor and successor != op, 'SELF_SUCCESSION')
        expected = dict(operationId=op, stateDirectory=str(self.work), bundleSha256=self.bound['sourceBundle'])
        claim = CLAIM if self.parent is None else self.parent.claim
        parent_metadata = None if self.parent is None else self.parent.verify(successor)
        require(json.loads(E.read(claim, 16384, owner=0, mode=0o400)) == expected, 'CLAIM')
        capsule = json.loads(self.record('capsule.json'))
        require(all(capsule[k] == v for k, v in expected.items()), 'CAPSULE')
        raw = self.record('closed-0148-handoff-intent.json')
        require(E.sha(raw) == self.bound['handoffSha256'], 'HANDOFF_DIGEST')
        intent = json.loads(raw)
        require(intent['operationId'] == op and intent['sourceBundle'] == self.bound['sourceBundle']
                and intent['originalState']['executionId'] == DEPLOYMENT
                and intent['oldTemplate'] == self.bound['oldTemplate'], 'HANDOFF')
        returned = self.record('closed-0148-handoff-result.json')
        done, cold, ready = (json.loads(v) for v in
            (returned, self.record('closed-0148-cold-databases-v1.json'), self.record('reopen-0148/ready.json')))
        require(done['operationId'] == cold['operationId'] == ready['operationId'] == op
                and done['status'] == '0148-template-restored-stopped' and done['deletionJournalRetained'] is True
                and cold['status'] == '0148-cold-databases-verified' and cold['handoffReceiptSha256'] == E.sha(returned)
                and ready['status'] == '0148-services-restored' and ready['release'] == '0148'
                and ready['originalVolumesMatched'] is True and ready['apiReleaseMatched'] is True
                and ready['runningServices'] == 6 and ready['healthyDatabases'] == 2 and ready['readinessHttp'] == 200
                and ready['backgroundTimersRestarted'] == 0, 'RESTORED_RECEIPTS')
        metadata = intent['journalMetadata']
        require(type(metadata) is list and len(metadata) == 2 and all(type(row) is list and len(row) == 8
                and all(type(n) is int for n in row) for row in metadata), 'JOURNAL_METADATA')
        if self.parent is not None:
            require(metadata == parent_metadata, 'PARENT_JOURNAL_METADATA')
        return copy.deepcopy(metadata)

    def verify_parent_archive(self):
        if self.parent is None:
            return
        self.parent.verify_parent_archive()
        expected = {}
        for path in (STAGED, JOURNAL):
            archived = path.with_name(path.name + '.retired-' + uuid.UUID(self.parent.operation).hex)
            info = archived.lstat()
            require(archived.resolve(strict=True) == archived and stat.S_ISDIR(info.st_mode)
                    and info.st_uid == info.st_gid == 0 and not info.st_mode & 0o022, 'PARENT_ARCHIVE')
            expected[str(path)] = [info.st_dev, info.st_ino]
        receipt = E.canonical(dict(predecessor=self.parent.operation, directories=expected))
        for name in ('archive-predecessor-intent.json', 'archive-predecessor-complete.json'):
            require(self.record(name) == receipt, 'PARENT_ARCHIVE_IDENTITY')

    def inspect_directories(self):
        import cooperative_unit_control as C
        import maintenance_journal as M
        import production_release_context as X
        self.verify()
        self.verify_parent_archive()
        op = self.operation
        previous_intent = json.loads(self.record('closed-0148-handoff-intent.json'))
        plan = json.loads(E.read(JOURNAL/'plan.json', 65536, owner=0))
        events = M.validate_events(json.loads(E.read(JOURNAL/'events.json', 1048576, owner=0)),plan)
        require(plan['operationId'] == events['operationId'] == op and plan['executionId'] == DEPLOYMENT
                and plan['fromTemplateSha256'] == self.bound['oldTemplate']
                and plan['toTemplateSha256'] == previous_intent['originalState']['runtimeTemplateSha256']
                and events['revision'] == 13 and events['events'][-1]['action'] == 'verify-maintenance-db'
                and events['events'][-1]['phase'] == 'attempted', 'OLD_PLAN')
        stop = json.loads(self.record('stop-result.json'))
        require(stop['status']=='prearm-gates-closed-owner-stopped' and stop['ownerUnitStopped'] is True
                and json.loads(self.record('failure.json'))['code']=='PRODUCTION_OWNER_START_UNCONFIRMED'
                and C.drained(C.observe('ido-launch0149-guardian-'+uuid.UUID(op).hex+'.service')), 'OLD_GUARDIAN')
        for path in (self.work/'owner-started.json',self.work/'recovery-ready.json',self.work/'recovery-imported.json',
                     self.work/'recovery-accepted.json',OWNER/('launch0149-migration-'+op),PRIVATE/('guardian-'+op)/'arm.json'):
            require(not os.path.lexists(path),'LATER_STAGE')
        for name in ('backup-custody','journal-recovery'):
            path = JOURNAL/name
            require(path.resolve(strict=True) == path and path.is_dir() and not any(path.iterdir()), 'RECOVERY_MATERIAL')
        current = json.loads(E.read(OWNER/'state.json',262144,owner=1000,mode=0o600))
        require(current['executionId']==DEPLOYMENT and current['status']=='ready' and current['pending'] is None
                and current['runtimeTemplateSha256']==plan['fromTemplateSha256'], 'CURRENT_RELEASE')
        require(set(current['resources']['container']) == {'api','agent','app-db','identity','identity-db','edge'}
                and current['resources']['volume']==previous_intent['originalState']['resources']['volume'], 'CURRENT_RESOURCES')
        old_stage = X.O.RuntimeInputs(STAGED,plan['toManifestSha256'],plan['toTemplateSha256'])
        require(old_stage.modules['linux-admission'].verify() is False, 'STAGED_ADMISSION')
        identities = {}
        for path in (STAGED,JOURNAL):
            info = path.lstat()
            require(path.resolve(strict=True)==path and stat.S_ISDIR(info.st_mode) and info.st_uid==info.st_gid==0
                    and not info.st_mode & 0o022, 'DIRECTORY_OWNER')
            identities[str(path)] = [info.st_dev,info.st_ino]
        return identities

    def retire_directories(self, successor, lease):
        """Archive both fixed names in place under the exclusive deployment lease."""
        self.verify(successor)
        claim = json.loads(E.read(self.claim,16384,owner=0,mode=0o400))
        require(claim['operationId'] == successor,'SUCCESSOR_CLAIM')
        lease.assert_held()
        entries = self.inspect_directories()
        private = Path('/var/lib')/('ido-launch0149-execution-'+uuid.UUID(successor).hex)
        targets = [(Path(name),Path(name+'.retired-'+uuid.UUID(self.operation).hex)) for name in entries]
        require(all(not os.path.lexists(dst) for _,dst in targets),'ARCHIVE_EXISTS')
        E.write(private/'archive-predecessor-intent.json', E.canonical(dict(predecessor=self.operation, directories=entries)))
        rename = ctypes.CDLL(None,use_errno=True).renameat2
        rename.argtypes = (ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint)
        for src,dst in targets:
            lease.assert_held()
            parent = os.open(src.parent,os.O_DIRECTORY|os.O_NOFOLLOW|os.O_RDONLY)
            try:
                before = os.stat(src.name,dir_fd=parent,follow_symlinks=False)
                require(entries[str(src)] == [before.st_dev,before.st_ino],'ARCHIVE_CHANGED')
                if rename(parent,os.fsencode(src.name),parent,os.fsencode(dst.name),1) != 0:
                    raise OSError(ctypes.get_errno(),'predecessor archive')
                os.fsync(parent)
                after = os.stat(dst.name,dir_fd=parent,follow_symlinks=False)
                require(entries[str(src)] == [after.st_dev,after.st_ino],'ARCHIVE_IDENTITY')
            finally:os.close(parent)
        E.write(private/'archive-predecessor-complete.json',E.canonical(dict(predecessor=self.operation,directories=entries)))


class FenceLayer:
    """One operation's recorded conditions and their installed files."""
    def __init__(self, handoff):
        self.root = Path('/var/lib/ido-launch0149-fences-'+handoff.operation)
        self.marker = self.root/'active'
        self.marker_raw = E.read(self.marker,65536,owner=0)
        require(json.loads(self.marker_raw)['operationId']==handoff.operation,'FENCE_MARKER')
        self.overlay = ('[Unit]\nRefuseManualStart=yes\nConditionPathExists=!'+str(self.marker)+'\n').encode()
        self.filename = 'zz-ido-maintenance-'+handoff.operation+'.conf'
        rows = json.loads(E.read(self.root/'fences-attempt.json',131072,owner=0))['fences']
        self.paths = {}
        for row in rows:
            name = row['unit']
            require(re.fullmatch(r'[A-Za-z0-9_.@-]{1,150}\.(service|timer)',name) is not None,'UNIT')
            path = SYSTEMD/(name+'.d')/self.filename
            require(row==dict(unit=name,path=str(path),sha256=E.sha(self.overlay)) and name not in self.paths,'OLD_OVERLAY')
            self.paths[name] = path
        require(len(self.paths)==87 and MAIN in self.paths and all(n in self.paths for n in TIMERS),'FENCE_SET')
        main_path = self.paths.pop(MAIN)
        require(not os.path.lexists(main_path) and set(SYSTEMD.glob('*.d/'+self.filename))==set(self.paths.values()),'FENCE_TREE')
        for path in self.paths.values():
            require(E.read(path,8192,owner=0,mode=0o644)==self.overlay,'FENCE_BYTES')

    def verify_loaded(self, observed, name):
        path = self.paths[name]
        condition = ['ConditionPathExists', False, True, str(self.marker)]
        require(E.read(path,8192,owner=0,mode=0o644)==self.overlay
                and E.read(self.marker,65536,owner=0)==self.marker_raw,'FENCE_CHANGED')
        require(observed['DropInPaths'].count(str(path))==1 and observed['Conditions'].count(condition)==1
                and observed['RefuseManualStart'] is True,'OLD_FENCE_NOT_LOADED')
        return str(path), condition


class InheritedFences:
    """Verify every inherited directive against the same systemd response."""
    def __init__(self, handoff, successor):
        handoff.verify(successor)
        self.handoff = handoff
        self.layers = tuple(FenceLayer(previous) for previous in handoff.history)
        self.paths = self.layers[-1].paths
        require(all(layer.paths.keys() == self.paths.keys() for layer in self.layers), 'FENCE_SET_CHANGED')
        self.successor = successor

    def checked_configuration(self, reader, name):
        observed = reader(name)
        if name not in self.paths:
            return observed
        directives = [layer.verify_loaded(observed, name) for layer in self.layers]
        base = copy.deepcopy(observed)
        for path, condition in directives:
            base['DropInPaths'].remove(path)
            base['Conditions'].remove(condition)
        new_overlay = self.paths[name].with_name('zz-ido-maintenance-'+self.successor+'.conf') if self.successor else None
        base['RefuseManualStart'] = new_overlay is not None and str(new_overlay) in base['DropInPaths']
        return base
