"""Fixed --check entrypoint. Trust this file independently before invocation.

Loads pinned installation verifier and tools from checked memory bytes. Never
constructs Progress/SwitchOperator, acquires a lease, renews or switches services.
"""
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import sys
import types

VERIFIER = Path('/srv/ido-mobile-candidate-v1/session-review-preflight-20260921-v1/session-review-installation.py')
VERIFIER_PIN = 'ff3735865a1808099369ad811985c7753e5ef607cc714654e0db4bdec4b0685b'
MANIFEST_PIN = 'b77550941301f8da10830f52ae8f5a7dad8fd0184aa843d6af3015ba9c816670'
ALIASES = {'common': 'deployment-common', 'derive': 'derive-session-review-runtime', 'renewal': 'renew-session-review',
           **{key: 'session-review-' + suffix for key, suffix in {
               'flow': 'switch-flow', 'units': 'unit-switch', 'binding': 'runtime-binding', 'host': 'host',
               'worker': 'transition-worker', 'health': 'health', 'admission': 'admission',
               'database': 'database', 'window': 'proof-window'}.items()}}


def require(value):
    if value is not True:
        raise ValueError('SESSION_PREFLIGHT_REFUSED')


def identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid,
            value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)


def verifier_bytes():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    handles, links = [], []
    try:
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        parent = os.open('/', flags)
        handles.append(parent)
        for name in VERIFIER.parts[1:-1]:
            owner = os.fstat(parent)
            require(owner.st_uid == 0 and not owner.st_mode & 0o022)
            child = os.open(name, flags, dir_fd=parent)
            handles.append(child)
            links.append((parent, name, child))
            parent = child
        owner = os.fstat(parent)
        require(owner.st_uid == 0 and not owner.st_mode & 0o022)
        fd = os.open(VERIFIER.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
        handles.append(fd)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and stat.S_IMODE(before.st_mode) == 0o444 and 0 < before.st_size <= 262144)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(262145)
        require(len(raw) == before.st_size and identity(before) == identity(os.fstat(fd))
                == identity(os.stat(VERIFIER.name, dir_fd=parent, follow_symlinks=False)))
        for ancestor, name, child in links:
            value = os.fstat(child)
            require(value.st_uid == 0 and not value.st_mode & 0o022
                    and identity(value) == identity(os.stat(name, dir_fd=ancestor, follow_symlinks=False)))
        require(hashlib.sha256(raw).hexdigest() == VERIFIER_PIN)
        return raw
    finally:
        for fd in reversed(handles):
            os.close(fd)


def module(name, raw, path):
    value = types.ModuleType('session_preflight_' + name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def load_verified():
    verifier = module('installation', verifier_bytes(), VERIFIER)
    require(verifier.MANIFEST_PIN == MANIFEST_PIN)
    sources = verifier.verify_installation()  # Entire bundle before any tool exec.
    modules = {key: module(key, sources[name + '.py'], verifier.ROOT / (name + '.py'))
               for key, name in ALIASES.items()}
    return verifier, sources, modules


def inspect_context(modules, binding, runtimes, gates, verify_files):
    C, H = modules['common'], modules['host']
    require(verify_files())
    reader = H.StateReader({key: runtime['state'] for key, runtime in runtimes.items()})
    initial = reader.read()
    require(initial['status'] == 'ready' and initial['pending'] is None)
    progress_path = C.PRIVATE / 'progress.json'
    progress = C.read(progress_path, mode=0o600)
    journal = json.loads(progress)
    require(journal['executionId'] == H.ID and type(journal['revision']) is int)
    selected = next(key for key, value in H.TEMPLATES.items() if value == initial['runtimeTemplateSha256'])
    def guard():
        require(reader.read() == initial and C.read(progress_path, mode=0o600) == progress)
        return True
    gate = modules['admission'].Admission(C, gates, lambda: selected, lambda *args: False)
    opened = gate.admission()
    health = modules['health'].RuntimeHealth(C, binding, runtimes, reader.read, gate.admission)
    require(health.verify_ready(selected, opened))
    db = modules['database'].Database(C, runtimes, reader.read, guard, modules['renewal'], modules['window'])
    require(db.verify_idle(initial))
    review = modules['renewal'].snapshot(db)
    modules['renewal'].validate(review)
    require(guard() and verify_files() and gate.admission() is opened)
    return {'status': 'read-only-inspection-complete', 'selected': selected, 'runtimeRevision': initial['revision'],
            'progressRevision': journal['revision'], 'admissionOpen': opened, 'businessIdle': True,
            'newReviewPresent': review['newState'] == 'completed', 'maintenanceAuthorized': False,
            'leaseAcquired': False, 'serviceSwitches': 0, 'moderationPosts': 0}


def run():
    verifier, sources, modules = load_verified()
    C, W, F = modules['common'], modules['worker'], modules['flow']
    binding = modules['binding'].RuntimeBinding(C, modules['derive'], modules['units'])
    def verify_files():
        require(verifier_bytes() == verifier_source)
        require(verifier.verify_installation() == sources)
        require(binding.verify_public_files(F.PLAN))
        return True
    verifier_source = verifier_bytes()
    require(verify_files())
    state_sources = {name: (sources[path.name] if name in ('channel', 'transition') else C.read(path))
                     for name, (path, _) in W.PINS.items()}
    states = W.load_sources(state_sources)
    runtimes, gates = {}, {}
    for key, prefix, folder in [('before', 'old', modules['binding'].BEFORE), ('after', 'new', modules['binding'].AFTER)]:
        raw = C.read(folder / 'ai-deployment-manifest.json')
        require(hashlib.sha256(raw).hexdigest() == F.PLAN[key + 'Manifest'])
        manifest = json.loads(raw)
        def read(name):
            content = C.read(folder / name)
            require(manifest['files'][name] == {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
            return content
        runtimes[key] = {'state': states[prefix + '-state'], 'manifest': manifest,
                         'template': json.loads(read('runtime/linux-runtime-template.json'))}
        gates[key] = module(key + '_gate', read('runtime/linux-admission.py'), folder / 'runtime/linux-admission.py')
    return inspect_context(modules, binding, runtimes, gates, verify_files)


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['--check'])
        print(json.dumps(run(), sort_keys=True))
    except Exception:
        print(json.dumps({'status': 'refused', 'code': 'SESSION_PREFLIGHT_REFUSED'}))
        raise SystemExit(1)
