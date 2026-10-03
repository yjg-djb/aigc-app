"""Run only the unchanged staged preflight, with private-output-safe tracing."""
import functools
import json
from pathlib import Path

MANIFEST = 'aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9'
TEMPLATE = '9588a33bfd6431a49fffbd73c7ea584e5f6672ef985b7670859af76aa34094e0'
PHASES = {
    '__init__': 'host-init', 'check': 'check', 'verify_delivery': 'verify-delivery',
    'verify_release_inputs': 'public-release-inputs', 'live_database': 'live-database',
    'live_review': 'live-review', 'theme_health': 'health',
    'output_review_operation': 'output-review-check', 'verify_startup_tls': 'startup-tls',
    'close': 'close',
}


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def emit(value):
    print(json.dumps(value, sort_keys=True), flush=True)


def instrument(control, trace):
    original_module = control.module

    def traced(function, phase):
        @functools.wraps(function)
        def call(*args, **kwargs):
            with trace.phase(phase):
                return function(*args, **kwargs)
        return call

    def module(name, raw, path):
        value = original_module(name, raw, path)
        if path.name == 'maintenance-host-entry.py':
            value.context = traced(value.context, 'host-context')
        if path.name == 'rollout-switch.py':
            original_class = value.host_class

            def host_class(*args, **kwargs):
                parent = original_class(*args, **kwargs)
                methods = {name: traced(getattr(parent, name), phase)
                           for name, phase in PHASES.items() if hasattr(parent, name)}
                return type('DiagnosticHost', (parent,), methods)
            value.host_class = host_class
        return value

    control.module = module


def snapshot(common, trust, derive):
    folder = trust.PRIVATE / derive.OPERATION
    require(not folder.exists() and not folder.is_symlink(), 'DIAGNOSTIC_APPLY_ALREADY_ATTEMPTED')
    pins = ((Path(derive.BEFORE) / 'ai-deployment-manifest.json', derive.PARENT),
            (Path(derive.BEFORE) / 'runtime/linux-runtime-template.json', derive.OLD_TEMPLATE),
            (Path(derive.AFTER) / 'ai-deployment-manifest.json', MANIFEST),
            (Path(derive.AFTER) / 'runtime/linux-runtime-template.json', TEMPLATE))
    for path, digest in pins:
        require(common.sha(common.read(path)) == digest, 'DIAGNOSTIC_RUNTIME_FILES_CHANGED')
    gate = common.read(Path(derive.BEFORE) / 'admission/open.json', mode=0o444)
    require(gate == common.canonical({'executionId': derive.ID, 'format': 'ido-ai-admission-v1',
                                     'open': True}) + b'\n', 'DIAGNOSTIC_OLD_ADMISSION_NOT_OPEN')
    # Rechecking hashes/pins is useful only when the actual containers still use
    # that release. Keep full inspect data private and return only identity tuples.
    state = {}
    images = {**derive.OLD_IMAGES, 'app-db': common.POSTGRES}
    for role, image in images.items():
        value = common.inspect('container', 'ido-mobile-candidate-v1-' + derive.ID + '-' + role)
        labels = value['Config']['Labels']
        require(value['Image'] == image and value['State']['Running'] is True
                and value['State']['OOMKilled'] is False
                and labels.get('io.ido.mobile-candidate-deployment') == derive.ID
                and labels.get('io.ido.mobile-candidate-role') == role, 'DIAGNOSTIC_OLD_RUNTIME_NOT_READY')
        if role != 'app-db':
            target = '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'
            name = 'api-start.mjs' if role == 'api' else 'agent-start.py'
            require(any(m['Source'] == str(Path(derive.BEFORE) / 'release' / derive.ID / name)
                        and m['Destination'] == target for m in value['Mounts']),
                    'DIAGNOSTIC_OLD_RUNTIME_MOUNT_CHANGED')
        state[role] = (value['Id'], value['State']['StartedAt'], value['RestartCount'])
    return state


def diagnose(parts):
    # The activation entrypoint is deliberately never called. The exact sealed
    # preflight composition remains intact, including every original refusal.
    from_module = {}
    import types
    for name in ('activation.py', 'diagnostic-trace.py'):
        value = types.ModuleType(name.replace('.', '_'))
        value.__file__ = '/verified-memory/' + name
        exec(compile(parts[name], value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed owned source
        from_module[name] = value
    activation, tracing = from_module['activation.py'], from_module['diagnostic-trace.py']
    activation.PROOFS = parts['expected-proofs.py']
    common = activation.module(parts['common.py'], 'diagnostic_common')
    common.target()
    control, trust, derive = activation.controller(parts, common)
    trace = tracing.Trace(parts['output-review-maintenance.py'], emit)
    instrument(control, trace)
    error, after_error = None, None
    with trace.capture():
        before = snapshot(common, trust, derive)
        try:
            with trace.phase('check'):
                trust.verify_trust(common)
                activation.read_images(parts, common, derive)
                result = control.run('check', None)
                require(all(result.get(k) is True for k in
                            ('restartTlsVerified', 'cachedImagesVerified', 'preservedSchemasVerified')),
                        'DIAGNOSTIC_PREFLIGHT_INCOMPLETE')
                activation.validate_plan(result['scope'], derive, trust,
                                         {'manifest': MANIFEST, 'template': TEMPLATE},
                                         parts['output-review-maintenance.py'])
        except BaseException as failure:  # noqa: BLE001 - report only fixed public codes
            error = failure
        try:
            require(snapshot(common, trust, derive) == before, 'DIAGNOSTIC_RUNTIME_CHANGED_DURING_CHECK')
        except BaseException as failure:  # noqa: BLE001 - never claim unchanged when unverified
            after_error = failure
    report = {
        'status': 'restriction-diagnostic-complete',
        'preflightPassed': error is None, 'oldRuntimeUnchanged': after_error is None,
        'admissionOpenVerified': after_error is None,
        'databaseWrites': 0, 'servicesRestarted': 0, 'runtimeSwitched': False,
        'serverImageBuilds': 0, 'mobileBuilds': 0, 'paidCalls': 0,
        'automaticRetry': False, 'preserveEvidence': True,
    }
    if error is not None:
        report['code'] = tracing.safe_code(error)
        report['failedPhase'] = trace.failed_phase or 'check'
    if after_error is not None:
        report['stateCheckCode'] = tracing.safe_code(after_error)
    return report


def main(parts):
    try:
        result = diagnose(parts)
        emit(result)
        return 0 if result['preflightPassed'] and result['oldRuntimeUnchanged'] else 1
    except BaseException:  # noqa: BLE001 - no exception text outside the fixed trace
        emit({'status': 'restriction-diagnostic-stopped', 'code': 'DIAGNOSTIC_INITIAL_CHECK_REFUSED',
              'automaticRetry': False, 'preserveEvidence': True})
        return 1
