"""Explicit local host mapping; production guardian/tasks/finish stay selected.

The old host prelude is still the established synthetic fixture. This is NOT
host_execution_entry/main or production_host_prepare acceptance.
"""
import json,os,signal,time,types,uuid
from pathlib import Path
import formal_owner_fixture as F
import production_runtime_guardian as P
import production_background_tasks as T
import owner_release_fixture as E
import execution_bundle as B
from formal_timing_fixture import Timings

def continue_release(c,root,base,fixture,newer,names,journal,transition,server,source_ok,resources,answer):
    release=fixture['release'];operation=journal.plan['operationId']
    assert release['guardianUnit']=='ido-launch0149-guardian-'+uuid.UUID(operation).hex+'.service'
    P.A.MAIN=names['main'];P.A.SERVICE_USER=release['user']
    P.F.endpoint=lambda op: Path(release['endpoint']) if op==operation else (_ for _ in ()).throw(ValueError('FIXTURE_OPERATION'))
    c.entry_install=F.SourceScope(source_ok)
    c.prefix=types.SimpleNamespace(gate=types.SimpleNamespace(check=source_ok))
    c.older=types.SimpleNamespace(modules={'linux-admission':types.SimpleNamespace(verify=lambda:(base/'admission-open').exists())})
    T.PACKAGE_PARENT=base
    T.SOURCES=dict(T.SOURCES,**{'recipient-public.json':'fixture-public.json'})
    # Local certbot dependency is a declared, nonexecuted fixture. Real timer
    # installation/readback runs; external certificate renewal does not.
    hook=base/'fixture-renew-hook';F.write(hook,b'#!/bin/sh\nexit 91\n',0o700)
    T.HOOK=str(hook);T.HOOK_SHA=B.sha(hook.read_bytes())
    package=E.Package(base/'release-config.json',fixture['releaseConfigSha256'])
    original_poll=c.exchange.poll
    def poll():
        value=original_poll()
        ex=c.exchange_path;r=c.package.root
        if (r/'recovery-ready.json').exists() and not (ex/'request.json').exists():
            packet=(r/'recovery.zip').read_bytes();F.write(ex/'recovery.zip',packet)
            F.write(ex/'request.json',B.canonical(dict(operation=operation,capsule=c.package.digest,packetSha256=B.sha(packet))))
        if (ex/'signed.json').exists() and not (r/'signed-recovery.json').exists():
            raw=(ex/'signed.json').read_bytes();F.write(r/'signed-recovery.json',raw)
            F.write(r/'recovery-imported.json',B.canonical(dict(sha256=B.sha(raw),signatureVerified=False)))
        return value
    c.exchange.poll=poll
    # Aggregate only at this test boundary. No cached checks, added retries,
    # timeout changes, arguments, result bodies or credential diagnostics.
    timings=Timings()
    c.verify=timings.wrap('context.verify',c.verify)
    c.install.verify=timings.wrap('context.install.verify',c.install.verify)
    c.newer.recheck=timings.wrap('runtime.recheck',c.newer.recheck)
    transition.verify=timings.wrap('transition.verify',transition.verify)
    c.journal.snapshot=timings.wrap('journal.snapshot',c.journal.snapshot)
    c.exchange.poll=timings.wrap('recovery.poll',c.exchange.poll)
    server.serve_one=timings.wrap('maintenance.serve_one',server.serve_one)
    old_configuration=T.H.configuration
    T.H.configuration=timings.wrap('systemd.configuration',old_configuration)
    guardian=None
    channel_spans=timings.channel_spans(server,P.K)
    channel_spans.__enter__()
    try:
        guardian=P.from_context(c,package,fixture['activationActor'],exchange=c.exchange)
        for name in ('guard','authenticate','owner_guard'):
            setattr(guardian,name,timings.wrap('guardian.'+name,getattr(guardian,name)))
        guardian.tasks.authenticate=timings.wrap('tasks.authenticate',guardian.tasks.authenticate)
        original_maintenance_poll=guardian.poll_maintenance
        next_snapshot=0.0;sequence=0
        def timed_poll():
            nonlocal next_snapshot,sequence
            try:return original_maintenance_poll()
            finally:
                now=time.monotonic()
                if now>=next_snapshot:
                    next_snapshot=now+60;sequence+=1
                    F.write(c.exchange_path/('formal-timings-%04d.json'%sequence),B.canonical(dict(scope='local-test-only',monotonic=now,timings=timings.snapshot(),argumentsRecorded=False)))
        guardian.poll_maintenance=timed_poll
        config=guardian.configure()
        E.write(base/'release-guardian.json',config);E.write(base/'release-db-ready.json',answer)
        accept=guardian.verify_acceptance
        def accepted(control,value):
            result=accept(control,value)
            report,_=guardian._release_record()
            E.write(base/'release-accepted.json',dict(report=report,rootMaintenance=server.completed,parent=journal.snapshot()))
            F.write(c.exchange_path/'linux-accepted.json',B.canonical(dict(
                formalMaintenanceBodyThroughCompleted=True,formalReleaseActivation=True,
                formalGuardianAccepted=True,realWindowsRecovery=c.exchange.accepted,
                actualWorkersRestored=guardian.worker_proof['actualUnitsVerified'],
                policyAndRoutes=report['activation'],runtime=report['runtime'],
                wholePackageRehearsal=False,deploymentReady=False)))
            return result
        guardian.verify_acceptance=accepted
        signal.setitimer(signal.ITIMER_REAL,0)
        return guardian.run()
    finally:
        channel_spans.__exit__(None,None,None)
        T.H.configuration=old_configuration
        F.write(c.exchange_path/'formal-timings.json',B.canonical(dict(scope='local-test-only',timings=timings.snapshot(),argumentsRecorded=False)))
        # The outer root ExecStopPost stops this guardian's timers through the
        # actual BindsTo/PartOf relation; retain exact created-file inventory.
        if guardian is not None:
            tasks=guardian.tasks
            E.write(base/'formal-task-inventory.json',dict(files={n:B.sha(tasks.bundle['files'][n]) for n in tasks.created},
                guardian=guardian.unit,restored=guardian.worker_proof is not None))
            if tasks.log:tasks.log.close()
            if tasks.install:tasks.install.close()

def cleanup_tasks(fixture):
    base=fixture['base'];path=base/'formal-task-inventory.json'
    if not path.exists():return
    value=json.loads(path.read_bytes());names=list(value['files'])
    if names:E.command(['/usr/bin/systemctl','stop','--',*names])
    for n,digest in value['files'].items():
        assert n.startswith('ido-launch0149-') and n.endswith(('.service','.timer'))
        # Use the same directory as the actual task installer.
        target=T.H.SYSTEMD/n
        assert T.U.drained(T.U.observe(n)) and B.sha(T.H.read(target))==digest
        target.unlink()
    E.command(['/usr/bin/systemctl','daemon-reload'])
    for n in names:assert T.U.observe(n)['loadState']=='not-found'
    fixture['formalTaskCleanup']=dict(removed=len(names),unitsAbsent=True)
