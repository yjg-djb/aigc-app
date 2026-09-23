"""One corrected-contract continuation inside the ORIGINAL maintenance deadline.
No migration, backup rewrite, paid retry, or extension of the user's window.
"""
import json
from pathlib import Path
import hashlib

ORIGINAL='managed-system-models-20260923-v1'
FOLDER='managed-model-contract-recovery-20260923-v2'
def require(ok):
    if ok is not True:raise ValueError('MANAGED_CONTRACT_RECOVERY_REFUSED')

def host_class(base,operations,managed,derive,delivery):
    Parent=managed.host_class(base,operations,derive,delivery)
    base.OPERATION_FOLDER=FOLDER
    class Recovery(Parent):
        def original(self):
            root=self.C.PRIVATE/ORIGINAL
            values={}
            for name,pin in delivery['receipts'].items():
                raw=self.C.read(root/name,mode=0o400)
                require(hashlib.sha256(raw).hexdigest()==pin);values[name]=json.loads(raw)
            require(not (root/'model-import-dispatch.json').exists())
            require(values['cleanup-complete.json']['ownedProcessesStopped'] is True)
            self.frozen=values['activation-plan.json'];self.activation=self.frozen['activation']
            return values
        def check(self):
            self.lease();self.verify_delivery();self.verify_release_inputs();self.original()
            require(all(g.verify() is False for g in self.gates.values()))
            require(self.health.verify_all_stopped() is True and self.selected()=='before')
            s=self.reader.read();require(s['status']=='stopped' and s['revision']==2361 and s['pending'] is None)
            require(not s['resources']['container'] and not s['resources']['network'])
            for volume in s['resources']['volume'].values():
                require(self.C.docker(['container','ls','-aq','--filter','volume='+volume]).strip()==b'')
            require(self.binding.verify_effective_units('before') is True)
            self.binding.baseline_units();require(not self.folder.exists())
            return dict(status='contract-recovery-preflight-passed',paidCalls=0)
        def safe_failure(self):
            self.cleanup_mode=True;self.boundary();self.close_gates()
            self.systemctl('stop',*self.units.UNITS,timeout=630);self.stopped_writers()
            self.record('failure',dict(admissionOpen=False,automaticRetry=False,databasesRestored=False))
        def apply(self,authorize):
            require(authorize(self.scope) is True);self.authorize=authorize;self.check()
            original=self.original()
            self.intent=dict(scope=self.scope,started=original['intent.json']['started'],deadline=original['intent.json']['deadline'],originalMaintenance=ORIGINAL)
            self.folder.mkdir(mode=0o700);self.C.fsync_directory(self.folder.parent);self.record('intent',self.intent)
            try:
                self.guard()
                self.record('activation-verified',original['activation-verified.json'])
                self.record('databases-released',original['databases-released.json'])
                self.select();self.start('after');self.reopen('after')
            except BaseException:self.safe_failure();raise
            try:
                result=self.import_model()
                return dict(status='managed-models-live',model=result,displayAccepted=False)
            except BaseException:
                self.record('model-import-unconfirmed',dict(automaticRetry=False,servicesRestored=True))
                return dict(status='managed-models-service-live-import-unconfirmed',displayAccepted=False,automaticRetry=False)
    return Recovery
