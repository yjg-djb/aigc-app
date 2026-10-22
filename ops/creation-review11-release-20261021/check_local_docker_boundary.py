"""Actual local Docker metadata checks with new empty volumes; no server access."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import uuid

HERE = Path(__file__).resolve().parent
DOCKER = [r'C:/Program Files/Docker/Docker/resources/bin/docker.exe', '--host',
          'npipe:////./pipe/dockerDesktopLinuxEngine']
PYTHON_IMAGE = 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c'
DB_IMAGE = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
LABEL = 'io.ido.review11-local-metadata-test'
LAUNCHER = b'#!/bin/bash\nexit 0\n'


def call(args, *, data=None, allowed=(0,)):
    result = subprocess.run([*DOCKER, *args], input=data, capture_output=True, timeout=45)
    if result.returncode not in allowed:
        raise RuntimeError('LOCAL_BOUNDARY_DOCKER_COMMAND_FAILED')
    return result


def inspect(kind, identifier):
    return json.loads(call([kind, 'inspect', identifier]).stdout)[0]


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def main():
    held_sources = {name: (HERE / name).read_bytes()
                    for name in ('review11-database-containment.py', Path(__file__).name)}
    spec = importlib.util.spec_from_file_location('local_boundary_actual', HERE / 'review11-database-containment.py')
    boundary_module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = boundary_module
    exec(compile(held_sources['review11-database-containment.py'], str(spec.origin), 'exec'), boundary_module.__dict__)
    run = uuid.uuid4().hex
    volumes, containers = {}, {}
    checks = []
    scope = digest(('local-metadata-only-' + run).encode())
    for image in (PYTHON_IMAGE, DB_IMAGE):
        assert inspect('image', image)['Id'] == image

    def create_volume(role):
        name = 'review11-local-metadata-' + run + '-' + role
        assert call(['volume', 'inspect', name], allowed=(0, 1)).returncode == 1
        labels = {LABEL: run, 'io.ido.mobile-candidate-role': role}
        args = ['volume', 'create']
        for key, value in labels.items(): args += ['--label', key + '=' + value]
        assert call([*args, name]).stdout.decode().strip() == name
        volumes[name] = labels
        value = inspect('volume', name)
        assert value['Labels'] == labels
        return name, labels, value['Mountpoint']

    def create_container(args, name):
        assert call(['container', 'inspect', name], allowed=(0, 1)).returncode == 1
        identifier = call(['create', '--pull=never', '--name', name, *args]).stdout.decode().strip()
        assert len(identifier) == 64
        containers[identifier] = name
        assert inspect('container', identifier)['Name'] == '/' + name
        return identifier

    def remove_container(identifier):
        info = inspect('container', identifier)
        assert info['Id'] == identifier and info['Name'] == '/' + containers[identifier]
        assert info['State']['Running'] is False
        call(['container', 'rm', '-v', identifier])
        del containers[identifier]
        assert call(['container', 'inspect', identifier], allowed=(0, 1)).returncode == 1

    try:
        launcher_volume, _, point = create_volume('launcher')
        # Only this new empty volume is written. No host/private path is mounted.
        code = 'from pathlib import Path; Path("/files/candidate-start.sh").write_bytes(' + repr(LAUNCHER) + ')'
        call(['run', '--rm', '--pull=never', '--network=none', '--read-only',
              '--cap-drop=ALL', '--security-opt=no-new-privileges',
              '--mount', 'type=volume,source=' + launcher_volume + ',target=/files',
              '--entrypoint=python', PYTHON_IMAGE, '-I', '-B', '-c', code])
        launcher_path = point + '/candidate-start.sh'
        runtime = {'compose': {'services': {}}, 'volumes': {}}
        for role in boundary_module.ROLES:
            name, labels, _ = create_volume(role)
            runtime['volumes'][role] = {'name': name, 'driver': 'local', 'labels': labels}
            runtime['compose']['services'][role] = {
                'image': DB_IMAGE,
                'environment': {'POSTGRES_USER': 'postgres', 'POSTGRES_DB': 'review11_metadata_fixture'},
                'volumes': [
                    {'type': 'bind', 'source': launcher_path, 'target': '/candidate-start.sh', 'read_only': True},
                    {'type': 'volume', 'source': role, 'target': '/var/lib/postgresql/data', 'read_only': False},
                ],
            }
        raw = boundary_module.canonical(runtime)
        fixed = boundary_module.FixedRuntime.from_bytes(raw, digest(raw), LAUNCHER, digest(LAUNCHER),
                                                       launcher_path, scope, run)
        bindings = {}
        for role in boundary_module.ROLES:
            spec_role = fixed.role(role)
            bindings[role] = create_container([
                '--label', 'io.ido.review11-maintenance=' + run,
                '--label', 'io.ido.review11-maintenance.scope=' + scope,
                '--label', 'io.ido.review11-maintenance.role=' + role,
                '--network=none', '--restart=no', '--log-driver=none',
                '--memory=512m', '--pids-limit=128', '--security-opt=no-new-privileges',
                '--ipc=private', '-i', '--entrypoint=/bin/bash',
                '--mount', 'type=bind,source=' + launcher_path + ',target=/candidate-start.sh,readonly',
                '--mount', 'type=volume,source=' + spec_role.volume + ',target=/var/lib/postgresql/data',
                '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_DB=review11_metadata_fixture',
                DB_IMAGE, '/candidate-start.sh', role], fixed.container_name(role))
        guard_calls = 0

        def guard():
            nonlocal guard_calls
            guard_calls += 1
            return True  # Local fixture only: no production lease or stop claim.

        boundary = boundary_module.DatabaseBoundary(fixed, lambda args: call(args).stdout, guard, guard, guard)
        owned = boundary.verify_owned(bindings, 'created')
        assert owned.recheck() is True
        checks.append('both_created_containers_verified_against_actual_docker_metadata')

        def refused(fn):
            try: fn()
            except boundary_module.BoundaryRefused: return
            raise AssertionError('BOUNDARY_SHOULD_HAVE_REFUSED')

        refused(boundary.verify_released)
        peer = create_container(['--network=none', '--entrypoint=/bin/true',
                                 '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=1m',
                                 '--mount', 'type=volume,source=' + fixed.role('app-db').volume + ',target=/foreign',
                                 DB_IMAGE], 'review11-local-peer-' + run)
        refused(owned.recheck)
        checks.append('additional_volume_attachment_refused')
        remove_container(peer)
        assert owned.recheck() is True
        for identifier in list(bindings.values()): remove_container(identifier)
        assert boundary.verify_released() is True
        checks.append('both_retained_empty_volumes_released_after_container_removal')

        # A leftover expected-name container still blocks handoff even without a source volume.
        leftover = create_container(['--network=none', '--entrypoint=/bin/true',
                                     '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=1m', DB_IMAGE], fixed.container_name('app-db'))
        refused(boundary.verify_released)
        remove_container(leftover)
        assert boundary.verify_released() is True
        checks.append('leftover_named_maintenance_container_refused')
        assert guard_calls > 0
    finally:
        for identifier in list(containers): remove_container(identifier)
        for name, labels in volumes.items():
            assert inspect('volume', name)['Labels'] == labels
            assert not call(['container', 'ls', '-aq', '--filter', 'volume=' + name]).stdout.strip()
            call(['volume', 'rm', name])
            assert call(['volume', 'inspect', name], allowed=(0, 1)).returncode == 1
    assert all((HERE / name).read_bytes() == raw for name, raw in held_sources.items())
    report = {
        'format': 'review11-local-docker-boundary-validation-v1', 'status': 'passed',
        'checks': checks, 'guardCalls': guard_calls,
        'actualEmptyVolumesCreatedAndRemoved': 3, 'actualDatabaseImagesStarted': 0,
        'temporaryContainersAndVolumesRemoved': True, 'imagePulls': 0, 'network': 'none',
        'serverConnected': False, 'businessDatabaseAccessed': False,
        'liveWriterBarrierVerified': False, 'productionHostAdapterComplete': False, 'rolloutReady': False,
        'pythonImage': PYTHON_IMAGE, 'databaseImage': DB_IMAGE,
        'files': {name: {'bytes': len(raw), 'sha256': digest(raw)} for name, raw in held_sources.items()},
    }
    (HERE / 'local-docker-boundary-validation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__': main()
