"""One selected main/recovery transition under the live maintenance journal.

Install only the two authenticated drop-ins, retain every background fence,
remove only this operation's exact main fence, then dispatch main start once.
No standalone loader, retry, unmask-all, credential reads or database actions.
"""
import copy
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path

import cooperative_unit_control as C
import host_unit_control as H
import maintenance_journal as M

NAME='zz-0149-owner.conf'

def selection_filename(plan):
    if plan.get('format') == M.COLD_PLAN:
        from uuid import UUID
        revision = plan['predecessorRevision']
        require(type(revision) is int and 0 < revision < 2147483647, 'PREDECESSOR_REVISION')
        # systemd merges drop-ins lexically. "v" follows every legacy UUID's
        # first hex digit; fixed-width revisions order all subsequent owners.
        return f"zz-0149-owner.successor-v{revision:010d}-{UUID(plan['operationId']).hex}.conf"
    return NAME


def require(ok,code):M.require(ok,'OWNER_START_'+code)

class LoadedConfigurationMismatch(ValueError):
    def __init__(self, name, fields):
        super().__init__('OWNER_START_LOADED_CONFIGURATION')
        self.detail = dict(unit=name, fields=sorted(fields))


def configuration_differences(expected, observed):
    """Report only known property names. Exec arguments and property values stay private."""
    missing = object()
    def changed(before, after, keys):
        return [k for k in keys if before.get(k, missing) != after.get(k, missing)]
    fields = changed(expected, observed, H.UNIT_FIELDS)
    for section, keys in (('service', H.SERVICE_FIELDS), ('timer', H.TIMER_FIELDS)):
        before, after = expected.get(section, missing), observed.get(section, missing)
        if before == after:
            continue
        if isinstance(before, dict) and isinstance(after, dict):
            fields.extend(section+'.'+k for k in changed(before, after, keys))
            if (set(before) | set(after)) - set(keys):
                fields.append(section)
        else:
            fields.append(section)
    return fields or ['unrecognized-property']


def drained_watchdog(plan, configured, observed, *, name=None):
    # A previous exec owner can leave its configured watchdog visible while
    # stopped. A newly selected warm owner reports zero before the first start.
    allowed = (0, configured) if plan.get('format') == M.COLD_PLAN else (0,)
    if type(observed) is not int or observed not in allowed:
        raise LoadedConfigurationMismatch(name, ['service.WatchdogUSec'])
    return observed


class OwnerUnitStart:
    def __init__(self,control,selection,files,*,authenticate,guard):
        require(type(control) is H.HostUnitControl and control.applied,'CONTROL')
        self.control,self.journal=control,control.journal
        require(callable(authenticate) and callable(guard),'AUTHENTICATORS')
        require(type(selection) is dict and set(selection)=={'format','operationId','runtimePins','main','recovery','configurations','filePins'}
            and selection['format']=='ido-launch0149-owner-units-v1','SELECTION')
        require(selection['operationId']==self.journal.plan['operationId'] and selection['runtimePins']==dict(
            manifest=self.journal.plan['toManifestSha256'],template=self.journal.plan['toTemplateSha256']),'BINDING')
        self.selection,self.files=copy.deepcopy(selection),copy.deepcopy(files)
        self.main,self.recovery=selection['main'],selection['recovery']
        require(self.main!=self.recovery and all(C.unit_name(x,'service') for x in (self.main,self.recovery)),'UNITS')
        rows={x['name']:x for x in control.contract['units']}
        require(rows[self.main]['control']=='fence' and rows[self.recovery]['control']=='observe','OLD_UNIT_CONTROLS')
        filename=selection_filename(self.journal.plan)
        paths={str(H.SYSTEMD/(name+'.d')/filename) for name in (self.main,self.recovery)}
        require(set(files)==set(selection['filePins'])==paths and set(selection['configurations'])=={self.main,self.recovery},'FILES')
        for path,raw in files.items():
            require(type(raw) is bytes and 0<len(raw)<65536 and b'\x00' not in raw
                and M.sha(raw)==selection['filePins'][path] and not os.path.lexists(path),'FILE_PIN_OR_EXISTS')
        for name,config in selection['configurations'].items():
            require(config['Id']==name and config['FragmentPath']==rows[name]['configuration']['FragmentPath']
                and config['NeedDaemonReload'] is False and config['Transient'] is False
                and config['RefuseManualStart'] is False and config['RefuseManualStop'] is False
                and config['service']['Restart']=='no','CONFIGURATION')
            require(config['DropInPaths']==sorted(rows[name]['configuration']['DropInPaths']+
                [str(H.SYSTEMD/(name+'.d')/filename)],key=lambda p:Path(p).name),'DROPIN_SET')
        self.authenticate,self.external_guard=authenticate,guard
        self.pid,self.used,self.token=os.getpid(),False,None
        self.installed,self.loaded,self.released,self.dispatched=False,False,False,False
        self.known={};self.root=self.journal.lease.private/M.DIRECTORY/'owner-start'
        snapshot=self.journal.snapshot()
        require(snapshot['revision']==10 and snapshot['lastAction']=='handoff-template'
            and snapshot['lastPhase']=='confirmed','HANDOFF_NOT_CONFIRMED')
        self.verify();require(not os.path.lexists(self.root),'PREVIOUS_ATTEMPT')

    def authority(self):
        with self.journal.lease.readonly_sources():
            require(self.pid==os.getpid(),'PROCESS')
            self.journal._check();self.control.authority()
            require(self.authenticate(copy.deepcopy(self.selection),copy.deepcopy(self.files)) is True,'AUTHENTICATION')
            require(self.external_guard() is True,'GUARD')
            self.journal._run_allowed('start-maintenance-db')

    def verify(self,*,configuration=True,runtime_dropin=None):
        with self.journal.lease.readonly_sources():
            self.authority();c=self.control
            if runtime_dropin is not None:
                path,raw=runtime_dropin
                require(self.dispatched and Path(path)==Path('/run/systemd/system')/(self.main+'.d')/'zzzz-0149-runtime-handoff.conf'
                    and raw==b'[Service]\nRuntimeMaxSec=infinity\n' and H.read(path)==raw,'RUNTIME_DROPIN')
            # Independent manager reads are still made on every authorization. Do
            # not cache loaded properties or writer/cgroup state across requests.
            # The snapshots never claimed cross-unit atomicity; source/lease/window
            # checks bracket them exactly as for the previous sequential reads.
            configuration_reader = c.configuration_reader or H.configuration
            names = [row['name'] for row in c.contract['units']]
            configurations = {}
            if configuration:
                if isinstance(configuration_reader, H.InheritedConfigurationReader):
                    configurations = configuration_reader.read_many(names)
                else:
                    with ThreadPoolExecutor(max_workers=min(8, len(names))) as pool:
                        configurations = dict(zip(names, pool.map(configuration_reader, names)))
            state_names = [row['name'] for row in c.contract['units']
                           if (row['control'] in ('fence','stop') and row['name'] != self.main)
                           or (row['name'] == self.main and self.loaded and not self.dispatched)]
            states = C.observe_many(state_names)
            for path,digest in c.contract['sources'].items():require(M.sha(H.read(path))==digest,'OLD_SOURCE_CHANGED')
            require(set(os.listdir(c.root))==set(c.known),'FENCE_RECORD_SET')
            for name,raw in c.known.items():require(H.read(c.root/name)==raw,'FENCE_RECORD_CHANGED')
            if self.used:
                require(set(os.listdir(self.root))==set(self.known),'START_RECORD_SET')
                for name,raw in self.known.items():require(H.read(self.root/name)==raw,'START_RECORD_CHANGED')
            if self.installed:
                for path,raw in self.files.items():require(H.read(path)==raw,'NEW_SOURCE_CHANGED')
            for row in c.contract['units']:
                name=row['name'];expected=copy.deepcopy(self.selection['configurations'][name]
                    if self.loaded and name in (self.main,self.recovery) else row['configuration'])
                fenced=row['control']!='observe' and not (name==self.main and self.released)
                path=c.overlay_path(name)
                if fenced:
                    require(H.read(path)==c.overlay,'FENCE_CHANGED')
                    expected['DropInPaths']=sorted(expected['DropInPaths']+[str(path)],key=lambda p:Path(p).name)
                    expected['RefuseManualStart']=True
                    expected['Conditions']=sorted(expected['Conditions']+[['ConditionPathExists',False,True,str(c.marker)]])
                elif name==self.main and self.released:require(not os.path.lexists(path),'MAIN_FENCE_REAPPEARED')
                if self.loaded and name==self.main and not self.dispatched:
                    require(C.drained(states[name]),'UNEXPECTED_START')
                    if configuration:
                        selected=expected['service']['WatchdogUSec']
                        observed=configurations[name]['service']['WatchdogUSec']
                        expected['service']['WatchdogUSec']=drained_watchdog(self.journal.plan,selected,observed,name=name)
                if runtime_dropin is not None and name==self.main:
                    expected['DropInPaths']=sorted(expected['DropInPaths']+[str(runtime_dropin[0])],key=lambda p:Path(p).name)
                if configuration:
                    observed=configurations[name]
                    if not self.loaded:
                        expected=H.stopped_configuration(name,expected,observed)
                    if observed!=expected:
                        error = LoadedConfigurationMismatch(name, configuration_differences(expected, observed))
                        self.mismatch = error.detail
                        raise error
                if row['control'] in ('fence','stop') and name!=self.main:
                    require(C.drained(states[name]),'OTHER_WRITER_RUNNING')
            if runtime_dropin is not None:require(H.read(runtime_dropin[0])==runtime_dropin[1],'RUNTIME_DROPIN_CHANGED')
            self.authority();return True

    def dispatch_guard(self):
        with self.journal.lease.readonly_sources():
            self.authority();t=self.token
            require(type(t) is M.Attempt and t is self.journal.token and t.action=='start-maintenance-db'
                and t.dispatched and not t.completed,'PARENT_TOKEN')

    def record(self,name,value):
        self.journal.lease.assert_dispatch_boundary()
        self.dispatch_guard();raw=M.canonical(value);H.new_file(self.root/name,raw);self.known[name]=raw;self.dispatch_guard()

    def dispatch(self,token):
        self.journal.lease.assert_dispatch_boundary()
        require(not self.used,'ALREADY_ATTEMPTED')
        self.token=token;self.dispatch_guard();self.verify()
        require(all(C.drained(C.observe(n)) for n in (self.main,self.recovery)),'OLD_OWNER_NOT_DRAINED')
        self.used=True;os.mkdir(self.root,0o700)
        os.fsync(self.journal.directory)
        self.record('selection.json',self.selection)
        for i,(path,raw) in enumerate(sorted(self.files.items())):
            path=Path(path);self.record(f'{i}-install-attempt.json',dict(path=str(path),sha256=M.sha(raw)))
            parent=H.directory(H.SYSTEMD)
            try:
                try:os.mkdir(path.parent.name,0o755,dir_fd=parent)
                except FileExistsError:pass
                os.fsync(parent)
            finally:os.close(parent)
            H.new_file(path,raw,0o644)
        self.installed=True
        self.record('load-attempt.json',dict(action='daemon-reload'))
        H.command(['/usr/bin/systemctl','--no-pager','daemon-reload']);self.loaded=True
        self.verify()
        self.record('main-fence-removal-attempt.json',dict(path=str(self.control.overlay_path(self.main))))
        path=self.control.overlay_path(self.main);parent=H.directory(path.parent)
        try:
            require(H.read(path)==self.control.overlay,'FENCE_PREIMAGE')
            self.dispatch_guard();os.unlink(path.name,dir_fd=parent);os.fsync(parent)
        finally:os.close(parent)
        self.released=True
        self.record('reload-after-removal-attempt.json',dict(action='daemon-reload'))
        H.command(['/usr/bin/systemctl','--no-pager','daemon-reload']);self.verify()
        require(all(C.drained(C.observe(n)) for n in (self.main,self.recovery)),'UNEXPECTED_START')
        self.record('start-attempt.json',dict(main=self.main,ownerStateMustMatchSealedHandoff=True))
        self.dispatch_guard();self.dispatched=True
        H.command(['/usr/bin/systemctl','--no-pager','start','--no-block','--',self.main])
        return dict(startDispatched=True,otherFencesRetained=True,automaticRetry=False,databaseReady=False)


if __name__=='__main__':raise SystemExit('LAUNCH0149_SEALED_CONTROLLER_REQUIRED')
