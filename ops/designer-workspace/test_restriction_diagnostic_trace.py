"""Pure subprocess doubles: no server, Docker, database or credential access."""
# ruff: noqa: PLW1510 - exercise unchanged forwarding of default subprocess arguments
import ast
import importlib.util
import json
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
SECRET = 'postgresql://private:DO_NOT_EMIT_THIS@private-host/database'


@pytest.fixture
def mod():
    spec = importlib.util.spec_from_file_location('diagnostic_trace', HERE / 'restriction-diagnostic-trace.py')
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


@pytest.fixture
def maintenance():
    return (HERE / 'output-review-maintenance.py').read_bytes().replace(b'\r\n', b'\n')


@pytest.fixture
def setup(mod, maintenance):
    events = []
    trace = mod.Trace(maintenance, events.append)
    argv = ['/usr/bin/python3', '-I', '-B', '-c', maintenance.decode(), 'check']
    return trace, events, argv


def receipt(**kwargs):
    return {'status': 'output-review-maintenance-refused', 'stage': 'credentials',
            'code': 'CREDENTIAL_FILE_PROTECTION', 'automaticRetry': False, **kwargs}


def fake(monkeypatch, argv, *, stdout=b'', stderr=b'', code=1, error=None):
    calls = []
    result = subprocess.CompletedProcess(argv, code, stdout, stderr)

    def run(*args, **kwargs):
        calls.append((args, kwargs))
        if error is not None:
            raise error
        return result

    monkeypatch.setattr(subprocess, 'run', run)
    return run, result, calls


def test_success_preserves_identity_arguments_and_emits_nothing(setup, monkeypatch):
    trace, events, argv = setup
    original, result, calls = fake(monkeypatch, argv, stdout=SECRET.encode(), code=0)
    kwargs = {'input': SECRET.encode(), 'env': {'PASSWORD': SECRET}, 'timeout': 20,
              'stdout': subprocess.PIPE, 'stderr': subprocess.DEVNULL}
    with trace.capture():
        assert subprocess.run(argv, **kwargs) is result
    assert subprocess.run is original and events == []
    assert calls == [((argv,), kwargs)] and trace.failed_phase is None


def test_failure_retains_only_sealed_public_receipt(setup, monkeypatch):
    trace, events, argv = setup
    public = receipt()
    output = json.dumps(public).encode()
    original, result, calls = fake(monkeypatch, argv, stdout=output, stderr=SECRET.encode(), code=7)
    with trace.phase('output-review-check'), trace.capture():
        assert subprocess.run(args=tuple(argv), input=SECRET, env={'PASSWORD': SECRET}) is result
    assert subprocess.run is original and len(calls) == 1
    assert events == [{'status': 'restriction-diagnostic-command-failed', 'phase': 'output-review-check',
        'command': 'output-review-check', 'returncode': 7, 'stdoutBytes': len(output),
        'stderrBytes': len(SECRET.encode()), 'code': 'COMMAND_FAILED', 'receipt': public}]
    assert trace.failed_phase == 'output-review-check'
    assert SECRET not in json.dumps(events) and maintenance_source_not_logged(argv, events)


def maintenance_source_not_logged(argv, events):
    return argv[4] not in json.dumps(events)


@pytest.mark.parametrize('change', ['different-source', 'install', 'extra-arg', 'different-interpreter',
                                  'different-flag', 'shell-string', 'empty', 'non-string'])
def test_receipt_requires_exact_program_digest_and_argv(setup, monkeypatch, change):
    trace, events, argv = setup
    if change == 'different-source':
        argv[4] += '\n'
    elif change == 'install':
        argv[-1] = 'install'
    elif change == 'extra-arg':
        argv.append('extra')
    elif change == 'different-interpreter':
        argv[0] = 'python3'
    elif change == 'different-flag':
        argv[1] = '-E'
    elif change == 'shell-string':
        argv = 'python -c ' + SECRET
    elif change == 'empty':
        argv = []
    elif change == 'non-string':
        argv = [SECRET, object()]
    _, result, _ = fake(monkeypatch, argv, stdout=json.dumps(receipt()).encode())
    with trace.capture():
        assert subprocess.run(argv) is result
    assert len(events) == 1 and 'receipt' not in events[0]
    assert events[0]['command'] != 'output-review-check'
    assert SECRET not in json.dumps(events)


def test_digest_is_checked_even_when_program_text_compares_equal(setup, monkeypatch):
    trace, events, argv = setup
    trace._digest = b'changed'
    fake(monkeypatch, argv, stdout=json.dumps(receipt()).encode())
    with trace.capture():
        subprocess.run(argv)
    assert 'receipt' not in events[0] and events[0]['command'] != 'output-review-check'


@pytest.mark.parametrize('raw', [
    b'', b'not-json', SECRET.encode(), b'\xff', b'null', b'[]', b'true', b'{}',
    json.dumps(receipt(secret=SECRET)).encode(),
    json.dumps(receipt(stage=SECRET)).encode(), json.dumps(receipt(code=SECRET)).encode(),
    json.dumps(receipt(code='MADE_UP_PUBLIC_LOOKING_CODE')).encode(),
    json.dumps(receipt(stage=['credentials'])).encode(),
    json.dumps(receipt(code=['CREDENTIAL_FILE_PROTECTION'])).encode(),
    json.dumps(receipt(automaticRetry=0)).encode(), json.dumps(receipt(automaticRetry=True)).encode(),
    json.dumps(receipt(status='output-review-schema-verified')).encode(),
    json.dumps({k: v for k, v in receipt().items() if k != 'automaticRetry'}).encode(),
    (json.dumps(receipt())[:-1] + ',"code":"CREDENTIAL_FILE_PROTECTION"}').encode(),
    (json.dumps(receipt()) + '\n' + SECRET).encode(),
    (' ' * 4096 + json.dumps(receipt())).encode(),
])
def test_receipt_unknown_malformed_ambiguous_and_extra_data_are_not_emitted(setup, monkeypatch, raw):
    trace, events, argv = setup
    fake(monkeypatch, argv, stdout=raw, stderr=SECRET.encode())
    with trace.capture():
        subprocess.run(argv)
    assert len(events) == 1 and 'receipt' not in events[0]
    assert SECRET not in json.dumps(events)


def test_whitelist_comes_from_all_actual_owned_literal_codes(mod, maintenance):
    trace = mod.Trace(maintenance, lambda _: None)
    tree = ast.parse(maintenance)
    expected = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            offset = {'require': 2, 'Refused': 1}.get(node.func.id)
            if offset is not None and len(node.args) > offset and isinstance(node.args[offset], ast.Constant):
                expected.add(node.args[offset].value)
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'OPERATOR_CODES' for t in node.targets):
            expected.update(ast.literal_eval(node.value.args[0]))
    assert trace._codes == expected
    assert {'CREDENTIAL_FILE_PROTECTION', 'BASELINE_SCHEMA_REQUIRED', 'DATABASE_UNAVAILABLE',
            'MAINTENANCE_CLEANUP_UNCONFIRMED', 'MAINTENANCE_REFUSED'} <= trace._codes
    for code in expected:
        assert trace._receipt(json.dumps(receipt(code=code)))['code'] == code


@pytest.mark.parametrize('error,code', [
    (subprocess.TimeoutExpired(SECRET, 20, output=SECRET.encode(), stderr=SECRET.encode()), 'COMMAND_TIMEOUT'),
    (subprocess.CalledProcessError(9, SECRET, output=SECRET.encode(), stderr=SECRET.encode()), 'COMMAND_FAILED'),
    (FileNotFoundError(SECRET), 'COMMAND_UNAVAILABLE'), (PermissionError(SECRET), 'COMMAND_OS_ERROR'),
    (ValueError(SECRET), 'DIAGNOSTIC_FAILED'), (RuntimeError('SECRET_UPPERCASE_TOKEN'), 'DIAGNOSTIC_FAILED'),
    (RuntimeError('AI_DEPLOY_COMMAND_FAILED'), 'AI_DEPLOY_COMMAND_FAILED'),
    (KeyboardInterrupt(SECRET), 'DIAGNOSTIC_INTERRUPTED'), (SystemExit(SECRET), 'DIAGNOSTIC_INTERRUPTED'),
])
def test_exceptions_are_reraised_unchanged_and_never_leak(setup, monkeypatch, error, code):
    trace, events, argv = setup
    original, _, calls = fake(monkeypatch, argv, error=error)
    with pytest.raises(type(error)) as caught, trace.capture():
        subprocess.run(argv, input=SECRET)
    assert caught.value is error and subprocess.run is original and len(calls) == 1
    assert len(events) == 1 and events[0]['code'] == code
    assert 'receipt' not in events[0] and SECRET not in json.dumps(events)


def test_called_process_error_can_preserve_exact_maintenance_receipt(setup, monkeypatch):
    trace, events, argv = setup
    error = subprocess.CalledProcessError(1, argv, output=json.dumps(receipt()).encode(), stderr=SECRET)
    fake(monkeypatch, argv, error=error)
    with pytest.raises(subprocess.CalledProcessError) as caught, trace.capture():
        subprocess.run(argv, check=True)
    assert caught.value is error and events[0]['receipt'] == receipt()
    assert SECRET not in json.dumps(events)


def test_dynamic_exception_name_and_string_are_never_observed(mod, setup, monkeypatch):
    trace, events, argv = setup

    def no_message(_):
        raise AssertionError('must not stringify')

    error = type('Secret_' + SECRET, (RuntimeError,), {'__str__': no_message})(SECRET)
    fake(monkeypatch, argv, error=error)
    with pytest.raises(type(error)) as caught, trace.capture():
        subprocess.run(argv)
    assert caught.value is error and mod.safe_code(error) == 'DIAGNOSTIC_FAILED'
    assert SECRET not in json.dumps(events)


def test_same_trace_nested_capture_restores_and_only_records_once(setup, monkeypatch):
    trace, events, argv = setup
    original, result, _ = fake(monkeypatch, argv)
    with trace.capture():
        outer = subprocess.run
        with trace.capture():
            assert subprocess.run(argv) is result
        assert subprocess.run is outer
        subprocess.run(argv)
    assert subprocess.run is original and len(events) == 2


def test_two_traces_nested_capture_restore_and_do_not_double_emit(mod, setup, maintenance, monkeypatch):
    trace, events, argv = setup
    inner_events = []
    inner = mod.Trace(maintenance, inner_events.append)
    original, _, _ = fake(monkeypatch, argv)
    with trace.capture():
        outer = subprocess.run
        with pytest.raises(ValueError, match='nested'), inner.capture():
            subprocess.run(argv)
            raise ValueError('nested')
        assert subprocess.run is outer
        subprocess.run(argv)
    assert subprocess.run is original and len(events) == len(inner_events) == 1


def test_phase_is_fixed_restored_and_preserves_deepest_failure(setup, monkeypatch):
    trace, events, argv = setup
    fake(monkeypatch, argv)
    trace.mark('check')
    with pytest.raises(ValueError), trace.phase('host-init'), trace.phase('host-context'), trace.capture():
        subprocess.run(argv)
        raise ValueError(SECRET)
    assert trace.failed_phase == 'host-context'
    with trace.capture():
        subprocess.run(argv)
    trace.mark(SECRET)
    with trace.capture(), trace.phase(SECRET):
        subprocess.run(argv)
    assert [e['phase'] for e in events] == ['host-context', 'check', 'other']
    assert trace.failed_phase == 'host-context' and SECRET not in json.dumps(events)


def test_semantic_failure_without_subprocess_preserves_deepest_phase(setup):
    trace, events, _ = setup
    error = ValueError(SECRET)
    with pytest.raises(ValueError) as caught, trace.phase('check'), trace.phase('schema-status'):
        raise error
    assert caught.value is error and events == [] and trace.failed_phase == 'schema-status'


@pytest.mark.parametrize('error', [None, ValueError(SECRET), KeyboardInterrupt(SECRET)])
def test_broken_output_sink_cannot_replace_command_result_or_error(mod, maintenance, monkeypatch, error):
    def broken(_):
        raise RuntimeError(SECRET)

    trace = mod.Trace(maintenance, broken)
    argv = ['/usr/bin/systemctl', 'is-active', SECRET]
    original, result, _ = fake(monkeypatch, argv, error=error)
    if error is None:
        with trace.capture():
            assert subprocess.run(argv) is result
    else:
        with pytest.raises(type(error)) as caught, trace.capture():
            subprocess.run(argv)
        assert caught.value is error
    assert subprocess.run is original


@pytest.mark.parametrize('argv,kind', [
    (['/usr/bin/systemctl', 'show', SECRET], 'systemctl-show'),
    (['/usr/bin/systemctl', 'is-active', SECRET], 'systemctl-is-active'),
    (['/usr/sbin/runuser', '-u', 'ecs-user', '--', '/usr/bin/python3', '-I', '-B', '-c', SECRET], 'public-release-reader'),
    (['/usr/bin/python3', '-I', '-B', '-c', SECRET], 'python-fixed-program'),
    (['/usr/bin/docker', '--config', SECRET, '--host', 'unix:///var/run/docker.sock', 'inspect', '--type', 'image', SECRET], 'docker-image-inspect'),
    (['/usr/bin/docker', 'inspect', '--type', 'container', SECRET], 'docker-container-inspect'),
    (['/usr/bin/docker', 'inspect', SECRET], 'docker-inspect'),
    (['/usr/bin/docker', 'image', 'inspect', SECRET], 'docker-image-inspect'),
    (['/usr/bin/docker', 'network', 'inspect', SECRET], 'docker-network-inspect'),
    (['/usr/bin/docker', 'exec', SECRET], 'docker-exec'),
    (['/usr/bin/docker', 'run', SECRET], 'docker-run'),
    (['/usr/bin/docker', 'container', 'ls', SECRET], 'docker-container-list'),
    (['/usr/bin/docker', 'stop', SECRET], 'docker-helper-cleanup'),
    (['/usr/bin/docker', 'rm', SECRET], 'docker-helper-cleanup'),
    (['/usr/bin/docker', 'create', SECRET], 'other'),
    (['/usr/bin/systemd-creds', 'decrypt', SECRET], 'other'),
])
def test_command_classes_never_include_dynamic_arguments(setup, monkeypatch, argv, kind):
    trace, events, _ = setup
    fake(monkeypatch, argv, stdout=SECRET.encode(), stderr=SECRET.encode())
    with trace.capture():
        subprocess.run(argv, input=SECRET, env={'PASSWORD': SECRET})
    assert events[0]['command'] == kind and SECRET not in json.dumps(events)


def test_source_is_never_executed(mod):
    source = b"OPERATOR_CODES = frozenset(('FIXED_CODE',))\nraise RuntimeError('MUST_NOT_RUN')\n"
    trace = mod.Trace(source, lambda _: None)
    assert trace._codes == {'FIXED_CODE'}


@pytest.mark.parametrize('source', [b'', b'x=1', b'OPERATOR_CODES = dangerous()',
                                  b"OPERATOR_CODES = frozenset(('secret:bad',))"])
def test_bad_source_rejected_before_capture(mod, source):
    original = subprocess.run
    with pytest.raises(ValueError):
        mod.Trace(source, lambda _: None)
    assert subprocess.run is original


@pytest.mark.parametrize('code', [
    'DIAGNOSTIC_APPLY_ALREADY_ATTEMPTED', 'DIAGNOSTIC_RUNTIME_FILES_CHANGED',
    'DIAGNOSTIC_OLD_ADMISSION_NOT_OPEN', 'DIAGNOSTIC_OLD_RUNTIME_NOT_READY',
    'DIAGNOSTIC_OLD_RUNTIME_MOUNT_CHANGED', 'DIAGNOSTIC_PREFLIGHT_INCOMPLETE',
    'DIAGNOSTIC_RUNTIME_CHANGED_DURING_CHECK', 'DIAGNOSTIC_INITIAL_CHECK_REFUSED',
])
def test_fixed_runner_failures_remain_distinguishable(mod, code):
    assert mod.safe_code(ValueError(code)) == code
