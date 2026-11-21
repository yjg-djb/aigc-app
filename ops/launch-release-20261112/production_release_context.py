"""Same-process assembly of prepared bytes, original lease and maintenance prefix.

No deployment CLI or receipt import. The sealed caller supplies freshly built
bytes and a live source/image verifier. Installation is exclusive, never resume
or overwrite. A partial directory remains for inspection with admission closed.
"""
import copy
from contextlib import contextmanager
import threading
import importlib.util
import json
import os
from pathlib import Path
import socket
import stat
import sys
import time
import uuid

import deployment_lease as L
import maintenance_journal as M
import old_runtime_resources as V
import core_control_sources as K
import full_host_controls as F
import host_unit_control as H
import production_maintenance_prefix as P
import root_template_handoff as T

COMMON_SHA = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'


def require(ok, code):
    M.require(ok, 'RELEASE_CONTEXT_' + code)


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D = module('production_staged_derive', 'staged-runtime-derive.py')
O = V.load_owner()


class ProgressContract:
    """Pinned original writer's current record contract, NOT a history proof.

    The original Progress.set merges fields, increments revision and atomically
    replaces canonical JSON plus newline. It never stores an event/hash chain.
    Private-file ownership, original flock and immutable-byte checks are owned
    by deployment_lease; current runtime provenance is checked separately.
    """
    def __init__(self, common_raw):
        require(type(common_raw) is bytes and M.sha(common_raw) == COMMON_SHA,
                'ORIGINAL_WRITER_SOURCE')

    def __call__(self, raw):
        require(type(raw) is bytes and 0 < len(raw) <= L.LIMIT, 'PROGRESS_SIZE')
        value = json.loads(raw, object_pairs_hook=L._unique,
            parse_constant=lambda _: (_ for _ in ()).throw(ValueError('RELEASE_CONTEXT_PROGRESS_NONFINITE')))
        require(type(value) is dict and raw == M.canonical(value) + b'\n', 'PROGRESS_CANONICAL')
        require(value.get('format') == 'ido-ai-deployment-progress-v1'
                and value.get('executionId') == L.EXECUTION
                and value.get('manifestSha256') == L.MANIFEST
                and value.get('phase') == 'opened'
                and type(value.get('revision')) is int and value['revision'] > 0,
                'PROGRESS_SCOPE')
        return True


class FreshRuntime:
    """Root-owned, no-follow, fsynced fresh tree. No replacement or cleanup API.

    The internal constructor accepts an isolated root for Linux tests. Production
    assembly below uses only the fixed staged destination. File hashes come from
    same-process derivation, never from a saved observation result.
    """
    def __init__(self, target, files, guard, *, admission=True):
        require(sys.platform == 'linux' and os.getuid() == os.geteuid() == 0
                and os.getgid() == os.getegid() == 0, 'INSTALL_ROOT')
        require(type(target) is Path or isinstance(target, Path), 'INSTALL_PATH')
        require(target.is_absolute() and '..' not in target.parts and callable(guard), 'INSTALL_PATH')
        require(type(files) is dict and 0 < len(files) <= 300, 'INSTALL_MEMBERS')
        self.target, self.files, self.guard = target, dict(files), guard
        self.dirs, self.created, self.closed = [], False, False
        self.identities = {}
        self.pid = os.getpid()
        for name, raw in self.files.items():
            require(type(name) is str and name and not name.startswith('/') and '\\' not in name
                    and ':' not in name and all(p not in ('', '.', '..') for p in name.split('/'))
                    and type(raw) is bytes and len(raw) <= 8_000_000, 'INSTALL_FILE')
            require(not (name == 'admission' or name.startswith('admission/')), 'INSTALL_ADMISSION')
        require(type(admission) is bool, 'INSTALL_ADMISSION_OPTION')
        self.members = {'admission'} if admission else set()
        for name in files:
            self.members.update(str(p).replace('\\', '/') for p in Path(name).parents if str(p) != '.')
        require(not (set(files) & self.members), 'INSTALL_COLLISION')
        try:
            require(guard() is True, 'INSTALL_GUARD')
            self._open_parent()
            os.mkdir(target.name, 0o755, dir_fd=self.dirs[-1][0])
            self.created = True
            self._append(target.name, self.dirs[-1][0], public=True)
            os.fsync(self.dirs[-2][0])
            root = self.dirs[-1][0]
            handles = {'.': root}
            for relative in sorted(self.members, key=lambda x: (len(x.split('/')), x)):
                parent, name = relative.rsplit('/', 1) if '/' in relative else ('.', relative)
                os.mkdir(name, 0o755, dir_fd=handles[parent])
                handles[relative] = self._append(name, handles[parent], public=True)
                os.fsync(handles[parent])
            for name, raw in sorted(self.files.items()):
                parent, leaf = name.rsplit('/', 1) if '/' in name else ('.', name)
                fd = os.open(leaf, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                             0o400, dir_fd=handles[parent])
                try:
                    offset = 0
                    while offset < len(raw):
                        count = os.write(fd, raw[offset:]); require(count > 0, 'INSTALL_SHORT_WRITE'); offset += count
                    os.fchmod(fd, 0o444); os.fsync(fd)
                    self.identities[name] = M.file_identity(os.fstat(fd))
                finally:
                    os.close(fd)
                os.fsync(handles[parent])
            self.root_fd, self.handles = root, handles
            self.verify(closed_admission=True)
        except BaseException:
            self.close()
            raise

    def _append(self, name, parent=None, *, public=False):
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent)
        try:
            if public: os.fchmod(fd, 0o755)
            meta = os.fstat(fd)
            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == meta.st_gid == 0
                    and not meta.st_mode & 0o022, 'INSTALL_DIRECTORY')
            self.dirs.append((fd, parent, name, M.identity(meta)))
            return fd
        except BaseException:
            os.close(fd); raise

    def _open_parent(self):
        parent = self._append('/')
        for name in self.target.parts[1:-1]: parent = self._append(name, parent)

    def verify(self, *, closed_admission=False):
        require(not self.closed and self.pid == os.getpid(), 'INSTALL_HANDLE')
        require(self.guard() is True, 'INSTALL_GUARD')
        for fd, parent, name, identity in self.dirs:
            require(M.identity(os.fstat(fd)) == identity == M.identity(os.stat(name, dir_fd=parent, follow_symlinks=False)),
                    'INSTALL_DIRECTORY_CHANGED')
        for relative, fd in self.handles.items():
            prefix = '' if relative == '.' else relative + '/'
            expected = {p[len(prefix):].split('/')[0] for p in set(self.files) | self.members
                        if p.startswith(prefix) and p != relative}
            actual = set(os.listdir(fd))
            if relative == 'admission' and not closed_admission:
                # RuntimeInputs validates the only permitted mutable record.
                require(actual <= {'open.json'}, 'INSTALL_ADMISSION_MEMBERS')
            else: require(actual == expected, 'INSTALL_TREE_CHANGED')
        for name, raw in self.files.items():
            parent, leaf = name.rsplit('/', 1) if '/' in name else ('.', name)
            fd = os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=self.handles[parent])
            try:
                meta = os.fstat(fd)
                require(stat.S_ISREG(meta.st_mode) and meta.st_uid == meta.st_gid == 0 and meta.st_nlink == 1
                        and stat.S_IMODE(meta.st_mode) == 0o444 and M.file_identity(meta) == self.identities[name],
                        'INSTALL_FILE_CHANGED')
                with os.fdopen(fd, 'rb', closefd=False) as stream: observed = stream.read(len(raw) + 1)
                require(observed == raw and M.file_identity(os.fstat(fd)) == self.identities[name]
                        == M.file_identity(os.stat(leaf, dir_fd=self.handles[parent], follow_symlinks=False)), 'INSTALL_FILE_CHANGED')
            finally: os.close(fd)
        return True

    def close(self):
        if self.closed: return
        self.closed = True
        for fd, _, _, _ in reversed(self.dirs): os.close(fd)
        self.dirs = []


class ReleaseContext:
    """Holds the original lease through cutover; caller owns its final lifecycle.

    Closing handles is not rollback, service cleanup, or a release completion.
    The final root controller must supply its guardian before dispatching prefix.
    """
    def _validation_bindings(self):
        return (self.lease, self.install, self.newer,
                getattr(self, 'journal', None), getattr(self, 'entry_install', None))

    def _verify_sources(self):
        self.lease.assert_held(); self.install.verify(); self.newer.recheck(); return True

    def _validation_boundary(self, scope):
        require(scope['pid'] == os.getpid() and scope['thread'] == threading.get_ident(),
                'READONLY_VALIDATION_OWNER')
        require(all(a is b for a, b in zip(scope['bindings'], self._validation_bindings())),
                'READONLY_VALIDATION_BINDINGS')
        self.lease.assert_held()

    def verify(self):
        scope = getattr(self, '_readonly_validation', None)
        if scope is None: return self._verify_sources()
        try:
            require(not scope['failed'], 'READONLY_VALIDATION_FAILED')
            self._validation_boundary(scope)
            return True
        except BaseException:
            scope['failed'] = True
            raise

    @contextmanager
    def readonly_validation(self):
        """Bracket a sealed guard or pure run request, never a write or dispatch.

        Nested source-tree checks share this call's entry/exit scans. Lease,
        process/thread and object bindings are still checked on every verify;
        journal, expiry, gate, peer and unit-state checks are not coalesced.
        No success survives the outer guard's return, failure, or next request.
        """
        with self.lease.readonly_sources():
            scope = getattr(self, '_readonly_validation', None)
            outer = scope is None
            if outer:
                scope = dict(pid=os.getpid(), thread=threading.get_ident(),
                             bindings=self._validation_bindings(), failed=False)
                self._verify_sources(); self._validation_boundary(scope)
                self._readonly_validation = scope
            try:
                require(self._readonly_validation is scope and not scope['failed'],
                        'READONLY_VALIDATION_FAILED')
                self._validation_boundary(scope)
                yield
                require(self._readonly_validation is scope and not scope['failed'],
                        'READONLY_VALIDATION_FAILED')
                self._validation_boundary(scope)
            except BaseException:
                scope['failed'] = True
                raise
            finally:
                if outer:
                    self._readonly_validation = None
                    self._validation_boundary(scope)
                    self._verify_sources()
                    self._validation_boundary(scope)

    def close(self):
        for name in ('backup_custody', 'journal_recovery', 'entry_install', 'journal', 'install', 'lease'):
            value = getattr(self, name, None)
            if value is not None: value.close()


def assemble(B, proof, prepared_files, prepared_pins, staged_modules, module_pins, verify_prepared, *, operation=None, retained=None):
    """Fixed-host factory called by the enclosing sealed preparation/controller.

    verify_prepared rechecks that run's sealed input sources, exact image IDs and
    builder outcomes. No file/JSON flag can replace this live callback. Creating
    this context installs bytes and a fresh intent, but does not dispatch prefix.
    """
    require(sys.platform == 'linux' and os.getuid() == os.geteuid() == 0
            and os.getgid() == os.getegid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'FIXED_HOST')
    require(type(proof) is F.FullProof and callable(verify_prepared), 'SEALED_INPUTS')
    def source_guard():
        require(verify_prepared() is True, 'PREPARED_SOURCE'); proof.verify_sources(); return True
    source_guard()
    controller = H.read(Path(K.CONTROLLER))
    require(M.sha(controller) == proof.core.report['maintenanceSha256']
            == proof.sources[K.CONTROLLER], 'ORIGINAL_CONTROLLER')
    _, _, _, unified, _ = B.nested_chain(controller)
    _, payload = unified.payload()
    common_raw = payload['deployment-common.py']; contract = ProgressContract(common_raw)
    common = B.module('production_original_common', common_raw, L.PRIVATE / 'authenticated-common.py')
    progress = H.read(L.PRIVATE / 'progress.json'); contract(progress)
    context = ReleaseContext()
    try:
        context.lease = L.acquire_verified(common, source_guard, contract, M.sha(progress))
        operation = str(uuid.uuid4()) if operation is None else operation
        require(type(operation) is str and str(uuid.UUID(operation))==operation, 'OPERATION_ID')
        files = D.derive(dict(prepared_files), dict(prepared_pins), staged_modules, module_pins,
                         authority=K.AUTHORITY, operation=operation)
        staged_plan = D.decode(files[D.PLAN])
        require(staged_plan['baselineManifestSha256'] == proof.core.report['manifestSha256']
                and staged_plan['baselineTemplateSha256'] == proof.core.report['templateSha256'], 'BASELINE_BINDING')
        pins = dict(manifest=M.sha(files[D.MANIFEST]), template=M.sha(files[D.TEMPLATE]))
        cold = None
        if retained is not None:
            from retained_0148 import Handoff
            if type(retained) is not Handoff:
                from stopped_predecessor import StoppedHandoff
                require(type(retained) is StoppedHandoff,'PREDECESSOR_AUTHORITY')
                cold = retained
                retained.inspect_directories()
                retired = O.RuntimeInputs(D.AFTER, cold.prior_plan['toManifestSha256'], cold.prior_plan['toTemplateSha256'])
                retired.recheck()
                require(retired.modules['linux-admission'].verify() is False, 'PREDECESSOR_ADMISSION_OPEN')
                succession = cold.succession_binding(operation, pins)
            retained.retire_directories(operation,context.lease)
            context.retained_handoff = retained
        context.install = FreshRuntime(Path(D.AFTER), files, context.lease.assert_held)
        context.older = O.RuntimeInputs(K.ROOT, proof.core.report['manifestSha256'], proof.core.report['templateSha256'])
        context.newer = O.RuntimeInputs(D.AFTER, pins['manifest'], pins['template'])
        plan = dict(format='ido-launch0149-maintenance-plan-v2', executionId=K.ID,
            operationId=operation, sourceCommit=M.SOURCE, authoritySha256=K.AUTHORITY,
            fromManifestSha256=context.older.pins['manifest'], fromTemplateSha256=context.older.pins['template'],
            toManifestSha256=pins['manifest'], toTemplateSha256=pins['template'],
            progressSha256=context.lease.expected_sha256, progressRevision=context.lease.revision,
            triggerInventorySha256=M.sha(proof.inventory_raw),
            handoffBindingSha256=M.sha(M.canonical(T.binding(context.older, context.newer, K.ID, K.AUTHORITY))),
            expiresAt=int(time.time()) + 14400, recoveryMode='stop-only-no-replay')
        if cold is not None:
            require(cold.succession_binding(operation, pins) == succession, 'PREDECESSOR_CHANGED')
            plan.update(format=M.COLD_PLAN, historicalManifestSha256=context.older.pins['manifest'],
                        historicalTemplateSha256=context.older.pins['template'],
                        fromManifestSha256=succession['fromManifestSha256'],
                        fromTemplateSha256=succession['runtimeTemplateSha256'],
                        predecessorOperationId=cold.operation, predecessorRevision=succession['revision'],
                        predecessorCapsuleSha256=succession['predecessorCapsuleSha256'],
                        predecessorStateSha256=succession['fromStateSha256'],
                        handoffBindingSha256=M.sha(M.canonical(succession)))
        expected = copy.deepcopy(plan)
        def authenticate_plan(value):
            require(value == expected, 'PLAN_CHANGED'); return context.verify()
        context.journal = M.MaintenanceJournal.create(context.lease, plan, authenticate_plan,
                                                     lambda *_: context.verify())
        context.prefix = P.from_host(context.journal, proof, context.verify, cold=cold)
        context.verify()
        return context
    except BaseException:
        context.close()
        raise


if __name__ == '__main__': raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
