"""Redacted observation of the fixed check; never authorizes or changes a command.

Use capture in one diagnostic thread. Nested captures are supported; only the
innermost capture observes a subprocess. No command output is retained, except a
strict failure receipt from the exact sealed maintenance check program.
"""
import ast
import contextlib
import contextvars
import hashlib
import json
import subprocess

PHASES = frozenset(('unscoped', 'other', 'check', 'host-init', 'host-context',
    'verify-delivery', 'public-release-inputs', 'health', 'live-database', 'live-review',
    'schema-status', 'output-review-check', 'startup-tls', 'verify-images', 'close'))
MAINTENANCE_STAGES = frozenset(('host', 'credentials', 'network', 'database', 'image',
    'container', 'cleanup', 'operator', 'create', 'arguments', 'maintenance', 'input',
    'baseline-before', 'baseline-after'))
SAFE_CODES = frozenset(('AI_DEPLOY_COMMAND_FAILED', 'AI_DEPLOY_COMMAND_OUTPUT_LIMIT',
    'AI_DEPLOY_WRONG_HOST', 'AI_DEPLOY_WRONG_USER', 'AI_DEPLOY_FILE_CHANGED',
    'AI_DEPLOY_UNSAFE_FILE', 'AI_DEPLOY_UNSAFE_DIRECTORY', 'AI_DEPLOY_LOCK_UNSAFE',
    'AI_DEPLOY_PROGRESS_MISMATCH', 'AI_DEPLOY_PROGRESS_FIELDS',
    'AI_DEPLOY_RESOURCE_NOT_UNIQUE', 'AI_DEPLOY_TRANSIENT_ARGUMENTS',
    'AI_DEPLOY_TRANSIENT_OWNERSHIP_MISMATCH', 'AI_DEPLOY_TRANSIENT_STOP_UNCONFIRMED',
    'INSTALLED_TOOL_CHANGED', 'REPAIR_SCOPE_MISMATCH', 'FLOW_OPERATION_ALREADY_EXISTS',
    'RESTRICTION_MAINTENANCE_PROOF', 'RESTRICTION_RUNTIME_CHANGED',
    'RESTRICTION_WORKSPACE_REQUIRED', 'RESTRICTION_SCHEMA_CHANGED',
    'RESTRICTION_PREFLIGHT_INCOMPLETE', 'RESTRICTION_SCOPE_CHANGED',
    'RESUME_STARTUP_TLS_CHANGED', 'RESUME_BUILT_IMAGE_CHANGED',
    'STARTUP_TLS_PROOF_INVALID', 'OPERATOR_INTERRUPTED',
    'DIAGNOSTIC_APPLY_ALREADY_ATTEMPTED', 'DIAGNOSTIC_RUNTIME_FILES_CHANGED',
    'DIAGNOSTIC_OLD_ADMISSION_NOT_OPEN', 'DIAGNOSTIC_OLD_RUNTIME_NOT_READY',
    'DIAGNOSTIC_OLD_RUNTIME_MOUNT_CHANGED', 'DIAGNOSTIC_PREFLIGHT_INCOMPLETE',
    'DIAGNOSTIC_RUNTIME_CHANGED_DURING_CHECK', 'DIAGNOSTIC_INITIAL_CHECK_REFUSED'))
_ACTIVE = contextvars.ContextVar('restriction_diagnostic_capture', default=None)


def safe_code(error):
    """No dynamic exception type names, message formatting, paths or raw errors."""
    if isinstance(error, subprocess.TimeoutExpired):
        return 'COMMAND_TIMEOUT'
    if isinstance(error, subprocess.CalledProcessError):
        return 'COMMAND_FAILED'
    if isinstance(error, FileNotFoundError):
        return 'COMMAND_UNAVAILABLE'
    if isinstance(error, OSError):
        return 'COMMAND_OS_ERROR'
    if isinstance(error, (KeyboardInterrupt, SystemExit)):
        return 'DIAGNOSTIC_INTERRUPTED'
    if isinstance(error, Exception) and type(error.args) is tuple and len(error.args) == 1:
        value = error.args[0]
        if type(value) is str and value in SAFE_CODES:
            return value
    return 'DIAGNOSTIC_FAILED'


def _source_codes(source):
    """Read literal owned codes without importing or executing the source."""
    tree = ast.parse(source)
    codes = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'OPERATOR_CODES'
                                               for t in node.targets):
            value = node.value
            if not (isinstance(value, ast.Call) and isinstance(value.func, ast.Name)
                    and value.func.id == 'frozenset' and len(value.args) == 1 and not value.keywords):
                raise ValueError('DIAGNOSTIC_MAINTENANCE_SOURCE')
            codes.update(ast.literal_eval(value.args[0]))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            offset = {'require': 2, 'Refused': 1}.get(node.func.id)
            if offset is not None and len(node.args) > offset:
                value = node.args[offset]
                if isinstance(value, ast.Constant) and type(value.value) is str:
                    codes.add(value.value)
    if not codes or any(type(c) is not str or not 1 <= len(c) <= 96
                        or any(k not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for k in c) for c in codes):
        raise ValueError('DIAGNOSTIC_MAINTENANCE_SOURCE')
    return frozenset(codes)


def _size(value):
    if type(value) is bytes:
        return len(value)
    if type(value) is str:
        return len(value.encode('utf-8', errors='replace'))
    return None


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('DUPLICATE_RECEIPT_FIELD')
        result[key] = value
    return result


class Trace:
    def __init__(self, maintenance, emit):
        if type(maintenance) is not bytes or not 0 < len(maintenance) <= 262144 or not callable(emit):
            raise ValueError('DIAGNOSTIC_MAINTENANCE_SOURCE')
        self._source = maintenance.decode('utf-8')
        self._digest = hashlib.sha256(maintenance).digest()
        self._codes = _source_codes(self._source)
        self._emit = emit
        self._phase = contextvars.ContextVar('restriction_diagnostic_phase', default='unscoped')
        self.failed_phase = None

    def mark(self, name):
        self._phase.set(name if type(name) is str and name in PHASES else 'other')

    @contextlib.contextmanager
    def phase(self, name):
        token = self._phase.set(name if type(name) is str and name in PHASES else 'other')
        try:
            yield self
        except BaseException:
            if self.failed_phase is None:
                self.failed_phase = self._phase.get()
            raise
        finally:
            self._phase.reset(token)

    def _maintenance(self, argv):
        return (argv == ['/usr/bin/python3', '-I', '-B', '-c', self._source, 'check']
                and hashlib.sha256(argv[4].encode('utf-8')).digest() == self._digest)

    def _kind(self, argv):
        if self._maintenance(argv):
            return 'output-review-check'
        if argv[:2] == ['/usr/bin/systemctl', 'show']:
            return 'systemctl-show'
        if argv[:2] == ['/usr/bin/systemctl', 'is-active']:
            return 'systemctl-is-active'
        if argv[:6] == ['/usr/sbin/runuser', '-u', 'ecs-user', '--', '/usr/bin/python3', '-I']:
            return 'public-release-reader'
        if argv[:4] == ['/usr/bin/python3', '-I', '-B', '-c']:
            return 'python-fixed-program'
        if argv[:1] != ['/usr/bin/docker']:
            return 'other'
        args, i = argv[1:], 0
        while i + 1 < len(args) and args[i] in ('--config', '--host'):
            i += 2
        args = args[i:]
        if args[:1] == ['inspect']:
            if args[1:3] == ['--type', 'image']:
                return 'docker-image-inspect'
            if args[1:3] == ['--type', 'container']:
                return 'docker-container-inspect'
            return 'docker-inspect'
        if args[:2] == ['image', 'inspect']:
            return 'docker-image-inspect'
        if args[:2] == ['network', 'inspect']:
            return 'docker-network-inspect'
        if args[:1] == ['exec']:
            return 'docker-exec'
        if args[:1] == ['run']:
            return 'docker-run'
        if args[:2] == ['container', 'ls']:
            return 'docker-container-list'
        if args[:1] in (['stop'], ['rm']):
            return 'docker-helper-cleanup'
        return 'other'

    def _receipt(self, raw):
        if type(raw) not in (bytes, str) or not 0 < (_size(raw) or 0) <= 4096:
            return None
        try:
            if type(raw) is bytes:
                raw = raw.decode('utf-8')
            value = json.loads(raw, object_pairs_hook=_unique_object)
            if (type(value) is dict and set(value) == {'status', 'stage', 'code', 'automaticRetry'}
                    and value['status'] == 'output-review-maintenance-refused'
                    and type(value['stage']) is str and value['stage'] in MAINTENANCE_STAGES
                    and type(value['code']) is str and value['code'] in self._codes
                    and value['automaticRetry'] is False):
                return {k: value[k] for k in ('status', 'stage', 'code', 'automaticRetry')}
        except (UnicodeError, ValueError, TypeError, RecursionError):
            pass
        return None

    def _record(self, positional, kwargs, result=None, error=None):
        # Observability must not replace a real command failure (or its result),
        # including when an output sink is unavailable or a result is malformed.
        try:
            argv = positional[0] if positional else kwargs.get('args')
            argv = list(argv) if type(argv) in (tuple, list) and all(type(v) is str for v in argv) else []
            value = result if error is None else error
            rc = getattr(value, 'returncode', None)
            stdout, stderr = getattr(value, 'stdout', None), getattr(value, 'stderr', None)
            phase = self._phase.get()
            if self.failed_phase is None:
                self.failed_phase = phase
            event = {'status': 'restriction-diagnostic-command-failed', 'phase': phase,
                'command': self._kind(argv), 'returncode': rc if type(rc) is int else None,
                'stdoutBytes': _size(stdout), 'stderrBytes': _size(stderr),
                'code': safe_code(error) if error is not None else 'COMMAND_FAILED'}
            receipt = self._receipt(stdout) if self._maintenance(argv) else None
            if receipt is not None:
                event['receipt'] = receipt
            self._emit(event)
        except BaseException:  # noqa: BLE001, S110 - observation alone must never alter command semantics
            pass

    @contextlib.contextmanager
    def capture(self):
        previous = subprocess.run

        def wrapped(*args, **kwargs):
            if _ACTIVE.get() is not wrapped:
                return previous(*args, **kwargs)
            try:
                result = previous(*args, **kwargs)
            except BaseException as error:
                self._record(args, kwargs, error=error)
                raise
            if result.returncode != 0:
                self._record(args, kwargs, result=result)
            return result

        token = _ACTIVE.set(wrapped)
        subprocess.run = wrapped
        try:
            yield self
        finally:
            subprocess.run = previous
            _ACTIVE.reset(token)
