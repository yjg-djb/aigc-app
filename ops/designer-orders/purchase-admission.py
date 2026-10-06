"""Reopen only the verified purchase successor; observation never reruns migration.

Opening follows actual closed health and schema readback in the original window.
Failure after this call opens its gate closes that same owned gate. No database
rollback, old-service restart, payment or business acceptance is inferred.
"""
import copy
import importlib.util
import json
from pathlib import Path


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


S=load('purchase-switch')
P=load('purchase-phase-boundary')
I=load('purchase-host-inputs')


def require(ok,code='PURCHASE_ADMISSION_REFUSED'):
    if ok is not True:raise ValueError(code)


def forbidden(*args):raise ValueError('PURCHASE_ADMISSION_CANNOT_DISPATCH_SERVICE')


class Admission:
    def __init__(self,session,inputs,switch):
        require(inputs.session is session and inputs.C is session.C is switch.C)
        self.session,self.inputs,self.switch,self.C=session,inputs,switch,session.C
        self.record=dict(format='ido-purchase-admission-v1',binding=copy.deepcopy(switch.record))
        self.intent=self.C.PRIVATE/'purchase-admission-intent.json'
        self.complete=self.C.PRIVATE/'purchase-admission-complete.json'
        self.boundary=P.PhaseBoundary(session,inputs,switch)
        self.H=S.R.algorithm('health');self.H.AUTHORITY=S.R.AUTHORITY
        contract=json.loads(switch.files['release/'+S.R.ID+'/designer-deployment-contract.json'])
        manifest=copy.deepcopy(switch.manifest)
        release=switch.template['compose']['services']['api']['environment']['APP_RELEASE_SHA']
        require(contract['sourceCommit']==release and contract['schema']==manifest['schema'])
        manifest['apiSourceCommit']=release
        self.request=self.H.get
        self.health=self.H.RuntimeHealth(self.C,switch.binding,
            {'after':dict(manifest=manifest,template=switch.template,state=switch.new_state)},
            switch.reader.read,self.opened,self.get)

    def opened(self):
        require(self.switch.current.gate.verify() is False)
        return self.switch.gate.verify()

    def original(self):
        s=self.switch;session=self.session
        require(self.inputs.lease() is True and self.inputs.delivery() is True
                and session.read(session.path)==session.record
                and session.flow.frozen()['plan']==s.plan
                and s.journal.read()==dict(planSha256=s.journal.plan_sha,stage='purchase-complete'))
        for path,value in ((s.intent,s.record),(s.stop_path,s.stop),(s.retirement_path,s.retirement)):
            require(self.C.read(path,mode=0o400)==self.C.canonical(value))
        require(s.receipt('start') is True and s.receipt('stop') is False
                and s.binding.verify_effective_units('after') is True)
        state=s.reader.read();s.new_state.validate(state,S.R.ID,S.R.AUTHORITY)
        require(state['status']=='ready' and state['pending'] is None)
        require(self.inputs.previous_workers() is True)
        return state

    def opened_guard(self):
        state=self.original()
        require(self.C.read(self.intent,mode=0o400)==self.C.canonical(self.record) and self.opened() is True)
        require(self.boundary.inventory('start',self.switch.plan,self.switch.record) is True)
        require(self.switch.reader.read()==state and self.inputs.lease() is True)
        return True

    def get(self,path):
        self.opened_guard()
        status,raw=self.request(path)
        require(type(status) is int and type(raw) is bytes and len(raw)<=65536)
        if path=='/manage/':require(status==200 and raw==self.switch.files['management-web/index.html'])
        self.opened_guard()
        return status,raw

    def observe(self):
        self.opened_guard()
        require(self.health.verify_ready('after',True) is True)
        self.opened_guard()
        if self.session.exists(self.complete):
            require(self.C.read(self.complete,mode=0o400)==self.C.canonical(self.record))
        else:
            # A lost reply after opening is reconciled without another opening,
            # migration, state transition or service start.
            self.C.write_new(self.complete,self.C.canonical(self.record),0o400)
        return dict(status='purchase-service-live',admissionOpened=True,servicesHealthy=True,
                    purchaseSchemaVerifiedBeforeOpening=True,businessFlowsTested=False,paymentTested=False,
                    releaseReady=False)

    def open(self,completion):
        require(completion.session is self.session and completion.switch is self.switch)
        require(not self.session.exists(self.complete),'PURCHASE_ADMISSION_ALREADY_COMPLETED')
        # This runs the real HTTP/SQL providers plus backup/installer checks.
        require(completion.switch.ready_closed()['status']=='purchase-ready-closed')
        self.original();require(self.opened() is False)
        if not self.session.exists(self.intent):
            self.C.write_new(self.intent,self.C.canonical(self.record),0o400)
        require(self.C.read(self.intent,mode=0o400)==self.C.canonical(self.record))
        completion.guard('start',completion.plan,completion.switch.record)
        try:
            self.C.write_new(self.switch.gate.DIRECTORY/'open.json',self.switch.gate.RECORD,0o444)
            return self.observe()
        except BaseException:
            # Only close this exact prepared gate, never another runtime's file.
            require(self.inputs.lease() is True)
            require(self.C.read(self.intent,mode=0o400)==self.C.canonical(self.record))
            if self.opened():
                (self.switch.gate.DIRECTORY/'open.json').unlink()
                self.C.fsync_directory(self.switch.gate.DIRECTORY)
            require(self.opened() is False)
            raise


def observe_existing(session,inputs):
    frozen=session.flow.frozen();require(frozen is not None)
    switch=S.PurchaseSwitch(session.runtime,session.flow.journal(frozen),frozen['plan'],
        receipt_raw=inputs.receipt,receipt_sha256=I.RECEIPT_SHA,web_read=inputs.web_read,
        manifest_sha256=I.MANIFEST,guard=forbidden,released=forbidden,credentials=inputs.credentials)
    return Admission(session,inputs,switch).observe()
