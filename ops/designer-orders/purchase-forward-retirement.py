"""Release only the installed attempt's existing maintenance DB owners.

Full stopped-writer/environment/backup checks fence each retirement operation.
Inner read-only record/containment/archive checks use live lease/deadline/gates,
so a backup read does not recursively trigger another full inventory scan.
"""
import importlib.util
from pathlib import Path


spec=importlib.util.spec_from_file_location('forward_session',Path(__file__).with_name('purchase-session.py'))
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)


def require(ok):
    if ok is not True:raise ValueError('PURCHASE_FORWARD_RETIREMENT_REFUSED')


def forbidden(*args):raise ValueError('PURCHASE_FORWARD_CANNOT_INSTALL_OR_RESTORE')


def retire(session, backup_module, host_key, credentials):
    s=session;require(s.completion_window is not None)
    s.report('verify-installed-purchase-before-database-release')
    s.preflight();s.flow.boundary()
    frozen=s.flow.frozen();plan=frozen['plan'];journal=s.flow.journal(frozen)
    require(journal.read()==dict(planSha256=journal.plan_sha,stage='purchase-complete'))
    original=s.read(s.stop.intent)
    def read_guard():
        require(s.assert_lease() is True and s.verify_sources() is True and s.flow.frozen()==frozen)
        require(s.completion_window.check(original,'release') is True)
        require(s.runtime.gate.verify() is False and s.writer_boundary.gate.verify() is False)
        return True
    runtime,files=s.runtime.public_files();launcher='release/'+P.S.R.ID+'/service-start.sh'
    resources=P.PurchaseDatabaseTakeover(s.C,s,read_guard,read_guard,runtime['template'],
        str(P.S.R.ROOT/launcher),P.S.R.sha(files[launcher]),
        P.F.B.digest({'format':'ido-designer-backup-scope-v1',**s.flow.scope}),forbidden,forbidden)
    try:
        handoff=resources.reopen()
        def boundary(scope):
            require(scope==s.flow.scope)
            return read_guard()
        engine=P.F.E.BackupEngine(s.C,backup_module,s.flow.scope,resources.scope_sha,boundary,forbidden,host_key)
        backup=P.F.H.backup_evidence(s.C,s.flow.scope,boundary,forbidden,engine.verify_restore)
        def guard():
            s.flow.boundary()
            state=P.R.W.container_state(s.C,s.read(s.C.PRIVATE/'purchase-worker-binding.json'))
            require(state['Status']=='exited' and state['Running'] is False
                    and state['ExitCode']==0 and state['OOMKilled'] is False and state['Error']=='')
            require(backup.verify(plan['backupSha256'])==dict(backupSha256=plan['backupSha256'],
                backupAfterStop=True,backupRestoreVerified=True))
            s.flow.boundary();read_guard()
            return True
        guard()
        b=handoff.sources['app-db'].binding;env=dict(x.split('=',1) for x in b['environment'])
        worker=P.F.W.PurchaseWorker(s.C,journal,plan,dict(containerId=b['containerId'],image=b['image'],
            user=env['POSTGRES_USER'],database=env['POSTGRES_DB']),s.directory,s.verify_sources,read_guard)
        worker.binding=s.read(worker.path('binding'))
        require(P.R.stopped_worker(worker) is True)
        retirement=P.R.PurchaseRetirement(handoff,journal,plan,guard=guard,target=forbidden,
            workers_stopped=lambda:P.R.stopped_worker(worker),worker_binding=worker.binding)
        # Completion-only entry NEVER manufactures a new retirement receipt.
        retirement.receipt()
        app=handoff.sources['app-db']
        if retirement.present(app) and s.C.inspect('container',app.binding['containerId'])['State']['Running']:
            s.report('read-installed-purchase-schema-before-release')
            s.flow.boundary()
            target=P.F.R.PurchaseReadback(worker,resources.source,credentials)
            require(target()==dict(state='target',databaseIdentity=plan['databaseIdentity'],admissionOpened=False))
            guard();require(P.R.stopped_worker(worker) is True)
        s.report('release-verified-maintenance-databases')
        return retirement.retire()
    finally:resources.close()
