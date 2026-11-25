"""Local signed handoff with real files/IPC. Systemd, DB health and clocks are fixtures."""
import json
import multiprocessing
import os
import select
import time
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import execution_bundle as E
import host_execution_controller as controller
import host_execution_entry as entry
import maintenance_backup as B
import maintenance_owner_channel as ipc
import production_owner_start as start
import test_guardian_poll_authority as authority
import test_production_journal_recovery as journal


def poll_as_owner(selection, state, receipt, expires, start_before_export):
    os.setgroups([])
    os.setgid(1000)
    os.setuid(1000)
    elapsed = 0.0
    replies = 0
    local_check_due = False
    receive = ipc.receive
    wall_now, monotonic_now = time.time, time.monotonic

    def delayed_receive(*args):
        nonlocal elapsed, replies, local_check_due
        result = receive(*args)
        replies += 1
        if replies == 4:
            elapsed += 43.959
            local_check_due = True
        return result

    def recheck():
        nonlocal elapsed, local_check_due
        if local_check_due:
            elapsed += 1.5
            local_check_due = False

    clock = SimpleNamespace(time=lambda: wall_now() + elapsed, monotonic=lambda: monotonic_now() + elapsed)
    with patch.object(ipc, 'time', clock), patch.object(ipc, 'receive', delayed_receive):
        client = ipc.Client(selection, recheck)
        for _ in range(40):
            if start_before_export:
                # Owner.check() and Keys.call() use ordinary guard requests
                # before the owner asks for the longer recovery-status reply.
                client.request('run', state)
                client.request('run', state)
            status = client.custody('recovery-status', receipt, state, expires_at=expires)
            if status == b'VERIFIED':
                break
            if status != b'PENDING':
                raise AssertionError(status)
        else:
            raise AssertionError('acceptance not observed')
        if replies <= 4 or client.custody('recovery-check', receipt, state, expires_at=expires) != b'VERIFIED':
            raise AssertionError('final proof not verified')


class SignedHandoffTests(unittest.TestCase):
    def test_slow_status_from_signed_import_to_accepted_record(self):
        self.check_handoff(start_before_export=False)

    def test_owner_drives_export_and_acceptance_from_request(self):
        self.check_handoff(start_before_export=True)

    def check_handoff(self, *, start_before_export):
        files = journal.RootTests()
        files.setUpClass()
        files.setUp()
        self.addCleanup(files.tearDown)
        self.addCleanup(files.doCleanups)
        custody, call, backup = files.prepare_backup()
        log = call('recovery-export', files.receipt)
        op = files.operation
        owner_root = files.root / 'owner'
        backup_dir = owner_root / ('launch0149-backup-' + op)
        for directory in (owner_root, backup_dir):
            directory.mkdir(mode=0o700)
            os.chown(directory, 1000, 1000)
        request = dict(format='ido-launch0149-recovery-request-v1', operationId=op,
                       backupReceiptSha256=B.sha(files.receipt), backupEnvelopeSha256=B.sha(backup),
                       journalEnvelopeSha256=B.sha(log))
        materials = dict(files.dumps, **{'receipt.json': files.receipt, 'backup-envelope.json': backup,
                         'journal-envelope.json': log, 'recovery-request.json': B.canonical(request)})
        for name, raw in materials.items():
            E.write(backup_dir / name, raw)
            os.chown(backup_dir / name, 1000, 1000)

        host = authority.PollAuthorityTests()
        host.setUp()
        self.addCleanup(host.tearDown)
        host.prepare_exported(exported=not start_before_export)
        server = host.server
        server.s.update(operationId=op, uid=1000, gid=1000)
        Path(host.tmp.name).chmod(0o755)
        os.chown(host.path, 0, 1000)
        server.custody = custody
        server.ready = {'databaseIds': custody.database_ids}
        state = {'resources': {'container': custody.database_ids}}
        server.read_state = lambda: state
        owner = object.__new__(start.MaintenanceOwnerStart)
        owner.s, owner.server, owner.verify_ready = server.s, server, server.verify_ready
        owner.resources = SimpleNamespace(root=owner_root, read_state=lambda _: state)
        context = object.__new__(controller.X.ReleaseContext)
        context.owner_start, context.backup_custody, context.journal_recovery = owner, custody, files.work
        context.journal, context.newer, context.verify = server.journal, None, lambda: True
        context.journal.plan['operationId'] = op
        host.g.context = context
        root = files.root / 'execution'
        root.mkdir(mode=0o700)
        package = SimpleNamespace(root=root, value={'operationId':op}, digest='a'*64, recheck=lambda: True)
        exchange = controller.RecoveryExchange(context, package)
        host.g.exchange = exchange
        def sign_export_and_import():
            packet = E.parse_recovery((root/'recovery.zip').read_bytes(), op, package.digest)
            proof = B.canonical({role: journal.R.b64(journal.T.signed(files.private, files.public, packet[name]))
                                 for role, name in [('backup','backup-envelope.json'),('journal','journal-envelope.json')]})
            inbox = files.root / 'inbox'
            E.write(inbox, proof, 0o600)
            os.chown(inbox, 1000, 1000)
            expected = Path('/home/ecs-user') / ('ido-0149-' + uuid.UUID(op).hex + '-signed.json')
            def read_upload(path, limit, **checks):
                self.assertEqual(path, expected)
                return E.read(inbox, limit, **checks)
            package.E = SimpleNamespace(read=read_upload, write=E.write, sha=E.sha, canonical=E.canonical)
            self.assertEqual(entry.transfer(package, 'import', expected)['status'], 'signature-delivered-for-live-verification')

        if start_before_export:
            self.assertFalse((root/'recovery.zip').exists())
        else:
            for _ in range(8):
                exchange.poll()
                if exchange.exported:
                    break
            self.assertTrue(exchange.exported)
            sign_export_and_import()
        self.assertFalse((root/'recovery-accepted.json').exists())
        owner_process = multiprocessing.get_context('fork').Process(
            target=poll_as_owner, args=(server.s, state, files.receipt, server.journal.plan['expiresAt'], start_before_export))
        owner_process.start()
        try:
            with patch.object(ipc,'manager',return_value=dict(MainPID=str(owner_process.pid), NRestarts='0', InvocationID='a'*32)):
                deadline = time.monotonic() + 110
                while owner_process.is_alive() and time.monotonic() < deadline:
                    if select.select([server.listener], [], [], .1)[0]:
                        host.g.poll_maintenance()
                        if exchange.exported and not (root/'recovery-imported.json').exists():
                            sign_export_and_import()
                self.assertEqual(owner_process.exitcode, 0)
        finally:
            if owner_process.is_alive():
                owner_process.terminate()
            owner_process.join(5)
        self.assertTrue(exchange.accepted)
        self.assertEqual(json.loads((root/'recovery-accepted.json').read_bytes()),
                         dict(status='independent-recovery-accepted', operationId=op, deploymentReady=False))
        self.assertEqual(call('recovery-check', files.receipt), b'VERIFIED')
