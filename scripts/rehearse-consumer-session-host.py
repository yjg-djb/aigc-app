"""Local synthetic host for the real controller; never accepts remote targets."""
import collections
import hashlib
import json
import os
import queue
import subprocess
import threading
import time


def run(context):
    docker, create = context['docker'], context['create']
    pg, kc, run_id = context['pg'], context['kc'], context['run']
    folder = context['folder']
    # ROOT is a module global in the caller; derive from this source, not input.
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    snapshot, login = context['snapshot'], context['login_probe']
    binding = {'runtimeSha256': hashlib.sha256(b'local-fixed-keycloak-rehearsal').hexdigest(),
               'manifestSha256': hashlib.sha256(run_id.encode()).hexdigest(), 'identityVolume': 'fixture-' + run_id}
    deadline = time.monotonic() + 600
    state = {'open': True, 'current': kc, 'before': None, 'admin_owned': False, 'complete': False}
    journal = folder / 'controller-journal.jsonl'
    stages = []
    lost_response = context.get('lost_put_response', False)
    wire = {'puts': 0, 'lost': 0}

    def persist(value):
        with journal.open('a', encoding='utf-8') as stream:
            stream.write(json.dumps(value) + '\n')
            stream.flush()
            os.fsync(stream.fileno())

    def inspect(cid):
        info = json.loads(docker(['inspect', cid]).stdout)[0]
        if info['Id'] != cid or info['Config']['Labels'].get('ido.session-keycloak-rehearsal') != run_id or info['HostConfig'].get('Binds'):
            raise ValueError('HOST_OWNERSHIP')
        return info['State']['Running']

    def query(sql):
        return docker(['exec', pg, 'psql', '-XAtq', '--no-password', '-U', 'keycloak', '-d', 'keycloak',
                       '-v', 'ON_ERROR_STOP=1', '-c', sql]).stdout.strip()

    def handle(method, args):
        if time.monotonic() >= deadline:
            raise ValueError('HOST_DEADLINE')
        if method == 'binding':
            return binding
        if method == 'recordPutAttempt':
            wire['puts'] += 1
            if wire['puts'] != 1:
                raise ValueError('HOST_REPEATED_PUT')
            return True
        if method == 'recordLostPutResponse':
            if not lost_response or wire['puts'] != 1 or wire['lost']:
                raise ValueError('HOST_UNEXPECTED_RESPONSE_LOSS')
            wire['lost'] = 1
            persist({'fault': 'response-discarded-after-real-204'})
            print(json.dumps({'stage': 'controller-real-put-response-discarded'}), flush=True)
            return True
        if method == 'assertMaintenanceAuthorization':
            return args == [binding]  # Only authorization for this disposable fixture.
        if method == 'assertLeaseAndBinding':
            return args == [binding]  # Sole Python owner, not a production deployment lock.
        if method == 'inspectEntry':
            return {'admissionOpen': state['open']}
        if method == 'verifyReady':
            return state['open'] == args[0] and inspect(state['current']) and inspect(pg)
        if method == 'verifyIdle':
            return True  # No business API or traffic exists in this synthetic network.
        if method == 'verifyRestartPrerequisites':
            return args == [binding] and inspect(pg)
        if method == 'journalIntent':
            if args[1] != binding:
                raise ValueError('HOST_BINDING')
            inspect(pg)
            stages.append(args[0])
            persist({'stage': args[0], 'binding': binding})
            print(json.dumps({'stage': 'controller-' + args[0]}), flush=True)
            return True
        if method in ('closeAdmission', 'closeOwnedAdmissionOnFailure', 'openAdmission'):
            state['open'] = method == 'openAdmission'  # Logical fixture gate, not a public proxy.
            return True
        if method == 'stopCurrentRuntime':
            inspect(kc)
            docker(['stop', '--time=30', kc])
            return True
        if method in ('verifyAllStopped', 'verifyNoOfflineWriters'):
            return not inspect(kc)
        if method == 'startIdentityDatabase':
            return inspect(pg)
        if method == 'backupAndVerifyRestore':
            if inspect(kc):
                raise ValueError('HOST_WRITER_RUNNING')
            state['before'], state['restore'] = context['backup_database']()
            return True
        if method == 'startTemporaryAdmin':
            if args != ['session-maintenance-' + run_id] or state['before'] is None or inspect(kc):
                raise ValueError('HOST_ADMIN_PRECONDITION')
            persist({'ownedAdministrator': args[0], 'container': kc})
            state['admin_owned'] = True
            docker(['start', kc])  # Existing fixture bootstraps this exact synthetic administrator.
            login('controller-admin-ready', kc)
            return True
        if method == 'assertOwnedAdministrator':
            return state['admin_owned'] and args == ['session-maintenance-' + run_id]
        if method == 'verifyAdministratorAbsent':
            if args[0] != 'session-maintenance-' + run_id:
                return False
            return query("SELECT count(*) FROM client WHERE client_id='session-maintenance-" + run_id + "';") == b'0'
        if method == 'verifyOriginalIdentityPreserved':
            current = snapshot(pg)
            return all(not (collections.Counter(state['before']['tables'][table]) - collections.Counter(current['tables'][table]))
                       for table in ('user_entity', 'credential', 'user_role_mapping', 'keycloak_role'))
        if method == 'stopOfflineResources':
            docker(['stop', '--time=30', kc])
            return True
        if method == 'restoreCurrentRuntimeClosed':
            if inspect(kc) or state['open']:
                raise ValueError('HOST_RESTART_PRECONDITION')
            runtime = create('controller-runtime', context['kc_image'], ['--network', context['prefix'],
                '-e', 'KC_DB=postgres', '-e', 'KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak',
                '-e', 'KC_DB_USERNAME=keycloak', '-e', 'KC_DB_PASSWORD=local-synthetic-only'],
                ['start-dev', '--http-host=127.0.0.1'])
            docker(['start', runtime])
            state['current'] = runtime
            if login('controller-runtime-login', runtime) != context['original_login']:
                raise ValueError('HOST_LOGIN_IDENTITY_CHANGED')
            return True
        if method in ('complete', 'expectedFailure'):
            report = args[0]
            expected_method = 'expectedFailure' if lost_response else 'complete'
            expected_status = 'failed' if lost_response else 'policy-applied-runtime-restored'
            if method != expected_method or report.get('status') != expected_status or report.get('policyState') != 'applied' or not all(report.get(k) is True for k in ('adminRevoked', 'runtimeRestored', 'admissionRestored')) or report.get('handoffRequired'):
                raise ValueError('HOST_REPORT_FAILED')
            if lost_response and (wire['lost'] != 1 or report.get('stage') != 'apply-policy'):
                raise ValueError('HOST_FAILURE_NOT_PROVEN')
            restart_stage = 'recover-current-runtime' if lost_response else 'restore-current-runtime'
            for first, second in [('backup-and-restore-rehearsal', 'start-admin'), ('seal-baseline', 'apply-policy'),
                                  ('revoke-admin', 'remove-offline'), ('remove-offline', restart_stage)]:
                if stages.index(first) >= stages.index(second):
                    raise ValueError('HOST_SEQUENCE')
            if stages.count('apply-policy') != 1 or wire['puts'] != 1:
                raise ValueError('HOST_DUPLICATE_WRITE')
            state['complete'] = True
            print(json.dumps({**report, 'putAttempts': wire['puts'], 'lostResponses': wire['lost'],
                              'expectedFailureVerified': lost_response}), flush=True)
            return True
        raise ValueError('HOST_UNKNOWN_METHOD')

    public = folder / 'controller-work'
    (public / 'ops/mobile-candidate').mkdir(parents=True)
    (public / 'scripts').mkdir()
    names = ['controller', 'admin', 'policy-client', 'transport', 'baseline', 'maintenance-flow', 'policy-guard']
    for name in ['consumer-session-' + n + '.mjs' for n in names] + ['consumer-session-policy-20260919.json']:
        (public / 'ops/mobile-candidate' / name).write_bytes((root / 'ops/mobile-candidate' / name).read_bytes())
    (public / 'scripts/probe-consumer-session-controller.mjs').write_bytes((root / 'scripts/probe-consumer-session-controller.mjs').read_bytes())
    node = create('controller', context['node_image'], ['-i', '--network', context['prefix'],
        '-e', 'IDO_LOCAL_SYNTHETIC=yes', '-e', 'IDO_FIXTURE_RUN=' + run_id, '-e', 'IDO_FIXTURE_SECRET=' + context['secret'],
        '-e', 'IDO_FIXTURE_LOST_PUT_RESPONSE=' + ('yes' if lost_response else 'no')],
        ['node', '/work/scripts/probe-consumer-session-controller.mjs'])
    docker(['cp', str(public), node + ':/work'])
    process = subprocess.Popen(['docker', 'start', '-ai', node], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    messages = queue.Queue()
    def read_messages():
        for line in process.stdout:
            messages.put(line)
        messages.put(None)
    threading.Thread(target=read_messages, daemon=True).start()
    try:
        while True:
            raw = messages.get(timeout=max(1, deadline - time.monotonic()))
            if raw is None:
                break
            value = json.loads(raw)
            try:
                result = handle(value['method'], value['args'])
                reply = {'id': value['id'], 'ok': True, 'value': result}
            except Exception:
                print(json.dumps({'status': 'local-controller-host-refused', 'method': value['method']}), flush=True)
                reply = {'id': value['id'], 'ok': False}
            process.stdin.write((json.dumps(reply) + '\n').encode())
            process.stdin.flush()
        if process.wait(timeout=10) or not state['complete']:
            raise ValueError('HOST_CONTROLLER_FAILED')
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=10)
