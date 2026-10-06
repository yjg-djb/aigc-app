"""Fixed current creation runtime: public-file, unit, state and stopped checks.

No schema changes or service starts. The sealed host must verify this tool and
common before loading it. This proves the candidate boundary, not every possible
host writer; volume containment and other-writer evidence remain mandatory.
"""
import hashlib
import json
from pathlib import Path, PurePosixPath
import types

ID = '34bcd68236c945dcaa6c181b1d505867'
ROOT = Path('/srv/ido-mobile-candidate-v1/creation-repair-20261004-v1')
MANIFEST = '6a8197ee5ffe86b9a425dbceee22da1bc205086dca739f948fb1c2906245f817'
TEMPLATE = '4cb1d0412351e957b7b6c5735eeb6d830d7c750271e98925fd000d8991f58f17'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
SOURCE = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
PINS = {
    'database': '96d59151cb7cb253f1c4d500dee44878ea3f3db7a4a8abd5579245f49b002259',
    'runtime-binding': '44edb95333fa7525dc9aa3b7bc1922a3c88ac11693de8c4050ecf56b5741fc9f',
    'unit-switch': '8274cf8be68c03525999f3c5a25a321ad6b0e29f45c38c9621aa797895f416ea',
    'host': 'b6d35bf16b67de035a85f57846c0d0fcc6995c26ded2682f70a30dfa5e0674be',
    'health': 'ab1741ccd5e137e36c482d6f285fff3d4f260ac558ff01bc374eca0e40ff3ae1',
    'proof-window': '72f2eb973c516f0cdba80dec67ee005e74167d7916bfa3aab313e7870b1f2144',
}
STATE_IMPORT = '''SPEC = importlib.util.spec_from_file_location("ido_state_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
'''


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_CURRENT_RUNTIME_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def module(name, raw, path, **injected):
    value = types.ModuleType('purchase_current_' + name)
    value.__file__ = str(path)
    value.__dict__.update(injected)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def algorithm(name):
    path = Path(__file__).parents[1] / 'mobile-candidate' / ('session-review-' + name + '.py')
    raw = path.read_bytes().replace(b'\r\n', b'\n')
    require(sha(raw) == PINS[name])
    return module(name, raw, path)


class CurrentRuntime:
    def __init__(self, common):
        require(common.ID == ID)
        self.C = common
        self.U, self.B, self.H = (algorithm(k) for k in ('unit-switch', 'runtime-binding', 'health'))
        self.U.BEFORE = self.U.AFTER = str(ROOT)
        self.U.AUTHORITY = self.H.AUTHORITY = AUTHORITY
        self.binding = self.B.RuntimeBinding(common, None, self.U)
        runtime, files = self.public_files()
        runtime_module = module('runtime', files['runtime/linux-runtime.py'], ROOT / 'runtime/linux-runtime.py')
        require(runtime_module.TEMPLATE_SHA256 == TEMPLATE)
        raw = files['runtime/linux-state.py'].decode()
        require(raw.count(STATE_IMPORT) == 1)
        state = module('state', raw.replace(STATE_IMPORT, ''), ROOT / 'runtime/linux-state.py', RUNTIME=runtime_module)
        host = algorithm('host')
        host.AUTHORITY = AUTHORITY
        # Reuse the bounded root/service-owner reader without inventing a second
        # candidate template or acquiring the supervisor's lock.
        self.reader = host.StateReader.__new__(host.StateReader)
        self.reader.states = {'before': state}
        self.gate = module('gate', files['runtime/linux-admission.py'], ROOT / 'runtime/linux-admission.py')
        require(self.gate.DIRECTORY == ROOT / 'admission')
        self.health = self.H.RuntimeHealth(common, self.binding, {'current': {**runtime, 'state': state}},
                                          self.reader.read, self.gate.verify)

    def public_files(self):
        raw = self.C.read(ROOT / 'ai-deployment-manifest.json')
        require(sha(raw) == MANIFEST)
        manifest = json.loads(raw)
        require(manifest['executionId'] == ID and manifest['destination'] == str(ROOT)
                and manifest['newTemplateSha256'] == TEMPLATE and manifest['workspaceDelivery']['sourceCommit'] == SOURCE
                and manifest['workspaceDelivery']['imageSources'] == {'api': SOURCE, 'agent': SOURCE}
                and manifest['schema'] == '0138_designer_order_intents' and len(manifest['files']) == 89)
        files = {}
        for name, pin in manifest['files'].items():
            relative = PurePosixPath(name)
            require(not relative.is_absolute() and relative.as_posix() == name
                    and '..' not in relative.parts and '\\' not in name and ':' not in name)
            content = self.C.read(ROOT / name)
            require(pin == {'bytes': len(content), 'sha256': sha(content)})
            files[name] = content
        require(sha(files['runtime/linux-runtime-template.json']) == TEMPLATE)
        require(self.C.read(ROOT / 'ai-deployment-manifest.json') == raw)
        return {'manifest': manifest, 'template': json.loads(files['runtime/linux-runtime-template.json'])}, files

    def configuration(self):
        self.public_files()
        require(self.binding.verify_effective_units('after') is True)
        # Hash a verified expected configuration, never adopt arbitrary live bytes.
        units = {unit: {**pins, 'runtime': sha(self.U.dropins(str(ROOT))[unit])}
                 for unit, pins in self.B.BASELINE.items()}
        return sha(json.dumps(dict(format='ido-purchase-current-configuration-v1',
            manifest=MANIFEST, template=TEMPLATE, authority=AUTHORITY, units=units),
            sort_keys=True, separators=(',', ':')).encode())

    def stopped(self):
        self.configuration()
        require(self.health.verify_all_stopped() is True)
        for unit in self.U.UNITS:
            raw = self.C.command(['/usr/bin/systemctl', 'show', unit,
                '--property=LoadState,ActiveState,SubState,Job,MainPID,ControlPID,Restart', '--all'], timeout=15, limit=4096)
            lines = raw.decode('ascii').splitlines()
            fields = dict(line.split('=', 1) for line in lines)
            require(len(fields) == len(lines) and set(fields) ==
                    {'LoadState', 'ActiveState', 'SubState', 'Job', 'MainPID', 'ControlPID', 'Restart'})
            require(fields['LoadState'] == 'loaded' and fields['Restart'] == 'no'
                    and (fields['ActiveState'], fields['SubState']) in (('inactive', 'dead'), ('failed', 'failed'))
                    and fields['Job'] == '' and fields['MainPID'] == fields['ControlPID'] == '0')
        require(self.health.verify_all_stopped() is True)
        return True

    def idle(self, guard):
        """Read the existing eight activity counts from the bound live database.

        Reuse the pinned read-only transaction, state/container binding and
        strict result decoder; historical review/renewal queries are excluded.
        This is a drain prerequisite, not proof that every writer is stopped.
        """
        require(callable(guard) and guard() is True)
        runtime, _ = self.public_files()
        database = algorithm('database')
        database.AUTHORITY = AUTHORITY
        class CurrentDatabase(database.Database):
            def __init__(bound):
                bound.C = self.C
                bound.runtimes = {'current': {**runtime, 'state': self.reader.states['before']}}
                bound.read_state, bound.guard = self.reader.read, guard
                bound.allowed = {database.IDLE_SQL: 'json'}
        require(CurrentDatabase().verify_idle(self.reader.read()) is True)
        require(guard() is True)
        return True

    def close_admission(self):
        self.configuration()
        if self.gate.verify() is True:
            (ROOT / 'admission/open.json').unlink()
            self.C.fsync_directory(ROOT / 'admission')
        require(self.gate.verify() is False)
        return True
