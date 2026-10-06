"""Return to the unchanged runtime only when purchase installation never began.

Explicit incident recovery, not a renewed installation window. Preserve every
original record, backup and volume. Frozen purchase plans/workers forbid this path.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re
import types


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


I=load('purchase-host-inputs')
P=load('purchase-session')
ABSENT=('backup-complete','plan','worker-create','worker-binding','worker-dispatch','database-retirement',
        'switch','service-start-dispatch','service-stop-dispatch','admission-intent','admission-complete')


def require(ok,code='PURCHASE_PREINSTALL_RETURN_REFUSED'):
    if ok is not True:raise ValueError(code)


class ReturnBeforeInstall:
    def __init__(self,inputs,source_directory,report):
        self.inputs,self.C,self.runtime=inputs,inputs.C,inputs.runtime
        self.report=report
        self.scope=dict(executionId=I.R.ID,**I.IDENTITIES,deliverySha256=I.D.SOURCE,image=I.IMAGE)
        self.session=dict(format='ido-purchase-session-v1',scope=self.scope,baseline=I.BASELINE,
            configurationSha256=I.CONFIGURATION,sourceDirectory=source_directory,windowSeconds=1800)
        self.stop=self.read('stop-intent')
        require(set(self.stop)=={'format','scope','configurationSha256','started','windowSeconds'}
            and self.stop['format']=='ido-purchase-stop-intent-v1' and self.stop['scope']==self.scope
            and self.stop['configurationSha256']==I.CONFIGURATION and self.stop['windowSeconds']==1800)
        I.R.algorithm('proof-window').validate_clock(self.stop['started'])
        self.bound_scope={**self.scope,'stopIntentSha256':P.F.B.digest(self.stop)}
        self.backup=dict(format='ido-designer-backup-intent-v1',scope=self.bound_scope,
            scopeSha256=P.F.B.digest(dict(format='ido-designer-backup-scope-v1',**self.bound_scope)))
        self.new_gate=I.R.module('return_new_gate',inputs.files['runtime/linux-admission.py'],
            Path(I.D.AFTER)/'runtime/linux-admission.py')
        require(self.new_gate.DIRECTORY==Path(I.D.AFTER)/'admission')
        self.base()
        runtime,files=self.runtime.public_files();launcher='release/'+I.R.ID+'/service-start.sh'
        lease=types.SimpleNamespace(assert_lease=inputs.lease)
        self.resources=P.PurchaseDatabaseTakeover(self.C,lease,self.stopped,self.stopped,runtime['template'],
            str(I.R.ROOT/launcher),I.R.sha(files[launcher]),self.backup['scopeSha256'],self.forbidden,self.forbidden)
        self.handoff=self.resources.reopen()
        self.record=dict(format='ido-purchase-preinstall-return-v1',sessionSha256=P.F.B.digest(self.session),
            stopIntentSha256=P.F.B.digest(self.stop),backupIntentSha256=P.F.B.digest(self.backup),
            bindingsSha256=P.F.B.digest({k:v.binding for k,v in self.handoff.sources.items()}))
        # Actual pinned health implementation, with the old runtime bound as before.
        health_manifest=copy.deepcopy(runtime['manifest'])
        health_manifest['apiSourceCommit']=runtime['template']['compose']['services']['api']['environment']['APP_RELEASE_SHA']
        self.health=self.runtime.H.RuntimeHealth(self.C,self.runtime.binding,
            {'before':dict(manifest=health_manifest,template=runtime['template'],state=self.runtime.reader.states['before'])},
            self.runtime.reader.read,self.runtime.gate.verify)

    @staticmethod
    def forbidden(*args):raise ValueError('PURCHASE_RETURN_CANNOT_CREATE_DATABASE_OR_BACKUP')

    def path(self,name):return self.C.PRIVATE/('purchase-'+name+'.json')
    def exists(self,name):
        p=self.path(name);return p.exists() or p.is_symlink()
    def read(self,name):return json.loads(self.C.read(self.path(name),mode=0o400))

    def base(self):
        require(self.inputs.lease() is True and self.inputs.journal.read() is None)
        require(self.read('session')==self.session and self.read('stop-intent')==self.stop
            and self.read('stop-dispatch')==dict(format='ido-purchase-stop-dispatch-v1',stopIntentSha256=P.F.B.digest(self.stop))
            and self.read('backup-intent')==self.backup)
        require(not any(self.exists(name) for name in ABSENT),'PURCHASE_INSTALLATION_MAY_HAVE_STARTED')
        require(self.runtime.configuration()==I.CONFIGURATION and self.new_gate.verify() is False)
        # Installer discovery is independent of the absence of its files.
        for label in ('io.ido.purchase-migration.plan','io.ido.designer-migration.plan'):
            selection='-aq' if label=='io.ido.purchase-migration.plan' else '-q'
            require(not self.C.docker(['container','ls',selection,'--no-trunc','--filter','label='+label]).strip(),
                    'PURCHASE_RETURN_WORKER_PRESENT')
        return True

    def stopped(self):
        self.base();require(self.runtime.gate.verify() is False and self.runtime.stopped() is True)
        return True

    def receipt(self,name):
        require(self.read(name)==self.record);return True

    def claim(self,name):
        self.base()
        if not self.exists(name):self.C.write_new(self.path(name),self.C.canonical(self.record),0o400)
        return self.receipt(name)

    def rows(self,*filters):
        rows=self.C.docker(['container','ls','-aq','--no-trunc',
            *[v for f in filters for v in ('--filter',f)]]).decode().split()
        require(len(rows)==len(set(rows)) and all(re.fullmatch('[a-f0-9]{64}',v) for v in rows))
        return rows

    def present(self,source):
        cid=source.binding['containerId'];rows=self.rows('id='+cid);require(rows in ([],[cid]));return bool(rows)

    def no_clients(self):
        owners={s.binding['containerId']:s.binding for s in self.handoff.sources.values()}
        points=[Path(self.C.inspect('volume',b['volume'])['Mountpoint']) for b in owners.values()]
        require(all(p.is_absolute() and str(p)!='/' and '..' not in p.parts for p in points))
        before=self.rows()
        for cid in before:
            value=self.C.inspect('container',cid);require(value['Id']==cid)
            if cid in owners:continue
            for mount in value['Mounts']:
                p=Path(mount['Source'])
                require(mount['RW'] is not True or not any(p==q or p.is_relative_to(q) or q.is_relative_to(p) for q in points),
                        'PURCHASE_RETURN_FOREIGN_MOUNT')
            network=value['HostConfig']['NetworkMode']
            if network.startswith('container:'):
                ref=network.split(':',1)[1].removeprefix('/')
                require(not any(ref==b['name'] or (re.fullmatch('[a-f0-9]{1,64}',ref) and owner.startswith(ref))
                    for owner,b in owners.items()),'PURCHASE_RETURN_FOREIGN_CLIENT')
        require(set(before)==set(self.rows()))

    def release(self):
        self.report('verify-original-database-owners');self.stopped();self.no_clients()
        existing=self.exists('preinstall-return-intent')
        if existing:self.receipt('preinstall-return-intent')
        for source in self.handoff.sources.values():
            if self.present(source):source.verify(allow_exited=existing)
            else:require(existing)
        self.claim('preinstall-return-intent')
        for role,source in self.handoff.sources.items():
            self.stopped();self.no_clients();self.receipt('preinstall-return-intent')
            if self.present(source):
                source.verify(allow_exited=True)
                cid=source.binding['containerId']
                if self.C.inspect('container',cid)['State']['Running']:
                    self.report('stop-maintenance-'+role)
                    self.C.docker(['container','stop','--time','30',cid])
                source.verify(allow_exited=True)
                state=self.C.inspect('container',cid)['State']
                require(state['Status']=='exited' and state['Running'] is False and state['ExitCode']==0)
                self.stopped();self.receipt('preinstall-return-intent')
                self.C.docker(['container','rm',cid]) # Never force or delete volumes.
            self.handoff.released_volume(role)
        require(self.handoff.verify_released() is True)
        self.claim('preinstall-return-released')

    def run(self):
        self.base()
        if not self.exists('preinstall-return-start-dispatch'):
            require(self.runtime.gate.verify() is False)
            self.release();self.stopped();require(self.handoff.verify_released() is True)
            self.claim('preinstall-return-start-dispatch')
            self.report('start-original-service')
            self.C.command(['/usr/bin/systemctl','start',self.runtime.U.MAIN],timeout=630,limit=16384)
        self.base();self.receipt('preinstall-return-start-dispatch');self.receipt('preinstall-return-released')
        self.report('check-original-service-health')
        opened=self.runtime.gate.verify()
        if not opened:
            require(not self.exists('preinstall-return-complete'),'PURCHASE_RETURN_COMPLETED_GATE_CLOSED')
            require(self.health.verify_ready('before',False) is True)
            self.base();self.claim('preinstall-return-open-intent')
            try:
                self.C.write_new(self.runtime.gate.DIRECTORY/'open.json',self.runtime.gate.RECORD,0o444)
                require(self.health.verify_ready('before',True) is True)
            except BaseException:
                self.inputs.lease();self.receipt('preinstall-return-open-intent')
                if self.runtime.gate.verify():
                    (self.runtime.gate.DIRECTORY/'open.json').unlink();self.C.fsync_directory(self.runtime.gate.DIRECTORY)
                raise
        else:
            self.receipt('preinstall-return-open-intent')
            require(self.health.verify_ready('before',True) is True)
        self.base();self.claim('preinstall-return-complete')
        return dict(status='purchase-update-aborted-original-service-restored',admissionOpened=True,
            purchaseInstalled=False,volumesRemoved=False,recordsPreserved=True,businessFlowsTested=False,paymentTested=False)
