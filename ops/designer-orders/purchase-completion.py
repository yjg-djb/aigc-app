"""Compose the original purchase session with closed-gate successor startup.

The sealed host still owns Progress, source verification and phase-aware live
authorization/configuration/other-writer providers. This is not a standalone CLI
and never opens admission, manufactures a build receipt or rolls back a database.
"""
import copy
import importlib.util
from pathlib import Path


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value


S=load('purchase-switch')
P=load('purchase-session')
PH=load('purchase-phase-boundary')


def require(ok):
    if ok is not True:raise ValueError('PURCHASE_COMPLETION_REFUSED')


def forbidden(*args):
    raise ValueError('PURCHASE_COMPLETION_CANNOT_CREATE_BACKUP_OR_DATABASE')


class PurchaseCompletion:
    def __init__(self,session,backup_module,host_key,credentials,*,receipt_raw,receipt_sha256,
                 web_read,manifest_sha256,authorize,environment,other_writers,action='start',host_inputs=None):
        require(action in ('start','stop') and all(callable(fn) for fn in (credentials,web_read,authorize)))
        require((host_inputs is None and callable(environment) and callable(other_writers))
                or (host_inputs is not None and environment is None and other_writers is None))
        require(session.flow is not None)
        self.session,self.C,self.flow=session,session.C,session.flow
        self.frozen=self.flow.frozen();require(self.frozen is not None)
        self.plan=copy.deepcopy(self.frozen['plan']);self.journal=self.flow.journal(self.frozen)
        self.action,self.authorize,self.environment,self.other_writers=action,authorize,environment,other_writers
        self.stop=session.read(session.stop.intent)
        self.switch=S.PurchaseSwitch(session.runtime,self.journal,self.plan,
            receipt_raw=receipt_raw,receipt_sha256=receipt_sha256,web_read=web_read,
            manifest_sha256=manifest_sha256,guard=self.guard,released=self.released,credentials=credentials,
            completion_window=getattr(session,'completion_window',None))
        if host_inputs is not None:
            self.phase_boundary=PH.PhaseBoundary(session,host_inputs,self.switch)
            self.environment,self.other_writers=self.phase_boundary.environment,self.phase_boundary.writers
        self.base()
        runtime,files=session.runtime.public_files()
        launcher='release/'+S.R.ID+'/service-start.sh'
        self.resources=P.PurchaseDatabaseTakeover(self.C,session,self.stopped_boundary,self.read_boundary,
            runtime['template'],str(S.R.ROOT/launcher),S.R.sha(files[launcher]),
            P.F.B.digest({'format':'ido-designer-backup-scope-v1',**self.flow.scope}),forbidden,forbidden)
        self.handoff=self.resources.reopen()  # Original claims only; no live start.
        binding=self.handoff.sources['app-db'].binding
        env=dict(item.split('=',1) for item in binding['environment'])
        source=dict(containerId=binding['containerId'],image=binding['image'],
                    user=env['POSTGRES_USER'],database=env['POSTGRES_DB'])
        self.worker=P.F.W.PurchaseWorker(self.C,self.journal,self.plan,source,session.directory,
                                        session.verify_sources,self.read_boundary)
        self.worker.binding=session.read(self.worker.path('binding'))
        engine=P.F.E.BackupEngine(self.C,backup_module,self.flow.scope,self.resources.scope_sha,
                                 self.backup_boundary,forbidden,host_key)
        self.backup=P.F.H.backup_evidence(self.C,self.flow.scope,self.backup_boundary,forbidden,engine.verify_restore)
        self.guard(action,self.plan,self.switch.record)

    def read_boundary(self):
        """Live immutable checks inside a read pass; never an action authorization."""
        s=self.session
        require(self.action in ('select','start','stop') and self.journal.assert_lease() is True)
        require(s.read(s.path)==s.record and self.flow.frozen()==self.frozen)
        require(self.journal.read()==dict(planSha256=self.journal.plan_sha,stage='purchase-complete'))
        require(s.read(s.stop.intent)==self.stop and self.stop==self.switch.stop
                and self.stop['scope']==s.scope and self.stop['configurationSha256']==s.configuration_sha
                and self.stop['windowSeconds']==s.window
                and self.flow.scope=={**s.scope,'stopIntentSha256':P.F.B.digest(self.stop)})
        require(s.read(s.stop.dispatch)==dict(format='ido-purchase-stop-dispatch-v1',
                                            stopIntentSha256=P.F.B.digest(self.stop)))
        require(self.switch.check_window(self.action) is True)
        require(self.switch.closed() is True and s.verify_sources() is True)
        return True

    def base(self):
        self.read_boundary()
        # These providers must inspect the phase's actual host facts, not call
        # old-only session.preflight or reuse booleans from a JSON receipt.
        args=(self.action,copy.deepcopy(self.plan),copy.deepcopy(self.switch.record))
        require(self.authorize(*args) is True and self.environment(*args) is True
                and self.other_writers(*args) is True)
        require(self.switch.check_window(self.action) is True)
        require(self.read_boundary() is True)
        return True

    def backup_boundary(self,scope):
        require(scope==self.flow.scope)
        return self.read_boundary()

    def stopped_boundary(self):
        self.read_boundary()
        require(self.switch.stopped() is True)
        self.read_boundary()
        return True

    def guard(self,action,plan,record):
        require(action in ('select','start','stop') and plan==self.plan and record==self.switch.record)
        self.action=action
        self.base()
        current=self.resources.reopen()
        bindings={role:source.binding for role,source in current.sources.items()}
        require(bindings=={role:source.binding for role,source in self.handoff.sources.items()})
        expected=dict(format='ido-purchase-database-retirement-v1',planSha256=self.journal.plan_sha,
            bindingsSha256=P.F.B.digest(bindings),workerBindingSha256=P.F.B.digest(self.worker.binding))
        require(self.session.read(self.C.PRIVATE/'purchase-database-retirement.json')==expected
                and self.switch.retirement==expected)
        require(P.R.stopped_installer(self.worker) is True)
        if getattr(self.session,'completion_window',None) is not None:
            state=P.R.W.container_state(self.C,self.worker.binding)
            require(state['ExitCode']==0 and state['OOMKilled'] is False and state['Error']=='')
        # Retirement records prove prior intent, not that removal finished.
        for binding in bindings.values():
            require(not self.C.docker(['container','ls','-aq','--no-trunc','--filter',
                                      'id='+binding['containerId']]).strip())
        require(self.backup.verify(self.plan['backupSha256'])==dict(backupSha256=self.plan['backupSha256'],
                backupAfterStop=True,backupRestoreVerified=True))
        self.base()
        return True

    def released(self):
        # Called only before selection/start. Once ready, runtime owns the volumes.
        self.guard('select',self.plan,self.switch.record)
        require(P.R.stopped_worker(self.worker) is True)
        require(self.handoff.verify_released() is True)
        self.guard('select',self.plan,self.switch.record)
        return True

    def finish(self,*,stop=False):
        require(type(stop) is bool)
        if stop:return self.switch.recover()
        require(not self.switch.receipt('stop'))
        if not self.switch.receipt('start'):self.switch.select()
        return self.switch.start()  # Existing dispatch is observation only.


def complete(session,backup_module,host_key,attachment,credentials,*,recover_install=False,stop=False,on_ready=None,**options):
    """Single ordered callable; no implicit recovery of uncertain installation."""
    require(type(recover_install) is bool and type(stop) is bool and not (stop and recover_install))
    require(on_ready is None or (callable(on_ready) and not stop))
    required={'receipt_raw','receipt_sha256','web_read','manifest_sha256','authorize','environment','other_writers'}
    require(set(options) in (required,required|{'host_inputs'}))
    require(all(callable(fn) for fn in (attachment,credentials,options['web_read'],options['authorize'])))
    require((options.get('host_inputs') is None and callable(options['environment']) and callable(options['other_writers']))
            or (options.get('host_inputs') is not None and options['environment'] is None and options['other_writers'] is None))
    # Verify prepared target bytes before the existing session can close ingress.
    require(S.D.receipt_image(options['receipt_raw'],options['receipt_sha256'])==session.scope['image'])
    files=S.D.derive(lambda name:session.C.read(S.R.ROOT/name),options['web_read'],
                     options['receipt_raw'],options['receipt_sha256'])
    require(S.D.sha(files['ai-deployment-manifest.json'])==options['manifest_sha256'])
    for name,raw in files.items():require(session.C.read(Path(S.D.AFTER)/name)==raw)
    switching=session.exists(session.C.PRIVATE/'purchase-switch.json')
    if stop:
        require(switching and session.exists(session.C.PRIVATE/'purchase-service-start-dispatch.json'))
    elif not switching:
        if not session.exists(session.C.PRIVATE/'purchase-database-retirement.json'):
            session.run(backup_module,host_key,attachment,credentials,recover=recover_install)
        else:
            require(not recover_install)  # Retirement can only follow complete installation.
        session.retire(backup_module,host_key,credentials)
    else:
        require(not recover_install)
    session.report('verify-service-switch')
    completion=PurchaseCompletion(session,backup_module,host_key,credentials,**options,action='stop' if stop else 'start')
    session.report('stop-purchase-service' if stop else 'start-and-check-purchase-service')
    result=completion.finish(stop=stop)
    if on_ready is not None:
        require(result['status']=='purchase-ready-closed')
        return on_ready(completion)
    return result
