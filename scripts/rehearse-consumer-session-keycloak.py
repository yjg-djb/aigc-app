"""Disposable real Keycloak/PostgreSQL; synthetic data only, no public ports."""
import importlib.util
import json
from pathlib import Path
import secrets
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
KC = 'sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a'
PG = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
NODE = 'sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97'
LABEL = 'ido.session-keycloak-rehearsal'


def main():
    if sys.argv[1:] not in (['--local-synthetic'], ['--local-synthetic', '--controller'],
                            ['--local-synthetic', '--controller', '--lost-put-response'], ['--local-synthetic', '--live-command']):
        raise ValueError('LOCAL_SYNTHETIC_REQUIRED')
    run = secrets.token_hex(12)
    prefix = 'ido-session-' + run
    folder = ROOT / '.tmp' / prefix
    imports = folder / 'imports'
    imports.mkdir(parents=True)
    target = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'
    for name in (target, 'ido-store', 'ido-platform'):
        (imports / (name + '.json')).write_text(json.dumps({'realm': name, 'enabled': True, 'sslRequired': 'none',
            'ssoSessionIdleTimeout': 300, 'ssoSessionMaxLifespan': 600, 'accessTokenLifespan': 60,
            'revokeRefreshToken': True, 'refreshTokenMaxReuse': 0,
            'clients': [{'clientId': 'ido-mobile', 'enabled': True, 'publicClient': True, 'standardFlowEnabled': True},
                        {'clientId': 'fixture-login', 'enabled': True, 'publicClient': True,
                         'standardFlowEnabled': False, 'directAccessGrantsEnabled': True}],
            'roles': {'realm': [{'name': 'fixture-reader'}]},
            'users': [{'username': 'fixture-user', 'enabled': True, 'firstName': 'Synthetic', 'lastName': 'Fixture',
                       'email': 'fixture@example.invalid', 'emailVerified': True, 'realmRoles': ['fixture-reader'],
                       'credentials': [{'type': 'password', 'value': 'synthetic-rehearsal-only', 'temporary': False}]}]}))
    owned = []
    network = None
    def docker(args, raw=None, timeout=60, check=True):
        r = subprocess.run(['docker', *args], input=raw, capture_output=True, timeout=timeout)
        if check and r.returncode:
            raise ValueError('FIXTURE_DOCKER_' + args[0])
        return r
    def create(role, image, args, command=None):
        cid = docker(['create', '--pull=never', '--name', prefix + '-' + role,
            '--label', LABEL + '=' + run, '--log-driver=none', '--memory=1g', '--pids-limit=256',
            *args, image, *(command if command is not None else {'kc': ['-c', 'export IDO_TEMP_ADMIN_SECRET="$IDO_FIXTURE_SECRET"; /opt/keycloak/bin/kc.sh bootstrap-admin service --client-id "$IDO_FIXTURE_ADMIN" --client-secret:env=IDO_TEMP_ADMIN_SECRET --no-prompt && exec /opt/keycloak/bin/kc.sh start-dev --import-realm --http-host=0.0.0.0'],
            'node': ['node', '/work/scripts/probe-consumer-session-keycloak.mjs']}.get(role, []))]).stdout.decode().strip()
        owned.append(cid)
        return cid
    def login_probe(role, identity):
        probe = create(role, NODE, ['--network', 'container:' + identity, '-e', 'IDO_LOCAL_SYNTHETIC=yes'],
                       ['node', '/login-probe.mjs'])
        docker(['cp', str(ROOT / 'scripts/probe-consumer-session-login.mjs'), probe + ':/login-probe.mjs'])
        result = docker(['start', '-a', probe], timeout=150, check=False)
        value = json.loads(result.stdout)
        if result.returncode or value.get('status') != 'real-keycloak-login-passed' or len(value.get('subjects', {})) != 3:
            print(json.dumps({'stage': role, 'failedStep': value.get('step', 'unknown'),
                              'diagnostic': value.get('diagnostic')}), flush=True)
            raise ValueError('FIXTURE_LOGIN_FAILED')
        print(json.dumps({'stage': role, 'realmsVerified': 3}), flush=True)
        return value
    def policy_probe(mode):
        node = create('policy-' + mode, NODE, ['--network', 'container:' + kc, '-e', 'IDO_LOCAL_SYNTHETIC=yes',
            '-e', 'IDO_FIXTURE_POLICY_MODE=' + mode, '-e', 'IDO_FIXTURE_RUN=' + run, '-e', 'IDO_FIXTURE_SECRET=' + secret],
            ['node', '/work/scripts/probe-consumer-session-keycloak.mjs'])
        # Copy only the public modules used by this probe, not the workspace.
        public = folder / ('work-' + mode)
        (public / 'ops/mobile-candidate').mkdir(parents=True)
        (public / 'scripts').mkdir()
        for name in ['consumer-session-admin.mjs', 'consumer-session-transport.mjs', 'consumer-session-policy-client.mjs',
                     'consumer-session-policy-guard.mjs', 'consumer-session-policy-20260919.json']:
            (public / 'ops/mobile-candidate' / name).write_bytes((ROOT / 'ops/mobile-candidate' / name).read_bytes())
        (public / 'scripts/probe-consumer-session-keycloak.mjs').write_bytes((ROOT / 'scripts/probe-consumer-session-keycloak.mjs').read_bytes())
        docker(['cp', str(public), node + ':/work'])
        result = docker(['start', '-a', node], timeout=180, check=False)
        statuses = []
        for line in result.stdout.decode().splitlines():
            value = json.loads(line)
            if not str(value.get('status', '')).startswith('real-keycloak-'):
                raise ValueError('FIXTURE_OUTPUT_INVALID')
            statuses.append(value)
            print(json.dumps(value), flush=True)
        remaining = docker(['exec', pg, 'psql', '-XAtq', '-U', 'keycloak', '-d', 'keycloak', '-c',
            "SELECT count(*) FROM client WHERE client_id='session-maintenance-" + run + "';"]).stdout.strip()
        print(json.dumps({'databaseAdministratorAbsent': remaining == b'0', 'probeExitCode': result.returncode}), flush=True)
        expected = 3 if mode == 'fail-after-apply' else 0
        if mode == 'fail-after-apply' and not any(v.get('status') == 'real-keycloak-injected-post-apply-failure' for v in statuses):
            raise ValueError('FIXTURE_FAILURE_NOT_INJECTED')
        if result.returncode != expected or remaining != b'0':
            raise ValueError('FIXTURE_PROBE_NOT_PASSED')
    try:
        network = docker(['network', 'create', '--internal', '--label', LABEL + '=' + run, prefix]).stdout.decode().strip()
        pg = create('pg', PG, ['--network', prefix, '--network-alias', 'postgres', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
            '-e', 'POSTGRES_DB=keycloak', '-e', 'POSTGRES_USER=keycloak', '-e', 'POSTGRES_PASSWORD=local-synthetic-only'])
        docker(['start', pg])
        for _ in range(60):
            if docker(['exec', pg, 'pg_isready', '-U', 'keycloak'], check=False).returncode == 0:
                break
            time.sleep(.5)
        else:
            raise ValueError('FIXTURE_POSTGRES_START_TIMEOUT')
        secret = secrets.token_hex(32)
        kc = create('kc', KC, ['--network', prefix, '--entrypoint', '/bin/bash',
            '-e', 'KC_DB=postgres', '-e', 'KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak',
            '-e', 'KC_DB_USERNAME=keycloak', '-e', 'KC_DB_PASSWORD=local-synthetic-only',
            '-e', 'IDO_FIXTURE_SECRET=' + secret, '-e', 'IDO_FIXTURE_ADMIN=session-maintenance-' + run])
        docker(['cp', str(imports), kc + ':/opt/keycloak/data/import'])
        docker(['start', kc])
        print(json.dumps({'stage': 'real-keycloak-starting'}), flush=True)
        for _ in range(120):
            r = docker(['exec', pg, 'psql', '-XAtq', '-U', 'keycloak', '-d', 'keycloak', '-c',
                "SELECT count(*) FROM realm WHERE name IN ('" + target + "','ido-store','ido-platform');"], check=False)
            if r.returncode == 0 and r.stdout.strip() == b'3':
                break
            time.sleep(1)
        else:
            raise ValueError('FIXTURE_KEYCLOAK_START_TIMEOUT')
        original_login = login_probe('login-before', kc)
        policy_probe('baseline-only')
        spec = importlib.util.spec_from_file_location('identity_audit', ROOT / 'ops/mobile-candidate/identity-database-audit.py')
        audit = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(audit)

        def snapshot(cid):
            def query(sql):
                return docker(['exec', '-i', cid, 'psql', '-XAtq', '--no-password', '-U', 'keycloak', '-d', 'keycloak',
                    '-v', 'ON_ERROR_STOP=1'], raw=("BEGIN READ ONLY; SET LOCAL statement_timeout='8s';\n" + sql + '\nROLLBACK;').encode()).stdout.decode()
            return audit.snapshot(query)

        def backup_database():
            before = snapshot(pg)
            for table in ('user_entity', 'credential', 'user_role_mapping'):
                if len(before['tables'].get(table, [])) < 3:
                    raise ValueError('FIXTURE_IDENTITY_ROWS_MISSING')
            cipher = create('cipher', NODE, ['--network=none'], ['node', '-e', 'setInterval(()=>{},1000)'])
            docker(['cp', str(ROOT / 'ops/mobile-candidate/identity-backup-cipher.mjs'), cipher + ':/cipher.mjs'])
            docker(['start', cipher])
            key = secrets.token_hex(32).encode()
            plain = docker(['exec', pg, 'pg_dump', '--no-password', '-U', 'keycloak', '--format=custom', '--dbname=keycloak']).stdout

            def crypt(mode, data, supplied_key=key, check=True):
                return docker(['exec', '-i', cipher, 'node', '/cipher.mjs', mode], raw=supplied_key + b'\n' + data, check=check)

            sealed = crypt('--encrypt', plain).stdout
            del plain
            backup = folder / 'identity-backup.aesgcm'
            with backup.open('xb') as stream:
                stream.write(sealed)
            sealed = backup.read_bytes()
            damaged = sealed[:-1] + bytes([sealed[-1] ^ 1])
            for data, candidate_key in ((damaged, key), (sealed, secrets.token_hex(32).encode())):
                rejected = crypt('--decrypt', data, candidate_key, check=False)
                if rejected.returncode == 0 or rejected.stdout:
                    raise ValueError('FIXTURE_UNAUTHENTICATED_PLAINTEXT')
            restore = create('restore', PG, ['--network=none', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
                '-e', 'POSTGRES_DB=keycloak', '-e', 'POSTGRES_USER=keycloak', '-e', 'POSTGRES_PASSWORD=local-synthetic-only'])
            docker(['start', restore])
            for _ in range(60):
                if docker(['exec', restore, 'pg_isready', '-U', 'keycloak'], check=False).returncode == 0:
                    break
                time.sleep(.5)
            else:
                raise ValueError('FIXTURE_RESTORE_START_TIMEOUT')
            restored_plain = crypt('--decrypt', sealed).stdout
            docker(['exec', '-i', restore, 'pg_restore', '--exit-on-error', '--single-transaction', '--no-password',
                '-U', 'keycloak', '-d', 'keycloak'], raw=restored_plain)
            del restored_plain, key
            restored = snapshot(restore)
            if before != restored or before != snapshot(pg):
                raise ValueError('FIXTURE_DATABASE_RESTORE_MISMATCH')
            print(json.dumps({'status': 'real-keycloak-encrypted-database-restore-matched',
                'tables': len(before['tables']), 'rows': sum(map(len, before['tables'].values())),
                'snapshotDigest': audit.digest(before), 'tamperedBackupRejected': True, 'wrongKeyRejected': True,
                'sourceUnchanged': True}), flush=True)
            return before, restore

        if '--live-command' in sys.argv:
            kc_image, node_image = KC, NODE
            host_spec = importlib.util.spec_from_file_location('live_command_fixture', ROOT / 'scripts/rehearse-consumer-session-live-command.py')
            host_module = importlib.util.module_from_spec(host_spec); host_spec.loader.exec_module(host_module)
            host_module.run(locals()); return
        if '--controller' in sys.argv:
            host_spec = importlib.util.spec_from_file_location('controller_host', ROOT / 'scripts/rehearse-consumer-session-host.py')
            host_module = importlib.util.module_from_spec(host_spec)
            host_spec.loader.exec_module(host_module)
            kc_image, node_image = KC, NODE
            lost_put_response = '--lost-put-response' in sys.argv
            host_module.run(locals())
            return
        docker(['stop', '--time=30', kc])
        before, restore = backup_database()
        # Backup and exact isolated restore must pass before the real PUT.
        print(json.dumps({'stage': 'prechange-backup-verified-before-write'}), flush=True)
        docker(['start', kc])
        login_probe('login-before-change', kc)
        policy_probe('fail-after-apply')
        docker(['stop', '--time=30', kc])
        failed_source = snapshot(pg)
        if failed_source['tables']['realm'] == before['tables']['realm']:
            raise ValueError('FIXTURE_POLICY_NOT_CHANGED')
        for table in ('user_entity', 'credential', 'user_role_mapping', 'keycloak_role'):
            if failed_source['tables'][table] != before['tables'][table]:
                raise ValueError('FIXTURE_IDENTITY_CHANGED_BY_POLICY')
        print(json.dumps({'stage': 'injected-failure-recovering-prechange-backup'}), flush=True)
        # Run a fresh identity process against only the restored database. No
        # realm import or bootstrap can recreate missing users or credentials.
        recovered_kc = create('recovered-kc', KC, ['--network', 'container:' + restore,
            '-e', 'KC_DB=postgres', '-e', 'KC_DB_URL=jdbc:postgresql://127.0.0.1:5432/keycloak',
            '-e', 'KC_DB_USERNAME=keycloak', '-e', 'KC_DB_PASSWORD=local-synthetic-only'],
            ['start-dev', '--http-host=127.0.0.1'])
        docker(['start', recovered_kc])
        if login_probe('login-after-restore', recovered_kc) != original_login:
            raise ValueError('FIXTURE_RESTORED_LOGIN_IDENTITY_CHANGED')
        docker(['stop', '--time=30', recovered_kc])
        after_login = snapshot(restore)
        for table in ('user_entity', 'credential', 'user_role_mapping', 'keycloak_role', 'realm', 'client'):
            if before['tables'][table] != after_login['tables'][table]:
                raise ValueError('FIXTURE_RESTORED_IDENTITY_CHANGED')
        if snapshot(pg) != failed_source:
            raise ValueError('FIXTURE_SOURCE_CHANGED_DURING_RECOVERY')
        print(json.dumps({'status': 'real-keycloak-restored-login-matched', 'realmsVerified': 3,
            'sameSubjects': True, 'credentialsAndRolesUnchanged': True, 'sourceUnchanged': True,
            'prechangeRealmRestored': True, 'injectedFailureRecovered': True}), flush=True)
    finally:
        for cid in reversed(owned):
            info = json.loads(docker(['inspect', cid]).stdout)[0]
            if info['Id'] != cid or info['Config']['Labels'].get(LABEL) != run or info['HostConfig'].get('Binds'):
                raise ValueError('FIXTURE_CLEANUP_OWNERSHIP')
            docker(['rm', '--force', cid])
        if network:
            info = json.loads(docker(['network', 'inspect', network]).stdout)[0]
            if info['Labels'].get(LABEL) != run or info['Containers']:
                raise ValueError('FIXTURE_NETWORK_OWNERSHIP')
            docker(['network', 'rm', network])
        print(json.dumps({'stage': 'owned-fixtures-removed'}), flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        import traceback
        print(json.dumps({'status': 'local-rehearsal-failed', 'type': type(error).__name__,
            'frames':[dict(file=Path(f.filename).name,line=f.lineno,function=f.name) for f in traceback.extract_tb(error.__traceback__)]}), flush=True)
        raise SystemExit(1)
