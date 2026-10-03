"""Continue the already staged release after correcting inherited-image-label verification."""
import hashlib
import json
import types

CODES = frozenset(('RESTRICTION_RESUME_PREFLIGHT_INCOMPLETE', 'RESTRICTION_RESUME_RUNTIME_CHANGED',
                   'RESTRICTION_RESUME_NOT_LIVE', 'RESTRICTION_RESUME_POSTCHECK_INCOMPLETE'))


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def module(parts, name):
    value = types.ModuleType(name.replace('.', '_'))
    value.__file__ = '/verified-memory/' + name
    exec(compile(parts[name], value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed owned delivery
    return value


def emit(value):
    print(json.dumps(value, sort_keys=True), flush=True)


def make_trace(tracing, maintenance, output):
    class ResumeTrace(tracing.Trace):
        # Identical redaction for the exact check/install programs. Observation
        # never invokes either operation or changes their return semantics.
        def _maintenance(self, argv):
            if len(argv) == 6 and argv[-1] == 'install':
                return super()._maintenance([*argv[:-1], 'check'])
            return super()._maintenance(argv)

        def _kind(self, argv):
            if self._maintenance(argv) and argv[-1] == 'install':
                return 'output-review-install'
            return super()._kind(argv)

    return ResumeTrace(maintenance, output)


def run(parts, state):
    activation = module(parts, 'activation.py')
    tracing = module(parts, 'diagnostic-trace.py')
    diagnostic = module(parts, 'diagnostic.py')
    activation.PROOFS = parts['expected-proofs.py']
    common = activation.module(parts['common.py'], 'restriction_resume_common')
    common.target()
    control, trust, derive = activation.controller(parts, common)
    trace = make_trace(tracing, parts['output-review-maintenance.py'], emit)
    diagnostic.instrument(control, trace)
    with trace.capture():
        # Includes absence of the existing operation directory. Never rename the
        # operation, remove evidence, restage files, or resume a consumed apply.
        state['phase'] = 'verify-existing-stage'
        before = diagnostic.snapshot(common, trust, derive)
        trust.verify_trust(common)
        activation.read_images(parts, common, derive)
        state['phase'] = 'preflight'
        with trace.phase('check'):
            checked = control.run('check', None)
            require(all(checked.get(k) is True for k in
                        ('restartTlsVerified', 'cachedImagesVerified', 'preservedSchemasVerified')),
                    'RESTRICTION_RESUME_PREFLIGHT_INCOMPLETE')
            plan = checked['scope']
            activation.validate_plan(plan, derive, trust,
                {'manifest': diagnostic.MANIFEST, 'template': diagnostic.TEMPLATE},
                parts['output-review-maintenance.py'])
        state['phase'] = 'recheck-old-runtime'
        require(diagnostic.snapshot(common, trust, derive) == before, 'RESTRICTION_RESUME_RUNTIME_CHANGED')
        consent = activation.sha(activation.canonical(plan))
        emit({'status': 'restriction-resume-preflight-passed',
              'scopeSha256': consent, 'maintenanceSha256': plan['maintenanceSha256'],
              'oldRuntimeUnchanged': True, 'restartTlsVerified': True,
              'cachedImagesVerified': True, 'preservedSchemasVerified': True,
              'databaseWrites': 0, 'serverImageBuilds': 0, 'paidCalls': 0, 'mobileBuilds': 0})
        state['phase'] = 'apply'
        state['applyAttempted'] = True
        # Original apply rechecks under its lease, backs up, installs the additive
        # schema before stopping, and permits one old-runtime recovery on failure.
        result = control.run('apply', consent)
        emit(result)
        require(activation.canonical(result) == activation.canonical({
            'status': 'restriction-live', 'outputReviewEnabled': True,
            'savedWorkRetentionEnabled': True, 'admissionOpen': True,
            'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
            'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0,
            'deviceAccepted': False}), 'RESTRICTION_RESUME_NOT_LIVE')
        state['phase'] = 'verify-live'
        postcheck = activation.verify_live(parts, common, trust, derive, plan)
        require(activation.canonical(postcheck) == activation.canonical({
            'status': 'restriction-live-readonly-verified', 'outputReviewEnabled': True,
            'preservedSchemasVerified': True, 'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
            'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}),
            'RESTRICTION_RESUME_POSTCHECK_INCOMPLETE')
    return {**result, 'status': 'restriction-simplification-live',
        'operation': derive.OPERATION, 'sourceCommit': derive.SOURCE,
        'runtimeManifest': plan['afterManifest'], 'policyVersion': '2026-10-03-v7',
        'maintenanceSha256': hashlib.sha256(parts['output-review-maintenance.py']).hexdigest(),
        'scopeSha256': consent, 'postcheck': postcheck, 'serverImageBuilds': 0,
        'paidCalls': 0, 'mobileBuilds': 0, 'historicalTasksRecovered': 0, 'deviceAccepted': False}


def main(parts):
    state = {'phase': 'prepare', 'applyAttempted': False}
    try:
        emit(run(parts, state))
        return 0
    except BaseException as error:  # noqa: BLE001 - only fixed failure codes
        code = 'RESTRICTION_RESUME_FAILED'
        if isinstance(error, Exception) and len(error.args) == 1 and type(error.args[0]) is str and error.args[0] in CODES:
            code = error.args[0]
        else:
            try:
                code = module(parts, 'diagnostic-trace.py').safe_code(error)
            except BaseException:  # noqa: BLE001 - preserve the original failure without exposing private text
                code = 'RESTRICTION_RESUME_ERROR_REDACTED'
        emit({'status': 'restriction-resume-not-completed', **state, 'code': code,
              'automaticRetry': False, 'preserveEvidence': True})
        return 1
