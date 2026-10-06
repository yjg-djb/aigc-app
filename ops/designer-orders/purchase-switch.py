"""Forward purchase selection/start/recovery; never opens admission or rolls back DB.

Sealed host supplies authenticated build receipt, guard(action, plan, binding),
released() and private credentials. Real health/readback providers are wired
by default; explicit provider injection remains available for isolated tests. Guard
must reverify original backup, source/image, other writers and installer ownership;
stop authorization is separate from start authorization. Do not use the old-only
PurchaseSession.preflight/Flow.boundary after selecting successor units.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import traceback


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


HERE = Path(__file__).parent
R = load(HERE / 'purchase-runtime.py')
H = load(HERE / 'purchase-host.py')
D = load(HERE.parent / 'designer-workspace/purchase-runtime-derive.py')
I = load(HERE.parent / 'designer-workspace/build-purchase-image.py')
T = load(HERE / 'purchase-transition.py')


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_SWITCH_REFUSED')


def failure_report(error, operation):
    """Public codes/locations only; never exception text, argv, SQL or locals."""
    chain=[];seen=set()
    while error is not None and id(error) not in seen and len(chain)<4:
        seen.add(id(error))
        message=str(error)
        code=message if re.fullmatch(r'(?:PURCHASE|DOCKER|SESSION|RUNTIME|BACKUP)_[A-Z_0-9]{1,80}',message) else 'DETAIL_WITHHELD'
        frames=traceback.extract_tb(error.__traceback__)
        chain.append(dict(code=code,errorType=type(error).__name__,
            locations=[Path(f.filename).name+':'+str(f.lineno) for f in frames[-5:]]))
        error=error.__cause__
    return dict(status='purchase-service-check-failed',operation=operation,causes=chain)


class PurchaseSwitch:
    def __init__(self, current, journal, plan, *, receipt_raw, receipt_sha256, web_read,
                 manifest_sha256, guard, released, credentials=None, ready=None, purchase_readback=None, completion_window=None):
        require(journal.C is current.C and H.plan_sha(plan) == journal.plan_sha
                and plan['executionId'] == R.ID and H.B.valid_hash(manifest_sha256))
        require(all(callable(fn) for fn in (web_read, guard, released)))
        require((callable(credentials) and ready is None and purchase_readback is None)
                or (credentials is None and callable(ready) and callable(purchase_readback)))
        self.current, self.C, self.journal, self.plan = current, current.C, journal, copy.deepcopy(plan)
        self.guard, self.released = guard, released
        self.ready, self.purchase_readback = ready, purchase_readback
        self.receipt_raw, self.receipt_sha = receipt_raw, receipt_sha256
        require(D.receipt_image(receipt_raw, receipt_sha256) == plan['image'])
        self.files = D.derive(lambda n: self.C.read(R.ROOT / n), web_read, receipt_raw, receipt_sha256)
        self.manifest = json.loads(self.files['ai-deployment-manifest.json'])
        require(D.sha(self.files['ai-deployment-manifest.json']) == manifest_sha256)
        self.template = json.loads(self.files['runtime/linux-runtime-template.json'])
        self.target = Path(D.AFTER)
        self.U, self.B = R.algorithm('unit-switch'), R.algorithm('runtime-binding')
        self.U.BEFORE, self.U.AFTER, self.U.AUTHORITY = D.BEFORE, D.AFTER, R.AUTHORITY
        self.binding = self.B.RuntimeBinding(self.C, None, self.U)
        self.completion_window = completion_window
        self.clock = R.algorithm('proof-window')
        self.stop_path = self.C.PRIVATE / 'purchase-stop-intent.json'
        self.retirement_path = self.C.PRIVATE / 'purchase-database-retirement.json'
        self.stop = json.loads(self.C.read(self.stop_path, mode=0o400))
        self.retirement = json.loads(self.C.read(self.retirement_path, mode=0o400))
        require(self.stop['format'] == 'ido-purchase-stop-intent-v1'
                and set(self.stop) == {'format','scope','configurationSha256','started','windowSeconds'}
                and self.stop['configurationSha256'] == plan['configurationSha256']
                and type(self.stop['windowSeconds']) is int and 0 < self.stop['windowSeconds'] <= 1800)
        require(set(self.stop['scope']) == {'executionId','databaseIdentity','identityDatabaseIdentity','deliverySha256','image'}
                and H.B.valid_hash(self.stop['scope']['identityDatabaseIdentity'])
                and all(self.stop['scope'][k] == plan[k] for k in H.BASE if k != 'backupSha256'))
        require(set(self.retirement) == {'format','planSha256','bindingsSha256','workerBindingSha256'}
                and self.retirement['format'] == 'ido-purchase-database-retirement-v1'
                and self.retirement['planSha256'] == journal.plan_sha
                and all(H.B.valid_hash(self.retirement[k]) for k in ('bindingsSha256','workerBindingSha256')))
        self.record = dict(format='ido-purchase-switch-v1',planSha256=journal.plan_sha,
            beforeManifestSha256=D.PARENT,afterManifestSha256=manifest_sha256,
            beforeTemplateSha256=R.TEMPLATE,afterTemplateSha256=self.manifest['newTemplateSha256'],
            buildReceiptSha256=receipt_sha256,stopIntentSha256=H.B.digest(self.stop),
            retirementSha256=H.B.digest(self.retirement),fromDirectory=D.BEFORE,toDirectory=D.AFTER)
        self.intent = self.C.PRIVATE / 'purchase-switch.json'
        runtime = R.module('successor_runtime', self.files['runtime/linux-runtime.py'], self.target/'runtime/linux-runtime.py')
        state_raw = self.files['runtime/linux-state.py'].decode()
        require(state_raw.count(R.STATE_IMPORT) == 1)
        self.new_state = R.module('successor_state', state_raw.replace(R.STATE_IMPORT,''),
                                  self.target/'runtime/linux-state.py', RUNTIME=runtime)
        self.gate = R.module('successor_gate', self.files['runtime/linux-admission.py'],self.target/'runtime/linux-admission.py')
        require(self.gate.DIRECTORY == self.target/'admission')
        host = R.algorithm('host'); host.AUTHORITY = R.AUTHORITY
        self.reader = host.StateReader.__new__(host.StateReader)
        self.reader.states = {'before':current.reader.states['before'],'after':self.new_state}
        health = R.algorithm('health'); health.AUTHORITY = R.AUTHORITY
        old, _ = current.public_files()
        self.health = health.RuntimeHealth(self.C,self.binding,
            {'before':{**old,'state':self.reader.states['before']},
             'after':dict(manifest=self.manifest,template=self.template,state=self.new_state)},
            lambda:self.reader.read(), lambda:not self.closed())
        self.units = self.U.UnitSelection(self.C,self.systemctl,self.selection_guard,self.binding.baseline_units())
        self.transition = T.PurchaseTransition(self)
        if credentials is not None:
            probes = load(HERE / 'purchase-successor-probes.py')
            self.probes = probes.PurchaseSuccessorProbes(self, credentials)
            self.ready, self.purchase_readback = self.probes.ready, self.probes.purchase_readback

    @staticmethod
    def exists(path):
        return path.exists() or path.is_symlink()

    def systemctl(self, *args):
        return self.C.command(['/usr/bin/systemctl',*args],timeout=630 if args[0] in ('start','stop') else 30,limit=32768)

    def closed(self):
        require(self.current.gate.verify() is False and self.gate.verify() is False)
        return True

    def delivery(self):
        self.current.public_files()
        for name, content in self.files.items():
            require(self.C.read(self.target/name) == content)
        require(D.receipt_image(self.receipt_raw,self.receipt_sha) == self.plan['image'])
        parent = self.C.inspect('image',D.PARENT_IMAGE)
        image = self.C.inspect('image',self.plan['image'])
        require(parent['Id'] == D.PARENT_IMAGE and image['Id'] == self.plan['image']
                and parent['Os'] == 'linux' and parent['Architecture'] == 'amd64'
                and parent['Config']['User'] == '1000:1000' and bool(parent['RootFS']['Layers']))
        I.verify_successor(parent,image,{'imageManifestSha256':D.IMAGE_MANIFEST})
        return True

    def check_window(self, action):
        if self.completion_window is not None:
            require(self.completion_window.check(self.stop, action) is True)
        else:
            elapsed = self.clock.elapsed(self.stop['started'], self.clock.clock())
            require(action == 'stop' or elapsed < self.stop['windowSeconds'])
        return True

    def check(self, action):
        require(action in ('select','start','stop') and os.geteuid() == 0)
        require(H.plan_sha(self.plan) == self.journal.plan_sha)
        require(self.journal.assert_lease() is True and self.journal.read() ==
                dict(planSha256=self.journal.plan_sha,stage='purchase-complete'))
        require(json.loads(self.C.read(self.stop_path,mode=0o400)) == self.stop
                and json.loads(self.C.read(self.retirement_path,mode=0o400)) == self.retirement)
        self.check_window(action)
        if self.exists(self.intent):
            require(self.C.read(self.intent,mode=0o400) == self.C.canonical(self.record))
        self.closed(); self.delivery(); self.binding.baseline_units()
        require(self.guard(action,copy.deepcopy(self.plan),copy.deepcopy(self.record)) is True)
        self.check_window(action)
        self.closed()
        require(self.journal.assert_lease() is True)
        return True

    def stopped(self):
        require(self.health.verify_all_stopped() is True)
        for unit in self.U.UNITS:
            raw = self.systemctl('show',unit,'--property=LoadState,ActiveState,SubState,Job,MainPID,ControlPID,Restart','--all')
            rows=raw.decode('ascii').splitlines(); fields=dict(row.split('=',1) for row in rows)
            require(len(rows)==len(fields)==7 and set(fields)=={'LoadState','ActiveState','SubState','Job','MainPID','ControlPID','Restart'})
            require(fields['LoadState']=='loaded' and fields['Restart']=='no' and fields['Job']==''
                    and fields['MainPID']==fields['ControlPID']=='0'
                    and (fields['ActiveState'],fields['SubState']) in (('inactive','dead'),('failed','failed')))
        require(self.health.verify_all_stopped() is True)
        return True

    def selection_guard(self):
        self.check('select'); self.stopped()
        require(not self.receipt('start') and not self.receipt('stop') and self.released() is True)
        return True

    def selected_guard(self):
        self.selection_guard()
        require(self.units.inspect() == self.U.dropins(D.AFTER))
        require(self.binding.verify_effective_units('after') is True)
        return True

    def select(self):
        self.selection_guard()
        if not self.exists(self.intent):
            require(self.current.configuration() == self.plan['configurationSha256'])
            self.C.write_new(self.intent,self.C.canonical(self.record),0o400)
        self.selection_guard()
        require(self.units.select_candidate() is True)
        self.selected_guard()
        before = self.reader.read()
        expected = copy.deepcopy(before)
        if expected['runtimeTemplateSha256'] == R.TEMPLATE:
            expected['runtimeTemplateSha256'] = self.record['afterTemplateSha256']; expected['revision'] += 1
        self.new_state.validate(expected,R.ID,R.AUTHORITY)
        require(self.transition.transition_candidate(self.selected_guard) is True)
        require(self.reader.read() == expected)
        self.selected_guard()
        return dict(status='purchase-selected-stopped',admissionOpened=False,releaseReady=False)

    def dispatch_path(self, action):
        require(action in ('start','stop'))
        return self.C.PRIVATE/('purchase-service-'+action+'-dispatch.json')

    def receipt(self, action):
        path=self.dispatch_path(action)
        if not self.exists(path): return False
        expected=dict(format='ido-purchase-service-dispatch-v1',action=action,binding=self.record)
        require(self.C.read(path,mode=0o400) == self.C.canonical(expected))
        return True

    def service_guard(self, action):
        self.check(action)
        require(self.C.read(self.intent,mode=0o400) == self.C.canonical(self.record))
        require(self.binding.verify_effective_units('after') is True)
        self.new_state.validate(self.reader.read(),R.ID,R.AUTHORITY)
        return True

    def claim(self, action):
        self.service_guard(action)
        if action=='start':
            self.stopped(); require(self.released() is True)
        raw=self.C.canonical(dict(format='ido-purchase-service-dispatch-v1',action=action,binding=self.record))
        path=self.dispatch_path(action)
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o400)
        with os.fdopen(fd,'wb') as stream:
            stream.write(raw); os.fchmod(stream.fileno(),0o400); stream.flush(); os.fsync(stream.fileno())
        self.C.fsync_directory(self.C.PRIVATE)
        self.service_guard(action); require(self.receipt(action))

    def ready_closed(self):
        self.service_guard('start')
        current=self.reader.read()
        require(current['status']=='ready' and current['pending'] is None
                and set(current['resources']['container']) == set(self.template['compose']['services']))
        for role,identifier in current['resources']['container'].items():
            value=self.C.inspect('container',identifier)
            require(value['Id']==identifier and value['State']['Running'] is True and value['State']['OOMKilled'] is False
                    and value['Image']==self.template['compose']['services'][role]['image']
                    and value['Config']['Labels'].get('io.ido.mobile-candidate-deployment')==R.ID
                    and value['Config']['Labels'].get('io.ido.mobile-candidate-role')==role)
        require(self.ready() is True)
        require(self.C.canonical(self.purchase_readback()) == self.C.canonical(
            dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)))
        require(self.reader.read()==current)
        self.service_guard('start')
        return dict(status='purchase-ready-closed',admissionOpened=False,releaseReady=False,businessFlowsTested=False)

    def start(self):
        self.service_guard('start'); require(not self.receipt('stop'))
        if self.receipt('start'):
            return self.ready_closed()  # Observe only; never redispatch uncertain start.
        self.claim('start')
        operation='verify-before-start'
        try:
            self.service_guard('start'); self.stopped(); require(self.released() is True)
            operation='dispatch-service-start'
            self.systemctl('start',self.U.MAIN)
            operation='verify-ready-closed'
            return self.ready_closed()
        except Exception as error:
            print(json.dumps(failure_report(error,operation),sort_keys=True),flush=True)
            try: self.recover()
            except Exception as recovery:
                print(json.dumps(failure_report(recovery,'stop-after-failed-start'),sort_keys=True),flush=True)
                raise RuntimeError('PURCHASE_START_FAILED_RECOVERY_REQUIRED') from recovery
            raise RuntimeError('PURCHASE_START_FAILED_CANDIDATE_STOPPED') from error

    def recover(self):
        self.service_guard('stop'); require(self.receipt('start'))
        if not self.receipt('stop'):
            self.claim('stop')
            self.systemctl('stop',*self.U.UNITS)
        self.service_guard('stop'); self.stopped()
        return dict(status='purchase-candidate-stopped',admissionOpened=False,oldRuntimeRestarted=False,releaseReady=False)
