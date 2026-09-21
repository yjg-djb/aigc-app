"""Disposable real Keycloak/PostgreSQL; synthetic data only, no public ports."""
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
    if sys.argv[1:] != ['--local-synthetic']:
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
            'clients': [{'clientId': 'ido-mobile', 'enabled': True, 'publicClient': True, 'standardFlowEnabled': True}]}))
    owned = []
    network = None
    def docker(args, raw=None, timeout=60, check=True):
        r = subprocess.run(['docker', *args], input=raw, capture_output=True, timeout=timeout)
        if check and r.returncode:
            raise ValueError('FIXTURE_DOCKER_' + args[0])
        return r
    def create(role, image, args):
        cid = docker(['create', '--pull=never', '--name', prefix + '-' + role,
            '--label', LABEL + '=' + run, '--log-driver=none', '--memory=1g', '--pids-limit=256',
            *args, image, *({'kc': ['-c', 'export IDO_TEMP_ADMIN_SECRET="$IDO_FIXTURE_SECRET"; /opt/keycloak/bin/kc.sh bootstrap-admin service --client-id "$IDO_FIXTURE_ADMIN" --client-secret:env=IDO_TEMP_ADMIN_SECRET --no-prompt && exec /opt/keycloak/bin/kc.sh start-dev --import-realm --http-host=127.0.0.1'],
            'node': ['node', '/work/scripts/probe-consumer-session-keycloak.mjs']}.get(role, []))]).stdout.decode().strip()
        owned.append(cid)
        return cid
    try:
        network = docker(['network', 'create', '--internal', '--label', LABEL + '=' + run, prefix]).stdout.decode().strip()
        pg = create('pg', PG, ['--network', prefix, '--network-alias', 'postgres', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
            '-e', 'POSTGRES_DB=keycloak', '-e', 'POSTGRES_USER=keycloak', '-e', 'POSTGRES_PASSWORD=local-synthetic-only'])
        docker(['start', pg])
        for _ in range(60):
            if docker(['exec', pg, 'pg_isready', '-U', 'keycloak'], check=False).returncode == 0:
                break
            time.sleep(.5)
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
        node = create('node', NODE, ['--network', 'container:' + kc, '-e', 'IDO_LOCAL_SYNTHETIC=yes',
            '-e', 'IDO_FIXTURE_RUN=' + run, '-e', 'IDO_FIXTURE_SECRET=' + secret])
        # Copy only the public modules used by this probe, not the workspace.
        public = folder / 'work'
        (public / 'ops/mobile-candidate').mkdir(parents=True)
        (public / 'scripts').mkdir()
        for name in ['consumer-session-admin.mjs', 'consumer-session-transport.mjs', 'consumer-session-policy-client.mjs',
                     'consumer-session-policy-guard.mjs', 'consumer-session-policy-20260919.json']:
            (public / 'ops/mobile-candidate' / name).write_bytes((ROOT / 'ops/mobile-candidate' / name).read_bytes())
        (public / 'scripts/probe-consumer-session-keycloak.mjs').write_bytes((ROOT / 'scripts/probe-consumer-session-keycloak.mjs').read_bytes())
        docker(['cp', str(public), node + ':/work'])
        result = docker(['start', '-a', node], timeout=180, check=False)
        for line in result.stdout.decode().splitlines():
            value = json.loads(line)
            if not str(value.get('status', '')).startswith('real-keycloak-'):
                raise ValueError('FIXTURE_OUTPUT_INVALID')
            print(json.dumps(value), flush=True)
        remaining = docker(['exec', pg, 'psql', '-XAtq', '-U', 'keycloak', '-d', 'keycloak', '-c',
            "SELECT count(*) FROM client WHERE client_id='session-maintenance-" + run + "';"]).stdout.strip()
        print(json.dumps({'databaseAdministratorAbsent': remaining == b'0', 'probeExitCode': result.returncode}), flush=True)
        if result.returncode or remaining != b'0':
            raise ValueError('FIXTURE_PROBE_NOT_PASSED')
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
        print(json.dumps({'status': 'local-rehearsal-failed', 'type': type(error).__name__}), flush=True)
        raise SystemExit(1)
