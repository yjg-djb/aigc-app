"""Bounded read-only PHP hints; never execute anything inside a container."""
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess

ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'HOME': '/nonexistent', 'DOCKER_CONFIG': '/nonexistent'}
PHP = re.compile(r'php|frankenphp', re.I)
PHP_PACKAGE = re.compile(r'^(?:php(?:[0-9.-]|$)|libapache2-mod-php|lsphp|frankenphp)', re.I)
SAFE = re.compile(r'[A-Za-z0-9_.+:/@~-]{1,160}\Z')
DOCKER = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']


def command(args):
    try:
        result = subprocess.run(DOCKER + args, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=ENV, timeout=8)
    except subprocess.TimeoutExpired:
        raise ValueError('timeout') from None
    if result.returncode or len(result.stdout) > 1048576:
        raise ValueError('command-failed-or-output-limit')
    return result.stdout.decode('utf-8', errors='strict')


def metadata(cid):
    # No Config, environment, command arguments or mounts are requested.
    fmt = '{{json .Id}}\t{{json .Name}}\t{{json .State.Running}}\t{{json .State.Pid}}\t{{json .State.StartedAt}}\t{{json .HostConfig.PidMode}}'
    parts = command(['inspect', '--type', 'container', '--format', fmt, cid]).strip().split('\t')
    if len(parts) != 6:
        raise ValueError('metadata-shape')
    values = [json.loads(x) for x in parts]
    if values[0] != cid or not isinstance(values[1], str) or not re.fullmatch(r'/[A-Za-z0-9_.-]{1,128}', values[1]):
        raise ValueError('metadata-identity')
    if type(values[2]) is not bool or type(values[3]) is not int or values[3] < 0:
        raise ValueError('metadata-state')
    return values


def process_names(cid, init_pid, pid_mode, proc=Path('/proc'), runner=command):
    attempts = []
    pids = None
    source = None
    for options in (['-eo', 'pid'], ['-o', 'pid']):
        try:
            lines = runner(['top', cid, *options]).splitlines()
            if not lines or lines[0].strip() != 'PID' or not all(re.fullmatch(r'\s*[0-9]+\s*', x) for x in lines[1:]):
                raise ValueError('pid-output-shape')
            pids = [int(x) for x in lines[1:]]
            if init_pid not in pids or len(pids) > 4096:
                raise ValueError('pid-output-count')
            source = 'docker-top-pid-plus-proc-comm'
            break
        except (OSError, ValueError, UnicodeError):
            attempts.append('pid-format-unavailable')
    namespace = None
    if pids is None:
        if pid_mode:
            return {'complete': False, 'reason': 'shared-pid-namespace', 'dockerTopAttempts': attempts}
        namespace = os.readlink(proc / str(init_pid) / 'ns/pid')
        if namespace == os.readlink(proc / '1/ns/pid'):
            return {'complete': False, 'reason': 'host-pid-namespace', 'dockerTopAttempts': attempts}
        pids = []
        for item in proc.iterdir():
            if not item.name.isdigit():
                continue
            try:
                if os.readlink(item / 'ns/pid') == namespace:
                    pids.append(int(item.name))
            except FileNotFoundError:
                continue
            except OSError:
                return {'complete': False, 'reason': 'namespace-unreadable', 'dockerTopAttempts': attempts}
        if init_pid not in pids or len(pids) > 4096:
            raise ValueError('namespace-count')
        source = 'host-proc-same-pid-namespace'
    names, unreadable, vanished = set(), 0, 0
    for pid in pids:
        try:
            raw = (proc / str(pid) / 'comm').read_bytes()
            if len(raw) > 256:
                raise ValueError('comm-length')
            name = raw.decode('utf-8', errors='replace').strip()
            names.add(''.join(x if x.isprintable() else '?' for x in name)[:128])
        except FileNotFoundError:
            vanished += 1
        except (OSError, ValueError):
            unreadable += 1
    if namespace and os.readlink(proc / str(init_pid) / 'ns/pid') != namespace:
        raise ValueError('namespace-changed')
    return {'complete': unreadable == 0 and vanished == 0, 'source': source,
        'processCount': len(pids), 'unreadable': unreadable, 'vanished': vanished,
        'commNames': sorted(names), 'phpCommNames': sorted(x for x in names if PHP.search(x)),
        'dockerTopAttempts': attempts}


def relative_open(rootfd, parts, directory=False):
    """Follow only /proc/PID/root itself; refuse any interior symlink."""
    fd = os.dup(rootfd)
    try:
        for index, part in enumerate(parts):
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
            if index < len(parts) - 1 or directory:
                flags |= os.O_DIRECTORY
            nextfd = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = nextfd
        return fd
    except BaseException:
        os.close(fd)
        raise


def package_rows(raw, kind):
    rows = []
    for block in raw.decode('utf-8', errors='replace').split('\n\n'):
        fields = {}
        for line in block.splitlines():
            if ':' in line:
                key, value = line.split(':', 1)
                fields[key] = value.strip()
        name = fields.get('Package' if kind == 'dpkg' else 'P', '')
        version = fields.get('Version' if kind == 'dpkg' else 'V', '')
        if PHP_PACKAGE.search(name) and SAFE.fullmatch(name) and SAFE.fullmatch(version):
            rows.append({'name': name, 'version': version,
                'installed': fields.get('Status') == 'install ok installed' if kind == 'dpkg' else True})
    if len(rows) > 200:
        raise ValueError('package-count')
    return rows


def filesystem_hints(pid):
    rootfd = os.open('/proc/%d/root' % pid, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    result = {'binaryNameHints': [], 'unreadableBinaryDirectories': [], 'packageDatabases': {}}
    try:
        for folder in ('usr/bin', 'usr/sbin', 'usr/local/bin', 'usr/local/sbin', 'opt/bitnami/php/bin', 'usr/local/lsws/fcgi-bin'):
            try:
                fd = relative_open(rootfd, folder.split('/'), directory=True)
                try:
                    for name in os.listdir(fd):
                        if PHP.search(name) and SAFE.fullmatch(name):
                            result['binaryNameHints'].append(folder + '/' + name)
                finally:
                    os.close(fd)
            except FileNotFoundError:
                continue
            except OSError:
                result['unreadableBinaryDirectories'].append(folder)
        for kind, path in (('dpkg', 'var/lib/dpkg/status'), ('apk', 'lib/apk/db/installed')):
            try:
                fd = relative_open(rootfd, path.split('/'))
                with os.fdopen(fd, 'rb') as stream:
                    info = os.fstat(stream.fileno())
                    if not stat.S_ISREG(info.st_mode) or not 0 <= info.st_size <= 16777216:
                        raise ValueError('package-file-limit')
                    raw = stream.read(16777217)
                    after = os.fstat(stream.fileno())
                    if len(raw) != info.st_size or (info.st_size, info.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                        raise ValueError('package-file-changed')
                result['packageDatabases'][kind] = {'read': True, 'phpPackages': package_rows(raw, kind)}
            except FileNotFoundError:
                result['packageDatabases'][kind] = {'present': False}
            except (OSError, ValueError):
                result['packageDatabases'][kind] = {'read': False}
        return result
    finally:
        os.close(rootfd)


def main():
    if os.geteuid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        raise ValueError('wrong-host')
    ids = command(['container', 'ls', '-aq', '--no-trunc']).split()
    if len(ids) > 40 or any(not re.fullmatch('[0-9a-f]{64}', x) for x in ids):
        raise ValueError('container-count-or-id')
    result = {'status': 'container-php-hints-observed', 'readOnly': True,
        'servicesChanged': False, 'containerExecCalls': 0, 'databaseQueries': 0,
        'containerCount': len(ids), 'containers': [], 'vulnerabilityClearance': False,
        'limits': ['point-in-time hints, not vulnerability or intrusion clearance',
            'stopped container filesystems and RPM databases not read',
            'renamed, custom-location, embedded PHP and nested PID namespaces may be missed']}
    for cid in ids:
        row = {'id': cid[:12]}
        try:
            before = metadata(cid)
            row.update(name=before[1], running=before[2])
            if before[2]:
                row['processes'] = process_names(cid, before[3], before[5])
                row['filesystem'] = filesystem_hints(before[3])
                row['sameContainerExecutionAfter'] = before == metadata(cid)
                if not row['sameContainerExecutionAfter']:
                    row['resultsUsable'] = False
            else:
                row['filesystemSkipped'] = 'container-stopped'
        except (OSError, ValueError, KeyError, UnicodeError):
            row['observationIncomplete'] = True
        result['containers'].append(row)
    print(json.dumps(result, ensure_ascii=True, indent=2))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, UnicodeError):
        print(json.dumps({'status': 'container-php-followup-incomplete', 'readOnly': True}))
        raise SystemExit(1)
