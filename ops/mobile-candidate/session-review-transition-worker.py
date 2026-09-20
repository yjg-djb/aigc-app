"""Verified in-memory service-user worker adapter; no deployment CLI.

Caller supplies verified common, the held deployment lock and independent state
reader. Installation/whole-host authorization remain the outer loader's job.
"""
import base64
import copy
import hashlib
import json
from pathlib import Path
import pwd
import zlib

BEFORE = Path('/srv/ido-mobile-candidate-v1/management-20260913-v2/runtime')
AFTER = Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1/runtime')
TOOLS = Path('/srv/ido-mobile-candidate-v1/session-review-tools-20260920-v1')
PINS = {
    'old-runtime': (BEFORE / 'linux-runtime.py', '7548b2e56772712edaeea6e357bd78834580891ac77328881d41476c3d1903fe'),
    'new-runtime': (AFTER / 'linux-runtime.py', '6adddfefe58d0fd75fe58533abaac837cbdab3bc16777e72df8210c3a6edb6e6'),
    'old-state': (BEFORE / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'new-state': (AFTER / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'transition': (TOOLS / 'session-review-state-transition.py', '8a95997edc0f18751cc4862680e73575d8578f162e84e00bfe07efdbe38b0168'),
    'channel': (TOOLS / 'session-review-transition-channel.py', 'e3fab7441fdf408965024d097bd74f052ed1df84e2a7b1b8b4c69adb365a2f67'),
}

# This exact import block belongs to the pinned state module. Substitute only
# its runtime loading with a verified in-memory module, never a filesystem import.
STATE_IMPORT = '''SPEC = importlib.util.spec_from_file_location("ido_state_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)'''


LOADER = r'''
def require(value):
    if value is not True:
        raise ValueError('SESSION_TRANSITION_WORKER_REFUSED')


def load_sources(sources):
    import types
    require(set(sources) == set(PINS))
    # Verify the whole bundle before executing any of it.
    for name, raw in sources.items():
        require(type(raw) is bytes and len(raw) <= 65536
                and hashlib.sha256(raw).hexdigest() == PINS[name][1])
    result = {}
    for name in ('old-runtime', 'new-runtime', 'old-state', 'new-state', 'transition', 'channel'):
        module = types.ModuleType('session_worker_' + name.replace('-', '_'))
        module.__file__ = str(PINS[name][0])
        source = sources[name].decode('utf-8')
        if name.endswith('-state'):
            require(source.count(STATE_IMPORT) == 1)
            source = source.replace(STATE_IMPORT, '')
            module.RUNTIME = result[name.replace('-state', '-runtime')]
        exec(compile(source, module.__file__, 'exec'), module.__dict__)
        result[name] = module
    return result
'''
exec(compile(LOADER, '<verified-session-worker-loader>', 'exec'))


# Parent constructs this program from its own trusted definitions and already
# verified public bytes. No file-path code load happens in the child.
BOOTSTRAP = '''import base64,hashlib,json,types,zlib
from pathlib import Path
sources = {k: base64.b64decode(v, validate=True) for k,v in json.loads(zlib.decompress(base64.b85decode(PAYLOAD))).items()}
modules = load_sources(sources)
older, newer, transition, channel = (modules[k] for k in ('old-state','new-state','transition','channel'))
def read_observed():
    # Pick the bound validator without acquiring owner.lock twice at once.
    try:
        journal = older.Journal(transition.ID, transition.AUTHORITY)
    except older.StateError as error:
        if str(error) != 'STATE_BINDING_MISMATCH':
            raise
        journal = newer.Journal(transition.ID, transition.AUTHORITY)
    try:
        return journal.snapshot
    finally:
        journal.close()
channel.serve(transition.transition, older, newer, read_observed)
'''


def worker_command(sources):
    packed = json.dumps({k: base64.b64encode(v).decode('ascii') for k, v in sources.items()}, sort_keys=True).encode()
    payload = base64.b85encode(zlib.compress(packed)).decode('ascii')
    program = ('import hashlib\nfrom pathlib import Path\n'
               + 'PINS = ' + repr({k: (str(p), sha) for k, (p, sha) in PINS.items()}) + '\nSTATE_IMPORT = ' + repr(STATE_IMPORT) + '\n'
               + LOADER + '\n'
               + 'PAYLOAD = ' + repr(payload) + '\n' + BOOTSTRAP)
    require(len(program.encode()) < 100000)
    return ['/usr/bin/python3', '-I', '-B', '-c', program]


class StateTransitionWorker:
    def __init__(self, common, lock_fd, read_state):
        self.C, self.lock_fd, self.read_state = common, lock_fd, read_state

    def transition_candidate(self, guard):
        require(guard())
        account = pwd.getpwnam('ecs-user')
        require(account.pw_name == 'ecs-user' and account.pw_uid > 0 and account.pw_gid > 0
                and account.pw_dir == '/home/ecs-user')
        sources = {name: self.C.read(path) for name, (path, _) in PINS.items()}
        modules = load_sources(sources)
        transition, channel = modules['transition'], modules['channel']
        observed = copy.deepcopy(self.read_state())
        expected = copy.deepcopy(observed)
        if expected['runtimeTemplateSha256'] == transition.BEFORE:
            expected['runtimeTemplateSha256'] = transition.AFTER
            expected['revision'] += 1
        modules['new-state'].validate(expected, transition.ID, transition.AUTHORITY)
        transition.stopped(expected)
        def checked_guard():
            require(pwd.getpwnam('ecs-user') == account)
            require(guard())
            return True
        result = channel.run_worker(worker_command(sources), account.pw_uid, account.pw_gid,
                                    self.lock_fd, observed, checked_guard,
                                    lambda value: value == expected and self.read_state() == expected)
        require(result == expected)
        return True
