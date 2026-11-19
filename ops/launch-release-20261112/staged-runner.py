"""Local staged-owner integration library; standalone activation remains disabled.

A trusted sealed controller must implement the external run/stop guards. A JSON
observation or a caller supplied success flag is not that implementation.
"""
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import sys
import threading
import time
import uuid

ID = '34bcd68236c945dcaa6c181b1d505867'
SOURCE = '5b8f22741c25ff07b4ed0a75aa5667d47695ba01'
ROOT = '/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1'
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
PLAN = 'runtime/staged-plan.json'
CREDENTIALS = {name: '/etc/ido-mobile-candidate-v1/' + name + '.cred' for name in ('runtime', 'tls', 'ai')}
STARTUP_SECONDS = 180
WATCHDOG_SECONDS = 300


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def load_owner():
    spec = importlib.util.spec_from_file_location('sealed_staged_owner', Path(__file__).with_name('staged-owner.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def valid_hash(value):
    return type(value) is str and re.fullmatch('[a-f0-9]{64}', value) is not None


def validate_plan(plan, pins, directory):
    require(type(plan) is dict and set(plan) == {'format', 'executionId', 'operationId', 'authoritySha256',
        'sourceCommit', 'runtimeDirectory', 'runtimeTemplateSha256', 'parentManifestSha256',
        'baselineManifestSha256', 'baselineTemplateSha256', 'credentialPaths', 'startupTimeoutSeconds',
        'maintenanceWindowSeconds', 'externalControlImplemented', 'promotionImplemented'}, 'STAGED_RUNNER_PLAN')
    require(plan['format'] == 'ido-launch0149-staged-plan-v1' and plan['executionId'] == ID
        and plan['sourceCommit'] == SOURCE and plan['runtimeDirectory'] == ROOT == str(directory)
        and plan['runtimeTemplateSha256'] == pins['template'], 'STAGED_RUNNER_PLAN_BINDING')
    require(type(plan['operationId']) is str and str(uuid.UUID(plan['operationId'])) == plan['operationId'], 'STAGED_RUNNER_OPERATION')
    require(all(valid_hash(plan[key]) for key in ('authoritySha256', 'runtimeTemplateSha256', 'parentManifestSha256',
        'baselineManifestSha256', 'baselineTemplateSha256')), 'STAGED_RUNNER_PLAN_HASH')
    require(plan['credentialPaths'] == CREDENTIALS and type(plan['startupTimeoutSeconds']) is int
        and plan['startupTimeoutSeconds'] == STARTUP_SECONDS and type(plan['maintenanceWindowSeconds']) is int
        and plan['maintenanceWindowSeconds'] == 14400 and plan['externalControlImplemented'] is False
        and plan['promotionImplemented'] is False, 'STAGED_RUNNER_PLAN_SCOPE')
    return plan


class Notifier:
    """No READY event exists: Type=exec active does not mean DB or app readiness."""
    def __init__(self):
        target = os.environ.get('NOTIFY_SOCKET', '')
        require(type(target) is str and 1 < len(target.encode()) <= 107 and target[0] in ('/', '@')
                and all(ord(c) >= 32 for c in target), 'STAGED_NOTIFY_SOCKET')
        require(os.environ.get('WATCHDOG_USEC') == str(WATCHDOG_SECONDS * 1000000)
                and os.environ.get('WATCHDOG_PID', str(os.getpid())) == str(os.getpid()), 'STAGED_WATCHDOG_BINDING')
        self.target = '\0' + target[1:] if target.startswith('@') else target

    def send(self, event):
        require(event in ('WATCHDOG=1', 'STOPPING=1'), 'STAGED_NOTIFY_EVENT')
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as channel:
            channel.settimeout(1)
            require(channel.sendto(event.encode('ascii'), self.target) == len(event), 'STAGED_NOTIFY_FAILED')


def prepare_inputs(manifest_sha256, plan_sha256):
    """Pins belong to a trusted controller's sealed selection, not host observations."""
    O = load_owner()
    root = Path(__file__).resolve().parent.parent
    require(str(root) == ROOT and valid_hash(manifest_sha256) and valid_hash(plan_sha256), 'STAGED_RUNNER_SELECTION')
    # The root-owned selected plan is public. RuntimeInputs rechecks the entire tree.
    raw = O.RuntimeInputs.read(type('PlanReader', (), {'root': root})(), PLAN)
    require(O.hashlib.sha256(raw).hexdigest() == plan_sha256, 'STAGED_RUNNER_PLAN_DIGEST')
    plan = json.loads(raw)
    inputs = O.RuntimeInputs(root, manifest_sha256, plan['runtimeTemplateSha256'])
    require(inputs.files[PLAN] == raw and O.P.canonical(plan) == raw, 'STAGED_RUNNER_PLAN_ENCODING')
    validate_plan(plan, inputs.pins, root)
    return O, inputs, plan


def stopped(state, template):
    return (state is not None and state['runtimeTemplateSha256'] == template and state['status'] == 'stopped'
        and state['pending'] is None and state['resources']['container'] == {} and state['resources']['network'] == {}
        and state['resources']['volume'] == {role: 'ido-mobile-candidate-v1-' + ID + '-' + role for role in ('app-db', 'identity-db')})


def result(status, *, database=False, attachments=True, errors=(), requested=False, owner_operation_failed=None):
    return dict(status=status, databaseStopConfirmed=database, attachmentsClosed=attachments,
        stopConfirmed=database and attachments, outcomeUnknown=not (database and attachments), errors=list(errors),
        stopRequested=requested, runnerFailed=status not in ('staged-runner-stopped', 'staged-recovery-stopped'),
        ownerOperationFailed=owner_operation_failed, automaticInProcessRetry=False,
        systemdIntegrationVerified=False, externalControlImplemented=False, servicesReady=False,
        admissionOpen=False, promotionImplemented=False, deploymentReady=False)


def run_owned(O, inputs, plan, stop, *, external_guard, notifier_factory=Notifier, journal_factory=None, owner_factory=None,
              maintenance=None):
    """Tests may substitute adapters; only a trusted controller can supply guards.

    guard('run', fresh_state) must prove the ongoing maintenance lease, stopped
    writers and time window. guard('stop', fresh_state) proves owned cleanup and
    must remain usable after lease/window loss. Neither guard is implemented here.
    """
    require(callable(external_guard), 'STAGED_RUNNER_EXTERNAL_GUARD_REQUIRED')
    require(maintenance is None or callable(maintenance), 'STAGED_RUNNER_MAINTENANCE_CALLBACK')
    validate_plan(plan, inputs.pins, inputs.root)
    journal, owner, notifier = None, None, None
    phase, errors, operation_failed = 'inputs', [], None
    database, attachments, observed = False, True, None
    try:
        inputs.recheck()
        phase = 'owner-lock'
        factory = journal_factory or inputs.modules['linux-state'].Journal
        journal = factory(ID, plan['authoritySha256'])
        require(stopped(journal.snapshot, inputs.pins['template']), 'STAGED_RUNNER_HANDOFF_REQUIRED')
        phase = 'external-run-guard'
        require(external_guard('run', journal.snapshot) is True, 'STAGED_RUNNER_EXTERNAL_GUARD')
        phase = 'notification'
        notifier = notifier_factory()  # Validate before credentials or new resources.

        def operation_guard(action):
            return external_guard(action, journal.snapshot)

        def checked(_public):
            nonlocal phase
            phase = 'verified-health-callback'
            # The owner selects maintenance authority or the accepted runtime
            # grant. Never reapply the expired maintenance lease after handoff.
            if getattr(owner, 'activation', None) is not None and owner.activation.runtime is not None:
                owner.activation.runtime.guard()
            else:
                require(external_guard('run', journal.snapshot) is True, 'STAGED_RUNNER_EXTERNAL_GUARD')
            notifier.send('WATCHDOG=1')
            phase = 'supervision'

        phase = 'owner-construction'
        factory = owner_factory or O.DbOnlyOwner
        owner = factory(inputs, journal, plan['operationId'], O.P.digest(plan),
            window_seconds=plan['maintenanceWindowSeconds'], startup_timeout=plan['startupTimeoutSeconds'],
            lifecycle_callback=checked, operation_guard=operation_guard, promotion_health_callback=checked)
        phase = 'supervision'
        observed = owner.serve(stop) if maintenance is None else owner.serve(stop, maintenance=maintenance)
        database, attachments = observed['databaseStopConfirmed'], observed['attachmentsClosed']
        operation_failed = observed['operationFailed']
        if observed['status'] != 'staged-owner-stopped': errors.append('owner-supervision')
    except Exception:
        errors.append(phase)
    finally:
        if notifier is not None:
            try: notifier.send('STOPPING=1')
            except Exception: errors.append('stopping-notification')
        if owner is not None:
            try:
                owner.close()
                database = database or bool(owner.phase.value and owner.phase.value['phase'] == 'stopped') or stopped(journal.snapshot, inputs.pins['template'])
                attachments = not owner.attachments
            except Exception as error:
                database = database or getattr(error, 'databaseStopConfirmed', False)
                attachments = not owner.attachments
                errors.append('owner-cleanup')
        elif journal is not None:
            try:
                require(external_guard('stop', journal.snapshot) is True, 'STAGED_RUNNER_STOP_GUARD')
                database = stopped(journal.snapshot, inputs.pins['template'])
            except Exception: errors.append('pre-start-stop-classification')
        if journal is not None:
            try: journal.close()
            except Exception: errors.append('owner-lock-close')
    answer = result('staged-runner-stopped' if database and attachments and not errors else 'staged-runner-failed',
        database=database, attachments=attachments, errors=errors, requested=stop.is_set(), owner_operation_failed=operation_failed)
    answer.update(ownerReport=observed, watchdogReadinessMeaning='last-complete-db-health-check-only',
        applicationReadyAnnounced=False, startupTimeoutSeconds=STARTUP_SECONDS,
        hardWallClockDeadlineVerified=False,
        startupDeadlineScope='Docker-and-stdin-use-remaining-budget;filesystem-and-process-scheduling-have-no-proven-wall-clock-bound')
    return answer


def recover_owned(O, inputs, plan, *, external_guard, journal_factory=None, owner_factory=None):
    """Idempotent stop-only path for both ExecStopPost and OnFailure dependencies."""
    require(callable(external_guard), 'STAGED_RUNNER_EXTERNAL_GUARD_REQUIRED')
    validate_plan(plan, inputs.pins, inputs.root)
    journal, owner = None, None
    errors, database, attachments, phase_abandoned = [], False, True, False
    try:
        inputs.recheck()
        factory = journal_factory or inputs.modules['linux-state'].Journal
        journal = factory(ID, plan['authoritySha256'])
        require(external_guard('stop', journal.snapshot) is True, 'STAGED_RUNNER_STOP_GUARD')
        store = O.P.PhaseStore(journal, plan['operationId'], O.P.digest(plan))
        if store.value is None or store.value['phase'] == 'claimed':
            require(stopped(journal.snapshot, inputs.pins['template']), 'STAGED_RECOVERY_UNRECORDED_RESOURCES')
            database, phase_abandoned = True, store.value is not None
        else:
            if store.value['phase'] == 'services-ready':
                gate = inputs.modules['linux-admission']
                deadline = time.monotonic() + 30
                while gate.verify():
                    require(time.monotonic() < deadline, 'STAGED_RECOVERY_ADMISSION_STILL_OPEN')
                    require(external_guard('stop', journal.snapshot) is True, 'STAGED_RUNNER_STOP_GUARD')
                    time.sleep(.2)
            factory = owner_factory or O.DbOnlyOwner
            owner = factory(inputs, journal, plan['operationId'], O.P.digest(plan),
                operation_guard=lambda action: external_guard('stop', journal.snapshot))
            report = owner.stop()
            database, attachments = report['databaseStopConfirmed'], report['attachmentsClosed']
    except Exception as error:
        database = database or getattr(error, 'databaseStopConfirmed', False)
        errors.append('owned-recovery')
    finally:
        if owner is not None:
            try: owner.close()
            except Exception as error:
                database = database or getattr(error, 'databaseStopConfirmed', False)
                errors.append('recovery-close')
            attachments = not owner.attachments
        if journal is not None:
            try: journal.close()
            except Exception: errors.append('owner-lock-close')
    answer = result('staged-recovery-stopped' if database and attachments and not errors else 'staged-recovery-failed',
                    database=database, attachments=attachments, errors=errors)
    answer.update(startDispatched=False, credentialsRead=False, phaseClaimAbandoned=phase_abandoned)
    return answer


def main():
    # The real controller lease, stopped-template handoff and unit selection are
    # not implemented. No command line option or JSON bit can bypass this gate.
    print(json.dumps(result('staged-entry-refused', errors=['STAGED_EXTERNAL_CONTROL_GATE_NOT_IMPLEMENTED'])))
    return 1


if __name__ == '__main__':
    sys.exit(main())
