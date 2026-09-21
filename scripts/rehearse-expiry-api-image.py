"""Runs committed candidate code in its pinned image, with synthetic 0123 data."""
import json
from pathlib import Path
import secrets
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
IMAGE = 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e'
PG = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'


def main():
    if sys.argv[1:] != ['--local-synthetic']:
        raise ValueError('LOCAL_ONLY')
    run = secrets.token_hex(12)
    label = 'ido.expiry-image-rehearsal'
    name = 'ido-expiry-' + run
    containers, network = [], None
    def docker(args, check=True):
        result = subprocess.run(['docker', *args], capture_output=True, timeout=120)
        if check and result.returncode:
            raise ValueError('DOCKER_' + args[0])
        return result
    def create(role, image, args, command=()):
        cid = docker(['create', '--pull=never', '--name', name + '-' + role, '--label', label + '=' + run,
            '--log-driver=none', '--memory=1g', '--pids-limit=256', *args, image, *command]).stdout.decode().strip()
        containers.append(cid)
        return cid
    try:
        network = docker(['network', 'create', '--internal', '--label', label + '=' + run, name]).stdout.decode().strip()
        pg = create('pg', PG, ['--network', name, '--network-alias', 'postgres', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
            '-e', 'POSTGRES_PASSWORD=synthetic-only'])
        docker(['start', pg])
        for _ in range(60):
            if docker(['exec', pg, 'pg_isready', '-U', 'postgres'], check=False).returncode == 0:
                break
            time.sleep(.5)
        else:
            raise ValueError('DATABASE_NOT_READY')
        app = create('probe', IMAGE, ['--network', name, '--cap-drop=ALL', '--security-opt=no-new-privileges',
            '-e', 'IDO_LOCAL_SYNTHETIC=yes', '-e', 'NODE_ENV=test', '-e', 'APP_RUNTIME_MODE=development'],
            ['node', '/app/scripts/probe-expiry-api-image.mjs'])
        docker(['cp', str(ROOT / 'scripts/probe-expiry-api-image.mjs'), app + ':/app/scripts/probe-expiry-api-image.mjs'])
        docker(['cp', str(ROOT / 'tests/fixtures'), app + ':/app/tests/fixtures'])
        docker(['cp', str(ROOT / 'ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql'), app + ':/app/scripts/fixture-task-store.sql'])
        result = docker(['start', '-a', app], check=False)
        if result.returncode:
            # Test data only; retain diagnostics locally, not in the user transcript.
            path = ROOT / '.tmp' / (name + '-failure.log')
            path.write_bytes(result.stderr + result.stdout)
            raise ValueError('IMAGE_PROBE_FAILED_SEE_LOCAL_LOG')
        value = json.loads(result.stdout)
        if value.get('status') != 'image-0123-expiry-accepted':
            raise ValueError('IMAGE_PROBE_REPORT_INVALID')
        print(json.dumps({'image': IMAGE, **value}), flush=True)
    finally:
        for cid in reversed(containers):
            info = json.loads(docker(['inspect', cid]).stdout)[0]
            if info['Id'] != cid or info['Config']['Labels'].get(label) != run or info['HostConfig'].get('Binds'):
                raise ValueError('CLEANUP_OWNERSHIP')
            docker(['rm', '--force', cid])
        if network:
            info = json.loads(docker(['network', 'inspect', network]).stdout)[0]
            if info['Labels'].get(label) != run or info['Containers']:
                raise ValueError('NETWORK_OWNERSHIP')
            docker(['network', 'rm', network])
        print(json.dumps({'stage': 'owned-fixtures-removed'}), flush=True)


if __name__ == '__main__':
    main()
