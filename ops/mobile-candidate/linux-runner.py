"""Fixed-target Linux service entry: locked recovery, private input, supervision and signals."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import socket
import sys
import threading


def sibling(name):
    spec = importlib.util.spec_from_file_location("ido_runner_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


SUPERVISOR, RECOVERY = sibling("linux-supervisor"), sibling("linux-recovery")
CREDENTIALS, TLS, RELEASE = sibling("linux-credentials"), sibling("linux-tls"), sibling("linux-release")
STATE = RECOVERY.STATE


class RunnerError(Exception):
    """Only constant error categories cross the process boundary."""


def require(value, code):
    if not value: raise RunnerError(code)


def failure_detail(session):
    """Only closed-enum diagnostics survive cleanup; no child logs or frames."""
    codes = frozenset(('SUPERVISOR_START_FAILED', 'SUPERVISOR_HEALTH_TIMEOUT',
        'SUPERVISOR_START_TIMEOUT', 'SUPERVISOR_OPERATION_TIMEOUT', 'SUPERVISOR_CANCELLED',
        'SUPERVISOR_UNEXPECTED_FAILURE', 'DOCKER_RESOURCE_MISMATCH', 'START_FRAME_INVALID',
        'HEALTH_AGENT_NOT_READY', 'HEALTH_RELEASE_SCHEMA_MISMATCH', 'HEALTH_STATUS_INVALID',
        'HEALTH_API_CONTRACT_MISMATCH', 'HEALTH_API_NOT_READY'))
    detail = {'lastStartedRole': None, 'failureCode': None}
    if session is None:
        return detail
    for event in session.report.get('events', []):
        if event.get('event') == 'startup-input-sent' and event.get('role') in (
                'edge', 'app-db', 'identity-db', 'identity', 'agent', 'api'):
            detail['lastStartedRole'] = event['role']
        elif event.get('event') == 'failure':
            detail['failureCode'] = event.get('code') if event.get('code') in codes else 'UNCLASSIFIED_FAILURE'
    return detail


class Notifier:
    def __init__(self):
        target = os.environ.get("NOTIFY_SOCKET", "")
        require(isinstance(target, str) and 1 < len(target.encode()) <= 107 and target[0] in ("/", "@")
                and all(ord(character) >= 32 for character in target), "RUNNER_NOTIFY_SOCKET_INVALID")
        self.target = "\0" + target[1:] if target.startswith("@") else target

    def send(self, event):
        require(event in ("READY=1", "WATCHDOG=1", "STOPPING=1"), "RUNNER_NOTIFY_EVENT_INVALID")
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as connection:
                connection.settimeout(1)
                require(connection.sendto(event.encode("ascii"), self.target) == len(event), "RUNNER_NOTIFY_FAILED")
        except (OSError, ValueError):
            raise RunnerError("RUNNER_NOTIFY_FAILED") from None


def recover_owned(identifier, pin, *, journal_factory=STATE.Journal, recovery_factory=RECOVERY.Recovery):
    journal = journal_factory(identifier, pin)
    try:
        if journal.snapshot is None:
            return {"status": "no-recorded-resources", "stopConfirmed": True, "deploymentReady": False}
        return recovery_factory(journal).run()
    finally:
        journal.close()


def run_owned(identifier, pin, stop, *, journal_factory=STATE.Journal, recovery_factory=RECOVERY.Recovery,
              credential_reader=CREDENTIALS.read_credentials, tls_reader=TLS.read_tls,
              release_reader=RELEASE.verify_release_inputs, session_factory=SUPERVISOR.Session,
              notifier_factory=Notifier):
    """Service library. CLI target checks are separate from dependency-injected tests."""
    STATE.RUNTIME.identifier(identifier); STATE.RUNTIME.digest(pin)
    journal, session, notifier = None, None, None
    materials, errors, ready = [], [], False
    diagnostic = failure_detail(None)
    cleanup, cancelled_operation = False, False
    phase = "lock"
    try:
        journal = journal_factory(identifier, pin)
        if journal.snapshot is None: journal.prepare()
        snapshot = journal.snapshot
        cleanup = snapshot["pending"] is None and not snapshot["resources"]["container"] and not snapshot["resources"]["network"]
        if snapshot["pending"] is not None or snapshot["resources"]["container"] or snapshot["resources"]["network"] or snapshot["status"] not in ("prepared", "stopped"):
            phase = "recovery"
            cleanup = False
            recovery = recovery_factory(journal).run()
            cleanup = recovery["stopConfirmed"]
            require(cleanup, "RUNNER_RECOVERY_UNCONFIRMED")
        if not stop.is_set():
            # Validate notification setup before any private input or new resources.
            phase = "notification"; notifier = notifier_factory()
            phase = "runtime-input"; credentials = credential_reader(identifier); materials.append(credentials)
            phase = "tls-input"; tls = tls_reader(identifier, pin); materials.append(tls)
            phase = "public-release"; release = release_reader(identifier, pin); materials.append(release)
            phase = "startup"
            session = session_factory(identifier, pin, credentials, tls, release, journal=journal, cancelled=stop.is_set)
            cleanup = False
            require(session.start()["status"] == "ready", "RUNNER_START_NOT_READY")
            if not stop.is_set():
                notifier.send("READY=1"); ready = True
                phase = "health"
                while not stop.wait(10):
                    session.check()
                    notifier.send("WATCHDOG=1")
    except Exception:
        # Child errors and private input are never included in logs or error strings.
        errors.append(phase)
        diagnostic = failure_detail(session)
        if session is not None and stop.is_set() and phase in ("startup", "health"):
            failures = [event.get("code") for event in session.report.get("events", []) if event.get("event") == "failure"]
            cancelled_operation = bool(failures) and failures[-1] == "SUPERVISOR_CANCELLED"
    finally:
        if notifier is not None:
            try: notifier.send("STOPPING=1")
            except Exception: errors.append("stopping-notification")
        if session is not None:
            try: cleanup = session.close()["stopConfirmed"]
            except Exception: cleanup = False; errors.append("session-cleanup")
        for material in reversed(materials):
            try: material.close()
            except Exception: cleanup = False; errors.append("material-cleanup")
        if journal is not None:
            try: journal.close()
            except Exception: cleanup = False; errors.append("lock-close")
    # A requested stop during startup is successful only after cleanup is confirmed.
    cancelled_cleanly = cancelled_operation and cleanup and all(item in ("startup", "health") for item in errors)
    success = cleanup and (not errors or cancelled_cleanly)
    return {"status": "stopped" if success else "runner-failed", "executionId": identifier,
            "readyWasAnnounced": ready, "stopRequested": stop.is_set(), "stopConfirmed": cleanup,
            "errors": list(errors), "diagnostic": diagnostic,
            "automaticInProcessRetry": False, "deploymentReady": False}


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "credentialsRead": False, "stateWritten": False, "servicesStarted": False}))
        return 0
    require(len(args) == 3 and args[0] in ("--run", "--recover"), "RUNNER_INVOCATION_INVALID")
    STATE.RUNTIME.identifier(args[1]); STATE.RUNTIME.digest(args[2])
    require(CREDENTIALS.target_matches(), "RUNNER_TARGET_MISMATCH")
    if args[0] == "--recover":
        result = recover_owned(args[1], args[2]); print(json.dumps(result))
        return 0 if result["stopConfirmed"] else 1
    stop = threading.Event()
    previous = {number: signal.getsignal(number) for number in (signal.SIGTERM, signal.SIGINT)}
    try:
        for number in previous: signal.signal(number, lambda _number, _frame: stop.set())
        result = run_owned(args[1], args[2], stop); print(json.dumps(result))
        return 0 if result["status"] == "stopped" else 1
    finally:
        for number, handler in previous.items(): signal.signal(number, handler)


if __name__ == "__main__":
    try: sys.exit(main())
    except Exception:
        print(json.dumps({"status": "runner-failed", "code": "RUNNER_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
