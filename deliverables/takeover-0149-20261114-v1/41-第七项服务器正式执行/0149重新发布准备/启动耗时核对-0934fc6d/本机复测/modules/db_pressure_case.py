"""Time the real two-database owner. Only the test grant latency is injected."""
import json
import sys
import time
import uuid


def run(O, inputs, journal, config):
    roles = tuple(O.ROLES)
    assert roles == ('app-db', 'identity-db') and config['fixtureOnly']
    results = []
    second_slow = []
    for case in config['pressureCases']:
        started = time.monotonic()
        grants = []
        events = []
        error_code = None
        ready_at = None
        stopped_at = None
        last_phase = None
        def ms():
            return round((time.monotonic()-started)*1000)
        def grant(action):
            nonlocal stopped_at
            if action == 'stop':
                if stopped_at is None:
                    stopped_at = ms()
                return True
            assert action == 'run'
            frame = sys._getframe(1)
            role = None
            while frame is not None:
                if frame.f_code.co_name == 'start' and frame.f_locals.get('self') is owner:
                    role = frame.f_locals.get('role')
                    break
                frame = frame.f_back
            bindings = owner.phase.value['containers']
            target = role == 'identity-db' and 'app-db' in bindings and 'identity-db' not in bindings
            delay = 0
            if case == 'one-site-sample' and target and not second_slow:
                delay = 8.779
                second_slow.append(True)
            elif case == 'sustained-site-sample':
                delay = 8.779
            elif case == 'four-seconds-per-grant':
                delay = 4.0
            before = ms()
            if delay:
                time.sleep(delay)
            grants.append(dict(atMs=before, durationMs=ms()-before, role=role, boundRoles=sorted(bindings)))
            return True
        owner = O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,
                              operation_guard=grant,startup_timeout=180)
        original_command = owner.D.bounded_command
        def command(args, timeout=30):
            result = original_command(args,timeout=timeout)
            if args[:2] in (['network','create'],['container','create']):
                events.append(dict(command=' '.join(args[:2]),doneMs=ms()))
            return result
        owner.D.bounded_command = command
        ids = {}
        baseline = {role:journal.snapshot['resources']['volume'][role] for role in roles}
        initial_volumes = {role:original_command(['volume','inspect',name]) for role,name in baseline.items()}
        print('pressure-case-start '+case, file=sys.stderr,flush=True)
        try:
            try:
                started = time.monotonic()
                response = owner.start()
                ready_at = ms()
                assert response['status']=='staged-db-ready' and not response['admissionOpen']
                ids = response['databaseIds']
                assert set(ids)==set(roles)
                for role,identifier in ids.items():
                    info=json.loads(original_command(['container','inspect',identifier]))[0]
                    assert info['State']['Running'] and info['State']['Health']['Status']=='healthy'
                    assert [m['Name'] for m in info['Mounts'] if m['Type']=='volume']==[baseline[role]]
            except ValueError as error:
                if str(error)!='STAGED_STARTUP_DEADLINE_EXCEEDED':
                    raise
                error_code=str(error)
            if error_code:
                assert owner.phase.value['phase']=='stopped'
            else:
                assert ready_at<=180000
                owner.stop()
            last_phase = owner.phase.value['phase']
        finally:
            owner.D.bounded_command=original_command
            owner.close()
        assert journal.snapshot['status']=='stopped' and journal.snapshot['pending'] is None
        assert journal.snapshot['resources']==dict(network={},container={},volume=baseline)
        for role,name in baseline.items():
            assert initial_volumes[role]==original_command(['volume','inspect',name])
            assert not original_command(['container','ls','-aq','--filter','volume='+name]).strip()
        assert not owner.gate.verify() and not owner.attachments
        row=dict(case=case,clock='wall-monotonic',readyMs=ready_at,firstStopGrantMs=stopped_at,closedMs=ms(),
                 grantCount=len(grants),grants=grants,operations=events,refusal=error_code,
                 healthyDatabases=len(ids),finalPhase=last_phase,fixtureVolumesUnchangedAndDetached=True,
                 originalStartupSeconds=180)
        results.append(row)
        print('pressure-case-end '+case+' '+str(ready_at or error_code)+' '+str(len(grants)),file=sys.stderr,flush=True)
    if 'one-site-sample' in config['pressureCases']:assert second_slow==[True]
    print(json.dumps(dict(status='measured',cases=results,realPostgres=True,realDocker=True,
                         realDbOwnerAndJournal=True,rootAuthorizationLatencyInjected=True,
                         productionRootChannelMeasured=False,deploymentReady=False)))
