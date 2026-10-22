"""Sealed fixed-host R11 controller. Export supplies committed public modules only."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import types

PACK = None
COMMON_SHA = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'
NAMES = {
    'journal': 'posix_release_journal.py', 'actions': 'durable_action_log.py',
    'boundary': 'review11-database-containment.py', 'lifecycle': 'review11_database_lifecycle.py',
    'observation': 'maintenance-observation-transport.py', 'backup': 'maintenance-encrypted-backup.py',
    'runtime': 'runtime-retention-cutover.py', 'host': 'host-runtime-control.py',
    'controller': 'release-controller.py', 'preview': 'runtime-preview.py',
    'v4': 'process-observation-v4.py', 'live_binding': 'strict-live-database-binding.py',
}


def require(ok):
    if ok is not True:
        raise ValueError('REVIEW11_CONTROLLER_ENTRY_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def load(name, raw, path=None):
    result = types.ModuleType('review11_controller_' + name.replace('-', '_'))
    result.__file__ = str(path or Path('/sealed-review11-controller') / (name + '.py'))
    sys.modules[result.__name__] = result
    exec(compile(raw, result.__file__, 'exec'), result.__dict__)
    return result


def payload():
    require(type(PACK) is dict and set(PACK) == {'format', 'toolCommit', 'files', 'libraryNames'}
            and PACK['format'] == 'ido-review11-live-controller-v1'
            and type(PACK['toolCommit']) is str and re.fullmatch('[a-f0-9]{40}', PACK['toolCommit']) is not None)
    require(type(PACK['libraryNames']) is list and len(PACK['libraryNames']) == len(set(PACK['libraryNames']))
            and all(type(v) is str and v.startswith('library/') for v in PACK['libraryNames']))
    names = set(NAMES.values()) | {'derive-runtime.py', 'deployment-common.py'} | set(PACK['libraryNames'])
    require(type(PACK['files']) is dict and set(PACK['files']) == names)
    sources = {}
    for name, item in PACK['files'].items():
        require(type(item) is dict and set(item) == {'bytes', 'sha256', 'data', 'source'}
                and type(item['bytes']) is int and 0 < item['bytes'] <= 2 * 1024 * 1024
                and type(item['sha256']) is str and re.fullmatch('[a-f0-9]{64}', item['sha256']) is not None)
        raw = base64.b64decode(item['data'], validate=True)
        require(len(raw) == item['bytes'] and sha(raw) == item['sha256'])
        sources[name] = raw
    require(sha(sources['deployment-common.py']) == COMMON_SHA)
    return sources


class DailyFiles:
    """Daily maintenance does not depend on user uploads or build-job scratch files."""
    def __init__(self, common, runtime):
        from types import MappingProxyType
        self.C, self.runtime = common, runtime
        rows = []
        for key, root in (('before', runtime.BEFORE), ('after', runtime.AFTER)):
            manifest = common.read(Path(root) / runtime.MANIFEST, mode=0o444)
            require(sha(manifest) == runtime.PINS[key]['manifestSha256'])
            names = runtime.decode(manifest)['files']
            require(type(names) is dict and len(names) == 100)
            values = {runtime.MANIFEST: manifest}
            for name in names:
                runtime._safe_name(name)
                values[name] = common.read(Path(root) / name, mode=0o444)
            require(runtime.verify_tree_bytes(values, key) is True)
            rows.append(MappingProxyType(values))
        self.parent_files, self.expected_files = rows
        self.recheck()

    def recheck(self):
        for key, root, files in (('before', self.runtime.BEFORE, self.parent_files),
                                 ('after', self.runtime.AFTER, self.expected_files)):
            require(self.runtime.verify_tree_bytes(files, key) is True)
            for name, raw in files.items():
                require(self.C.read(Path(root) / name, mode=0o444) == raw)
        return True


def main(action):
    require(action in ('preflight-review11', 'switch-review11', 'retention-review11'))
    sources = payload()
    H = load('host', sources[NAMES['host']])
    H.target()
    # Keep the reviewed common algorithm, with the already established repair:
    # systemd ProtectSystem=strict makes /run readonly for the daily service.
    raw = sources['deployment-common.py']
    old = b"TemporaryDirectory(prefix='ido-ai-docker-', dir='/run')"
    require(raw.count(old) == 1)
    C = load('common', raw.replace(old, b"TemporaryDirectory(prefix='ido-ai-docker-', dir=PRIVATE)"),
             Path(H.BEFORE) / 'operations/deployment-common.py')
    require(sha(C.read(Path(H.BEFORE) / 'operations/deployment-common.py', mode=0o444)) == COMMON_SHA)
    entry = C.read(Path(__file__).absolute(), 8 * 1024 * 1024, mode=0o400)
    lease = H.DeploymentLease(C, wait_for_handoff=(action == 'retention-review11'))
    snapshot = controller = None
    try:
        modules = {key: load(key, sources[name]) for key, name in NAMES.items() if key != 'host'}
        runtime = modules['runtime']
        if action == 'retention-review11':
            prepared = DailyFiles(C, runtime)
        else:
            import pwd
            owner = pwd.getpwnam('ecs-user')
            require(owner.pw_uid > 0 and owner.pw_dir == '/home/ecs-user')
            snapshot = modules['preview'].Snapshot(owner.pw_uid)
            prepared = runtime.prepare(snapshot, sources['derive-runtime.py'])
        require(sha(prepared.parent_files['operations/deployment-common.py']) == COMMON_SHA)
        libraries = {name.removeprefix('library/'): sources[name] for name in PACK['libraryNames']}
        base = load('historical_selection', libraries['management/switch-management-login-runtime.py'])
        host = H.host_class(base)(C, prepared, libraries, lease)
        host.controller_entry_sha256 = sha(entry)
        host.controller_entry, host.runtime_component = entry, runtime
        host.db = modules['live_binding'].StrictDatabaseBinding(host)
        base_sources, _, _ = modules['observation'].load_v4(sources[NAMES['v4']])
        host.daily_catalog_guard = lambda: runtime.live_database_catalog(host, base_sources['base-v2.py'])
        if action == 'retention-review11':
            host.daily_completion_guard = lambda: modules['controller'].verify_completion(host, entry, modules)
            result = runtime.daily_run(host, entry)
        else:
            controller = modules['controller'].Controller(host, modules, sources[NAMES['v4']], entry)
            result = controller.preflight() if action == 'preflight-review11' else controller.run()
        require(type(result) is dict)
        result['controllerCommit'] = PACK['toolCommit']
        print(json.dumps(result, sort_keys=True, ensure_ascii=True), flush=True)
        return 0 if result.get('status') in ('creation-review11-controller-preflight-passed',
            'creation-review11-runtime-switched-retention-enabled', 'creation-review11-retention-complete') else 2
    finally:
        try:
            if controller is not None:
                controller.close()
        finally:
            try:
                if snapshot is not None:
                    snapshot.close()
            finally:
                lease.close()


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2)
        result_code = main(sys.argv[1])
    except BaseException as error:
        # No raw command output, row values, credentials or uncontrolled exception text.
        print(json.dumps({'status': 'creation-review11-controller-stopped',
            'code': 'REVIEW11_CONTROLLER_ENTRY_FAILED', 'errorClass': type(error).__name__,
            'automaticRetry': False, 'rolloutReady': False}), flush=True)
        result_code = 1
    raise SystemExit(result_code)
