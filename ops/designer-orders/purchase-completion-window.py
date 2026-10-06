"""Explicit completion-only deadline, bound to the already committed purchase.

The original stop intent is never edited or renewed. This capability cannot be
used by stop/prepare/install. It authorizes bounded forward completion only;
live ownership, backup, health and SQL checks remain the caller's responsibility.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value


P=load('purchase-session')
I=load('purchase-host-inputs')
NAMES=('session','stop-intent','stop-dispatch','backup-intent','backup-complete','plan',
       'worker-create','worker-binding','worker-dispatch','database-retirement',
       *('database-'+r+'-'+s for r in ('app-db','identity-db') for s in ('create','binding','start')))
ABSENT=('worker-cleanup','worker-recovery','service-stop-dispatch')


def require(ok, code='PURCHASE_COMPLETION_WINDOW_REFUSED'):
    if ok is not True:raise ValueError(code)


def forbidden(*args):raise ValueError('PURCHASE_COMPLETION_CANNOT_INSTALL')


class CompletionWindow:
    def __init__(self, inputs, source_directory, controller_sha256):
        self.inputs,self.C=inputs,inputs.C
        self.clock=I.R.algorithm('proof-window')
        self.path=self.C.PRIVATE/'purchase-completion-window.json'
        require(re.fullmatch('[a-f0-9]{64}',controller_sha256) is not None)
        require(inputs.session is None and inputs.lease() is True)
        self.originals={name:self.C.read(self.C.PRIVATE/('purchase-'+name+'.json'),mode=0o400)
                        for name in NAMES}
        self.stop=json.loads(self.originals['stop-intent'])
        scope=dict(executionId=I.R.ID,**I.IDENTITIES,deliverySha256=I.D.SOURCE,image=I.IMAGE)
        self.session=dict(format='ido-purchase-session-v1',scope=scope,baseline=I.BASELINE,
            configurationSha256=I.CONFIGURATION,sourceDirectory=source_directory,windowSeconds=1800)
        require(json.loads(self.originals['session'])==self.session)
        require(self.stop['format']=='ido-purchase-stop-intent-v1' and self.stop['scope']==scope
                and self.stop['configurationSha256']==I.CONFIGURATION and self.stop['windowSeconds']==1800)
        require(json.loads(self.originals['stop-dispatch'])==dict(format='ido-purchase-stop-dispatch-v1',
                stopIntentSha256=P.F.B.digest(self.stop)))
        self.flow=P.F.PurchaseFlow(self.C,inputs.progress,{**scope,'stopIntentSha256':P.F.B.digest(self.stop)},
            **I.BASELINE,configuration_sha256=I.CONFIGURATION,stopped=forbidden,
            environment=forbidden,previous_worker=forbidden)
        self.frozen=self.flow.frozen();require(self.frozen is not None)
        self.journal=self.flow.journal(self.frozen)
        require(self.journal.read()==dict(planSha256=self.frozen['planSha256'],stage='purchase-complete'))
        self.progress_raw=self.C.read(self.C.PRIVATE/'progress.json',mode=0o600)
        self.binding=dict(controllerSha256=controller_sha256,sessionSha256=P.F.B.digest(self.session),
            planSha256=self.journal.plan_sha,records={n:I.R.sha(raw) for n,raw in self.originals.items()},
            progressSha256=I.R.sha(self.progress_raw),image=I.IMAGE,manifestSha256=I.MANIFEST,
            receiptSha256=I.RECEIPT_SHA,purpose='complete-installed-purchase-only')
        self.facts()
        existed=P.PurchaseSession.exists(self.path)
        if not existed:
            # First issuance is restricted to the exact observed pre-switch state.
            for name in ('switch','service-start-dispatch','admission-intent','admission-complete'):
                require(not P.PurchaseSession.exists(self.C.PRIVATE/('purchase-'+name+'.json')))
            require(inputs.delivery() is True and inputs.previous_workers() is True)
            require(inputs.runtime.configuration()==I.CONFIGURATION and inputs.runtime.stopped() is True)
            gate=I.R.module('completion_target_gate',inputs.files['runtime/linux-admission.py'],
                           Path(I.D.AFTER)/'runtime/linux-admission.py')
            require(gate.DIRECTORY==Path(I.D.AFTER)/'admission' and gate.verify() is False)
            self.verify_installer(source_directory)
            self.facts()
            now=self.clock.clock()
            require(self.clock.elapsed(self.stop['started'],now)>=self.stop['windowSeconds'],
                    'PURCHASE_ORIGINAL_WINDOW_STILL_ACTIVE')
            value=dict(format='ido-purchase-completion-window-v1',binding=self.binding,
                       started=now,windowSeconds=1800)
            self.C.write_new(self.path,self.C.canonical(value),0o400)
        self.record=json.loads(self.C.read(self.path,mode=0o400))
        require(set(self.record)=={'format','binding','started','windowSeconds'}
                and self.record['format']=='ido-purchase-completion-window-v1'
                and self.record['binding']==self.binding and self.record['windowSeconds']==1800)
        self.check(self.stop,'release')

    def facts(self):
        require(self.inputs.lease() is True and self.journal.assert_lease() is True)
        require(self.flow.frozen()==self.frozen and self.journal.read()==dict(
            planSha256=self.journal.plan_sha,stage='purchase-complete'))
        for name,raw in self.originals.items():
            require(self.C.read(self.C.PRIVATE/('purchase-'+name+'.json'),mode=0o400)==raw,
                    'PURCHASE_COMPLETION_RECORD_CHANGED')
        require(self.C.read(self.C.PRIVATE/'progress.json',mode=0o600)==self.progress_raw)
        for name in ABSENT:
            require(not P.PurchaseSession.exists(self.C.PRIVATE/('purchase-'+name+'.json')))
        return True

    def verify_installer(self, directory):
        runtime,files=self.inputs.runtime.public_files()
        launcher='release/'+I.R.ID+'/service-start.sh'
        resources=P.PurchaseDatabaseTakeover(self.C,self.journal,self.facts,self.facts,
            runtime['template'],str(I.R.ROOT/launcher),I.R.sha(files[launcher]),
            P.F.B.digest({'format':'ido-designer-backup-scope-v1',**self.flow.scope}),forbidden,forbidden)
        handoff=resources.reopen();bindings={r:s.binding for r,s in handoff.sources.items()}
        b=bindings['app-db'];env=dict(x.split('=',1) for x in b['environment'])
        worker=P.F.W.PurchaseWorker(self.C,self.journal,self.frozen['plan'],
            dict(containerId=b['containerId'],image=b['image'],user=env['POSTGRES_USER'],database=env['POSTGRES_DB']),
            directory,self.inputs.verify_sources,self.facts)
        worker.binding=json.loads(self.originals['worker-binding'])
        require(P.R.stopped_worker(worker) is True)
        state=P.R.W.container_state(self.C,worker.binding)
        require(state['ExitCode']==0 and state['OOMKilled'] is False and state['Error']=='')
        require(json.loads(self.originals['database-retirement'])==dict(format='ido-purchase-database-retirement-v1',
            planSha256=self.journal.plan_sha,bindingsSha256=P.F.B.digest(bindings),
            workerBindingSha256=P.F.B.digest(worker.binding)))

    def check(self, stop, action):
        require(action in ('release','select','start','stop') and stop==self.stop)
        # A separately owned emergency stop remains possible after deadline,
        # but may never change/delete the completion grant or original records.
        require(self.inputs.lease() is True and self.journal.assert_lease() is True)
        require(self.journal.read()==dict(planSha256=self.journal.plan_sha,stage='purchase-complete'))
        for name,raw in self.originals.items():
            require(self.C.read(self.C.PRIVATE/('purchase-'+name+'.json'),mode=0o400)==raw)
        require(self.C.read(self.C.PRIVATE/'progress.json',mode=0o600)==self.progress_raw)
        require(json.loads(self.C.read(self.path,mode=0o400))==self.record)
        now=self.clock.clock()
        self.clock.elapsed(self.stop['started'],now)
        elapsed=self.clock.elapsed(self.record['started'],now)
        require(action=='stop' or elapsed<self.record['windowSeconds'],'PURCHASE_COMPLETION_WINDOW_EXPIRED')
        return True
