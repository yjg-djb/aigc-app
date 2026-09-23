"""Runner ordering, notification, cancellation and fixed service-definition contracts."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import socket
import sys
import tempfile
import threading
import types
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]


def module(path, name):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value); return value


R = module("ops/mobile-candidate/linux-runner.py", "runner_under_test")
SERVICE = module("ops/mobile-candidate/linux-service.py", "service_under_test")
DU = module("tests/ops/test_mobile_candidate_linux_state.py", "state_test_fixtures")
ID, PIN = "a" * 32, "b" * 64


class RunnerContracts(unittest.TestCase):
    def setUp(self):
        self.events = []; self.journal = DU.MemoryJournal()
        self.journal.close = lambda: self.events.append("lock-close")
        self.notifier = types.SimpleNamespace(send=lambda value: self.events.append(value))
        self.session = mock.Mock()
        self.session.start.return_value = {"status": "ready"}
        self.session.close.return_value = {"stopConfirmed": True}
        self.session.report = {"events": []}
        self.stop = mock.Mock(); self.stop.is_set.return_value = False; self.stop.wait.side_effect = [False, True]
        self.materials = [types.SimpleNamespace(close=mock.Mock()) for _ in range(3)]
        def reader(index, name):
            def call(*args): self.events.append(name); return self.materials[index]
            return call
        self.kwargs = {"journal_factory": lambda *args: self.journal,
            "recovery_factory": mock.Mock(), "credential_reader": reader(0, "runtime"),
            "tls_reader": reader(1, "tls"), "release_reader": reader(2, "release"),
            "session_factory": lambda *args, **kwargs: self.session, "notifier_factory": lambda: self.notifier}
    def run_case(self): return R.run_owned(ID, PIN, self.stop, **self.kwargs)

    def test_ready_only_after_start_then_health_watchdog_and_cleanup(self):
        self.session.start.side_effect = lambda: (self.events.append("start") or {"status": "ready"})
        self.session.check.side_effect = lambda: self.events.append("check")
        result = self.run_case(); self.assertEqual(result["status"], "stopped")
        self.assertEqual(self.events, ["runtime", "tls", "release", "start", "READY=1", "check", "WATCHDOG=1", "STOPPING=1", "lock-close"])
        self.session.close.assert_called_once()
        for material in self.materials: material.close.assert_called_once()

    def test_old_resource_recovery_precedes_private_reads(self):
        self.journal.begin("network", "edge")
        def recover():
            self.events.append("recover"); self.journal.absent_pending("network", "edge"); self.journal.status("stopped")
            return {"stopConfirmed": True}
        self.kwargs["recovery_factory"].return_value.run.side_effect = recover
        self.assertEqual(self.run_case()["status"], "stopped")
        self.assertEqual(self.events[:2], ["recover", "runtime"])

    def test_recovery_failure_never_reads_credentials_or_claims_stopped(self):
        self.journal.begin("network", "edge"); self.kwargs["recovery_factory"].return_value.run.side_effect = OSError("PRIVATE_ERROR")
        result = self.run_case(); self.assertFalse(result["stopConfirmed"])
        self.assertEqual(self.events, ["lock-close"]); self.assertEqual(result["errors"], ["recovery"])
        self.assertNotIn("PRIVATE_ERROR", json.dumps(result))

    def test_busy_or_invalid_state_never_claims_stop_confirmed(self):
        self.kwargs["journal_factory"] = mock.Mock(side_effect=R.STATE.StateError("STATE_OWNER_BUSY"))
        result = self.run_case(); self.assertFalse(result["stopConfirmed"]); self.assertFalse(self.events)

    def test_early_stop_skips_credentials_and_new_resources(self):
        self.stop.is_set.return_value = True
        result = self.run_case(); self.assertEqual(result["status"], "stopped"); self.assertTrue(result["stopConfirmed"])
        self.assertEqual(self.events, ["lock-close"]); self.session.start.assert_not_called()

    def test_private_input_failure_closes_prior_material_and_lock(self):
        self.kwargs["tls_reader"] = mock.Mock(side_effect=ValueError("PRIVATE_ERROR"))
        result = self.run_case(); self.assertEqual(result["errors"], ["tls-input"])
        self.assertEqual(result["status"], "runner-failed"); self.materials[0].close.assert_called_once()
        self.session.start.assert_not_called(); self.assertEqual(self.events[-1], "lock-close")

    def test_notify_setup_failure_precedes_private_input(self):
        self.kwargs["notifier_factory"] = mock.Mock(side_effect=R.RunnerError("RUNNER_NOTIFY_SOCKET_INVALID"))
        result = self.run_case(); self.assertEqual(result["errors"], ["notification"]); self.assertEqual(self.events, ["lock-close"])

    def test_failed_start_never_announces_ready_and_stops_resources(self):
        self.session.start.side_effect = RuntimeError("private child output")
        result = self.run_case(); self.assertFalse(result["readyWasAnnounced"])
        self.assertEqual(result["status"], "runner-failed"); self.assertNotIn("READY=1", self.events); self.session.close.assert_called_once()

    def test_health_failure_has_no_in_process_restart(self):
        self.session.check.side_effect = RuntimeError("PRIVATE_ERROR")
        result = self.run_case(); self.assertEqual(result["errors"], ["health"])
        self.session.start.assert_called_once(); self.session.close.assert_called_once(); self.assertNotIn("WATCHDOG=1", self.events)

    def test_failure_preserves_bounded_stage_before_cleanup_without_private_output(self):
        self.session.report = {'events': [
            {'event': 'startup-input-sent', 'role': 'agent', 'private': 'private-child-output'},
            {'event': 'failure', 'code': 'HEALTH_AGENT_NOT_READY'}]}
        self.session.start.side_effect = RuntimeError('private-child-output')
        self.session.close.side_effect = lambda: setattr(self.session, 'report', {'events': []}) or {'stopConfirmed': True}
        result = self.run_case()
        self.assertEqual(result['diagnostic'], {'lastStartedRole': 'agent', 'failureCode': 'HEALTH_AGENT_NOT_READY'})
        self.assertNotIn('private-child-output', json.dumps(result))
        self.session.start.assert_called_once()

    def test_unknown_diagnostic_strings_are_never_emitted(self):
        self.session.report = {'events': [{'event': 'startup-input-sent', 'role': 'PRIVATE_ROLE'},
            {'event': 'failure', 'code': 'SUPERVISOR_PRIVATE_MATERIAL'}]}
        self.session.start.side_effect = RuntimeError('private')
        self.assertEqual(self.run_case()['diagnostic'], {'lastStartedRole': None, 'failureCode': 'UNCLASSIFIED_FAILURE'})

    def test_signal_does_not_mask_unrelated_start_failure(self):
        def start():
            self.stop.is_set.return_value = True
            raise RuntimeError("failure")
        self.session.start.side_effect = start; self.session.report = {"events": [{"event": "failure", "code": "DOCKER_RESOURCE_MISMATCH"}]}
        result = self.run_case(); self.assertEqual(result["status"], "runner-failed")

    def test_verified_cancellation_is_success_only_after_confirmed_cleanup(self):
        self.stop.is_set.side_effect = None; self.stop.is_set.return_value = False
        def start():
            self.stop.is_set.return_value = True
            self.session.report = {"events": [{"event": "failure", "code": "SUPERVISOR_CANCELLED"}]}
            raise RuntimeError("cancel")
        self.session.start.side_effect = start
        self.assertEqual(self.run_case()["status"], "stopped")

    def test_cleanup_failure_is_reported_and_remaining_materials_closed(self):
        self.session.close.side_effect = RuntimeError("private")
        self.materials[2].close.side_effect = OSError("private")
        result = self.run_case(); self.assertFalse(result["stopConfirmed"])
        self.materials[0].close.assert_called_once(); self.materials[1].close.assert_called_once()
        self.assertEqual(self.events[-1], "lock-close")

    def test_recovery_mode_never_loads_private_input(self):
        with mock.patch.object(R.CREDENTIALS, "read_credentials", side_effect=AssertionError("private")), mock.patch.object(R.TLS, "read_tls", side_effect=AssertionError("private")):
            result = R.recover_owned(ID, PIN, journal_factory=lambda *args: self.journal,
                recovery_factory=lambda journal: types.SimpleNamespace(run=lambda: {"stopConfirmed": True}))
        self.assertTrue(result["stopConfirmed"]); self.assertEqual(self.events, ["lock-close"])


class InvocationContracts(unittest.TestCase):
    def test_preview_and_wrong_target_do_not_read_or_start(self):
        with mock.patch.object(R, "run_owned") as run, mock.patch.object(R, "recover_owned") as recover, mock.patch("builtins.print"):
            self.assertEqual(R.main([]), 0)
            with mock.patch.object(R.CREDENTIALS, "target_matches", return_value=False):
                for mode in ("--run", "--recover"):
                    with self.assertRaisesRegex(R.RunnerError, "TARGET_MISMATCH"): R.main([mode, ID, PIN])
            run.assert_not_called(); recover.assert_not_called()

    def test_invalid_input_rejected_before_target_check(self):
        with mock.patch.object(R.CREDENTIALS, "target_matches") as target:
            for args in (["--run", "../bad", PIN], ["--run", ID, PIN + "\n"], ["--install", ID, PIN]):
                with self.assertRaises(Exception): R.main(args)
            target.assert_not_called()

    @unittest.skipUnless(sys.platform == "linux", "real Linux service signal")
    def test_actual_sigterm_sets_event_and_restores_previous_handler(self):
        previous = signal.getsignal(signal.SIGTERM)
        def owned(identifier, pin, stop):
            os.kill(os.getpid(), signal.SIGTERM)
            self.assertTrue(stop.wait(1)); return {"status": "stopped"}
        with mock.patch.object(R.CREDENTIALS, "target_matches", return_value=True), mock.patch.object(R, "run_owned", side_effect=owned), mock.patch("builtins.print"):
            self.assertEqual(R.main(["--run", ID, PIN]), 0)
        self.assertEqual(signal.getsignal(signal.SIGTERM), previous)


class NotificationContracts(unittest.TestCase):
    def test_invalid_notification_socket_and_event(self):
        for value in ("", "relative", "/run/invalid\n", "/" + "x" * 107):
            with mock.patch.dict(os.environ, {"NOTIFY_SOCKET": value}), self.assertRaises(R.RunnerError): R.Notifier()
        with mock.patch.dict(os.environ, {"NOTIFY_SOCKET": "/run/systemd/notify"}): notifier = R.Notifier()
        with mock.patch.object(R.socket, "socket") as connect, self.assertRaises(R.RunnerError): notifier.send("PRIVATE=value")
        connect.assert_not_called()

    @unittest.skipUnless(sys.platform == "linux", "real AF_UNIX notification")
    def test_actual_datagrams_include_only_fixed_public_events(self):
        with tempfile.TemporaryDirectory(prefix="ido-notify-test-") as directory:
            path = str(Path(directory) / "notify")
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as receiver:
                receiver.bind(path); receiver.settimeout(1)
                with mock.patch.dict(os.environ, {"NOTIFY_SOCKET": path}): notifier = R.Notifier()
                for event in ("READY=1", "WATCHDOG=1", "STOPPING=1"):
                    notifier.send(event); self.assertEqual(receiver.recv(64), event.encode())


class DeadlineContracts(unittest.TestCase):
    def test_recovery_deadline_prevents_another_docker_call(self):
        journal = DU.MemoryJournal(); command = mock.Mock()
        recovery = R.RECOVERY.Recovery(journal, command=command); recovery._deadline = 0
        with self.assertRaisesRegex(R.RECOVERY.RecoveryError, "DEADLINE_EXCEEDED"): recovery._call(["container", "ls"])
        command.assert_not_called()

    def test_supervisor_deadline_prevents_another_docker_call(self):
        fixture = DU.DT.LifecycleFaultContracts(); fixture.setUp(); session = fixture.session; session._deadline = 0
        with self.assertRaisesRegex(DU.DT.SUP.SupervisorError, "OPERATION_TIMEOUT"): session._call(["container", "ls"])
        self.assertFalse(fixture.engine.calls)


class ServiceContracts(unittest.TestCase):
    def test_fixed_target_private_credentials_and_independent_recovery(self):
        units = SERVICE.render(ID, PIN); self.assertEqual(set(units), {SERVICE.MAIN, SERVICE.RECOVERY})
        main, recovery = units[SERVICE.MAIN], units[SERVICE.RECOVERY]
        self.assertIn("Requires=docker.service " + SERVICE.RECOVERY, main)
        self.assertIn("OnFailure=" + SERVICE.RECOVERY, main)
        self.assertIn("ExecStopPost=" + SERVICE.RUNNER + " --recover " + ID + " " + PIN, main)
        self.assertIn("LoadCredentialEncrypted=runtime:/etc/ido-mobile-candidate-v1/runtime.cred", main)
        self.assertIn("LoadCredentialEncrypted=tls:/etc/ido-mobile-candidate-v1/tls.cred", main)
        self.assertNotIn("Credential", recovery); self.assertNotIn("StateDirectory=", main + recovery)
        self.assertIn("StartLimitIntervalSec=0", recovery); self.assertNotIn("Restart=", recovery)
        self.assertIn("StartLimitBurst=3", main)
        self.assertNotIn("SetCredential=", main); self.assertNotIn("--run", recovery)
        self.assertIn("KillMode=mixed", main); self.assertIn("Restart=on-failure", main)
        self.assertIn("ReadWritePaths=/var/lib/ido-mobile-candidate-v1", main)

    def test_render_rejects_unit_injection_and_defaults_to_preview(self):
        for identifier, pin in ((ID + "\nExecStart=/bin/sh", PIN), (ID, PIN + "\nUser=root")):
            with self.assertRaises(Exception): SERVICE.render(identifier, pin)
        with mock.patch("builtins.print") as output:
            self.assertEqual(SERVICE.main([]), 0)
            self.assertFalse(json.loads(output.call_args.args[0])["unitsInstalled"])


if __name__ == "__main__": unittest.main()
