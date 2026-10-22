"""Read only the fixed R11 failure receipt and public Docker metadata."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import shutil
import stat
import subprocess

ROOT = Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/creation-review11-switch-20261022-v1')
TEMPLATE = Path('/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1/runtime/linux-runtime-template.json')
TEMPLATE_SHA = 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6'
ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'HOME': '/nonexistent', 'DOCKER_CONFIG': '/nonexistent'}
report = {'status': 'takeover-failure-observed', 'observationOnly': True,
          'databaseQueries': 0, 'databaseWrites': 0, 'servicesChanged': False,
          'recoveryExecuted': False, 'rolloutReady': False}
step = 'host'

def read(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not (stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
                and not info.st_mode & 0o022 and 0 < info.st_size <= 1048576):
            raise ValueError()
        raw = stream.read(1048577)
        after = os.fstat(stream.fileno())
        signature = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid,
                               m.st_nlink, m.st_size, m.st_mtime_ns, m.st_ctime_ns)
        if len(raw) != info.st_size or signature(after) != signature(info):
            raise ValueError()
        return raw

def docker(args):
    result = subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args],
        env=ENV, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20)
    if result.returncode != 0 or len(result.stdout) > 4194304:
        raise ValueError()
    return result.stdout

try:
    if os.geteuid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        raise ValueError()
    step = 'failure-receipt'
    failure = json.loads(read(ROOT / 'failure-receipt.json'))
    report['failure'] = {k: failure[k] for k in (
        'status', 'failedPhase', 'originalActionOutcomeKnown', 'pendingOriginalAction',
        'writersCurrentlyStoppedVerified', 'maintenance', 'recoveryMaintenance', 'recovery') if k in failure}
    step = 'action-records'
    report['actions'] = []
    for path in sorted((ROOT / 'journal-actions').glob('action-*.json')):
        if not re.fullmatch(r'action-[0-9]{6}\.json', path.name) or len(report['actions']) >= 100:
            raise ValueError()
        value = json.loads(read(path))
        payload = value.get('payload', {})
        report['actions'].append({'file': path.name,
            **{k: payload[k] for k in ('kind', 'action') if k in payload},
            **{k: payload.get('metadata', {})[k] for k in ('verified', 'role', 'containerId')
               if k in payload.get('metadata', {})}})
    step = 'public-runtime-template'
    raw = read(TEMPLATE)
    if hashlib.sha256(raw).hexdigest() != TEMPLATE_SHA:
        raise ValueError()
    template = json.loads(raw)
    roles = ('app-db', 'identity-db')
    report['templateLauncherPaths'] = {role: [m.get('source') for m in
        template['compose']['services'][role]['volumes'] if m.get('target') == '/candidate-start.sh'] for role in roles}
    volumes = {role: template['volumes'][role]['name'] for role in roles}
    report['volumeOwners'] = {}
    ids = set()
    for role, volume in volumes.items():
        step = 'volume-owners-' + role
        if not re.fullmatch(r'[a-z0-9][a-z0-9_.-]{0,127}', volume):
            raise ValueError()
        owners = docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + volume]).decode('ascii').split()
        if len(owners) > 16 or any(not re.fullmatch('[0-9a-f]{64}', x) for x in owners):
            raise ValueError()
        report['volumeOwners'][role] = owners
        ids.update(owners)
    step = 'container-metadata'
    report['containers'] = []
    for identifier in sorted(ids):
        value = json.loads(docker(['container', 'inspect', identifier]))[0]
        state, config, host = value['State'], value['Config'], value['HostConfig']
        report['containers'].append({
            'id': identifier, 'name': value['Name'], 'image': value['Image'],
            'state': {k: state.get(k) for k in ('Status', 'Running', 'Paused', 'Restarting', 'Dead', 'OOMKilled', 'ExitCode', 'Pid')},
            'stateErrorPresent': bool(state.get('Error')), 'restartCount': value.get('RestartCount'),
            'user': config.get('User'), 'workingDir': config.get('WorkingDir'),
            'openStdin': config.get('OpenStdin'), 'tty': config.get('Tty'),
            'networkMode': host.get('NetworkMode'), 'networks': sorted(value.get('NetworkSettings', {}).get('Networks', {})),
            'ipcMode': host.get('IpcMode'), 'securityOpt': host.get('SecurityOpt'),
            'memory': host.get('Memory'), 'pidsLimit': host.get('PidsLimit'),
            'mounts': [{k: m.get(k) for k in ('Type', 'Name', 'Destination', 'RW')} for m in value.get('Mounts', [])]})
except BaseException:
    report['status'] = 'takeover-observation-incomplete'
    report['observationFailedAt'] = step
print(json.dumps(report, indent=2, sort_keys=True))

# Component inventory only. No exploit request, package install, container exec,
# restart, credential read or database access. Absence of hints is not clearance.
security = {'status': 'php-component-inventory', 'readOnly': True,
            'applicabilityConfirmed': False, 'compromiseAssessmentPerformed': False,
            'packagesChanged': False, 'servicesChanged': False,
            'limits': ['stopped container filesystems not scanned',
                       'custom embedded or renamed PHP needs separate verification',
                       'cloud vulnerability findings and other servers not inspected']}
step = 'host'

def inventory_command(args, limit=4194304):
    result = subprocess.run(args, env=ENV, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20)
    if result.returncode != 0 or len(result.stdout) > limit:
        raise ValueError()
    return result.stdout.decode('utf-8', errors='replace')

def relevant(name):
    return bool(re.search(r'php|apache|httpd|litespeed|lshttpd|lsphp|caddy', name, re.I))

try:
    if os.geteuid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        raise ValueError()
    step = 'os-release'
    security['os'] = [line for line in Path('/etc/os-release').read_text().splitlines()
                      if line.startswith(('ID=', 'VERSION_ID='))]
    step = 'host-packages'
    if Path('/usr/bin/dpkg-query').is_file():
        packages = inventory_command(['/usr/bin/dpkg-query', '-W', '-f=${binary:Package}\t${Version}\t${db:Status-Status}\n'])
        security['packageManager'] = 'dpkg'
    elif Path('/usr/bin/rpm').is_file():
        packages = inventory_command(['/usr/bin/rpm', '-qa', '--qf', '%{NAME}\t%{VERSION}-%{RELEASE}\n'])
        security['packageManager'] = 'rpm'
    else:
        packages = ''
        security['packageManager'] = 'not-observed'
    matches = [line for line in packages.splitlines() if relevant(line.split('\t')[0])]
    security['relevantHostPackages'] = matches[:60]
    security['hostPackagesTruncated'] = len(matches) > 60
    security['phpBinaryPaths'] = {name: shutil.which(name, path='/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin')
                                  for name in ('php', 'php-fpm', 'php-cgi', 'frankenphp', 'lsphp')}
    step = 'process-names'
    hints = set()
    unreadable = 0
    for proc in Path('/proc').iterdir():
        if not proc.name.isdigit():
            continue
        try:
            name = (proc / 'comm').read_text().strip()
        except (FileNotFoundError, ProcessLookupError):
            continue
        except PermissionError:
            unreadable += 1
            continue
        if relevant(name):
            hints.add(name)
    security['relevantProcessNames'] = sorted(hints)
    security['unreadableProcesses'] = unreadable
    step = 'container-inventory'
    ids = docker(['container', 'ls', '-aq', '--no-trunc']).decode('ascii').split()
    if any(not re.fullmatch('[0-9a-f]{64}', x) for x in ids):
        raise ValueError()
    security['containerCount'] = len(ids)
    security['containerInventoryTruncated'] = len(ids) > 40
    security['containers'] = []
    for identifier in ids[:40]:
        value = json.loads(docker(['container', 'inspect', identifier]))[0]
        row = {'id': identifier[:12], 'name': value['Name'], 'imageReference': value['Config']['Image'],
               'state': value['State']['Status']}
        if value['State']['Running'] is True:
            try:
                names = docker(['top', identifier, '-eo', 'comm']).decode('utf-8', errors='replace').splitlines()[1:]
                row['relevantProcessNames'] = sorted({x.strip() for x in names if relevant(x)})
            except BaseException:
                row['processInventoryUnavailable'] = True
        security['containers'].append(row)
except BaseException:
    security['status'] = 'php-component-inventory-incomplete'
    security['observationFailedAt'] = step
print(json.dumps(security, indent=2, sort_keys=True))
