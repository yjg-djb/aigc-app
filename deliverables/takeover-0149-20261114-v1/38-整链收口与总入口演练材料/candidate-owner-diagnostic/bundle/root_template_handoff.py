"""Bounded nonroot handoff child under the original root maintenance lease.

No service start/unfence, credentials, SQL or replay. The sealed loader supplies
authenticated RuntimeInputs and the complete closed-admission/writer guard.
The child inherits code, not deployment descriptors or root dispatch authority.
"""
import copy
import ctypes
import errno
import importlib.util
import os
from pathlib import Path
import re
import signal
import socket
import struct
import threading
import time

import maintenance_journal as M

spec = importlib.util.spec_from_file_location('original_stopped_handoff', Path(__file__).with_name('stopped-template-handoff.py'))
H = importlib.util.module_from_spec(spec)
spec.loader.exec_module(H)
STAGES = ('before-observation', 'before-write', 'before-replace', 'after-write', 'reopened')
LIMIT = 65536


def require(ok, code):
    M.require(ok, 'ROOT_HANDOFF_' + code)


def binding(older, newer, execution, authority):
    return H.bindings(older, newer, execution, authority)[2]


def packet(channel, value):
    raw = M.canonical(value)
    require(len(raw) <= LIMIT and channel.send(raw) == len(raw), 'SEND')


def receive(channel, pid, uid, gid):
    raw, anc, flags, _ = channel.recvmsg(LIMIT + 1, socket.CMSG_SPACE(12))
    require(raw and len(raw) <= LIMIT and not flags & (socket.MSG_TRUNC | socket.MSG_CTRUNC), 'FRAME')
    require(len(anc) == 1 and anc[0][:2] == (socket.SOL_SOCKET, socket.SCM_CREDENTIALS)
        and len(anc[0][2]) == 12 and struct.unpack('3i', anc[0][2]) == (pid, uid, gid), 'PEER')
    return M.decode(raw)


def child_main(channel, parent, older, newer, execution, authority, uid, gid):
    # Arm before privilege drop, and again afterwards (Linux clears PDEATHSIG
    # when credentials change). Parent PID is checked after both operations.
    libc = ctypes.CDLL(None, use_errno=True)
    def parent_guard():
        require(libc.prctl(1, signal.SIGKILL, 0, 0, 0) == 0 and os.getppid() == parent, 'PARENT_GONE')
    parent_guard()
    keep = channel.fileno()
    for name in os.listdir('/proc/self/fd'):
        fd = int(name)
        if fd != keep:
            try: os.close(fd)
            except OSError as error:
                require(error.errno == errno.EBADF, 'DESCRIPTOR_CLOSE')
    os.setgroups([]); os.setgid(gid); os.setuid(uid); parent_guard()
    require(libc.prctl(38, 1, 0, 0, 0) == 0, 'NO_NEW_PRIVILEGES')
    status = Path('/proc/self/status').read_text()
    for name in ('CapPrm', 'CapEff', 'CapAmb'):
        require(int(next(line.split()[1] for line in status.splitlines() if line.startswith(name+':')),16) == 0,
            'CHILD_CAPABILITIES')
    require(os.getuid() == os.geteuid() == uid and os.getgid() == os.getegid() == gid
        and not os.getgroups(), 'CHILD_CREDENTIALS')
    old = older.modules['linux-state']; new = newer.modules['linux-state']
    journal = None
    try:
        journal = old.Journal(execution, authority)
        intent = H.make_intent(older, newer, journal)
        def guard(stage, context):
            packet(channel, dict(stage=stage, **context))
            reply = receive(channel, parent, 0, 0)
            require(reply == dict(stage=stage, intentSha256=M.sha(M.canonical(intent)), permit=True), 'PERMIT')
            return True
        result = H.apply(older, newer, journal, intent, guard=guard)
        journal.close(); journal = None
        if result['status'] == 'handoff-applied':
            journal = new.Journal(execution, authority)
            expected = copy.deepcopy(intent['fromState'])
            expected.update(runtimeTemplateSha256=newer.pins['template'], revision=expected['revision'] + 1)
            require(journal.snapshot == expected, 'REOPENED_STATE')
            guard('reopened', dict(intent=intent, intentSha256=M.sha(M.canonical(intent))))
            result['newJournalReadbackConfirmed'] = True
            journal.close(); journal = None
        packet(channel, dict(stage='result', result=result))
        require(receive(channel, parent, 0, 0) == dict(stage='result', received=True), 'RESULT_ACK')
    finally:
        if journal is not None: journal.close()


class RootTemplateHandoff:
    """One process/attempt. Construct only after the prefix and full quiescence.

    authenticate(stage, intent) must recheck sealed sources, closed admission,
    startup fences, drained old units and original Docker resources/volumes.
    read_state(inputs) must use the strict root metadata reader, never IPC data.
    The static binding is v2 plan authority; exact fromState is sealed here while
    the service-account child holds the original owner.lock, before any permit.
    """
    def __init__(self, journal, older, newer, uid, gid, *, authenticate, read_state, timeout=90):
        require(type(journal) is M.MaintenanceJournal and journal.writable and journal.token is None
            and journal.plan['format'] == 'ido-launch0149-maintenance-plan-v2', 'PLAN_V2_REQUIRED')
        require(os.getuid() == os.geteuid() == 0 and os.getgid() == os.getegid() == 0
            and type(uid) is int and type(gid) is int and uid > 0 and gid > 0, 'IDENTITY')
        require(callable(authenticate) and callable(read_state), 'TRUSTED_ADAPTERS')
        require(type(timeout) in (int, float) and 1 <= timeout <= 300, 'TIMEOUT')
        self.journal, self.older, self.newer = journal, older, newer
        self.uid, self.gid = uid, gid
        self.authenticate, self.read_state, self.timeout = authenticate, read_state, timeout
        self.binding = binding(older, newer, journal.plan['executionId'], journal.plan['authoritySha256'])
        require(M.sha(M.canonical(self.binding)) == journal.plan['handoffBindingSha256']
            and self.binding['operationId'] == journal.plan['operationId']
            and older.pins == dict(manifest=journal.plan['fromManifestSha256'], template=journal.plan['fromTemplateSha256'])
            and newer.pins == dict(manifest=journal.plan['toManifestSha256'], template=journal.plan['toTemplateSha256']), 'BINDING')
        self.pid, self.used, self.intent, self.raw = os.getpid(), False, None, None
        self.deadline = None

    def check(self, stage):
        with self.journal.lease.readonly_sources():
            require(self.pid == os.getpid(), 'PROCESS')
            self.journal._check(); self.journal._run_allowed('handoff-template')
            self.older.recheck(); self.newer.recheck()
            if self.raw is not None:
                require(self.journal._read('handoff-intent.json', 0o400) == self.raw, 'SEALED_INTENT_CHANGED')
            require(self.authenticate(stage, copy.deepcopy(self.intent)) is True, 'AUTHENTICATION')
            # An expensive real host observation must not authorize a write after
            # the maintenance window expired while the observation was running.
            self.journal._run_allowed('handoff-template')
            if self.deadline is not None:
                require(time.monotonic() < self.deadline, 'OPERATION_TIMEOUT')

    def accept(self, value, expected_stage):
        require(type(value) is dict and set(value) == {'stage', 'intent', 'intentSha256'}
            and value['stage'] == expected_stage, 'STAGE')
        intent = value['intent']; raw = M.canonical(intent)
        require(type(intent) is dict and set(intent) == {'format','binding','fromState','fromStateSha256'}
            and intent['format'] == H.FORMAT and intent['binding'] == self.binding
            and M.sha(raw) == value['intentSha256'], 'INTENT')
        before = self.older.modules['linux-state'].validate(intent['fromState'],
            self.journal.plan['executionId'], self.journal.plan['authoritySha256'])
        H.stopped(before, self.binding['persistentVolumes'])
        require(before['revision'] < 2147483647
            and M.sha(M.canonical(before) + b'\n') == intent['fromStateSha256'], 'STATE_BINDING')
        if self.raw is None:
            require(expected_stage == STAGES[0], 'FIRST_STAGE')
            self.intent = copy.deepcopy(intent)
            require(self.read_state(self.older) == before, 'PREIMAGE')
            self.journal._write_new('handoff-intent.json', raw, 0o400)
            os.fsync(self.journal.directory)
            self.raw = raw
        require(raw == self.raw, 'INTENT_CHANGED')
        expected = copy.deepcopy(before)
        after = expected_stage in ('after-write', 'reopened')
        if after: expected.update(runtimeTemplateSha256=self.newer.pins['template'], revision=before['revision'] + 1)
        require(self.read_state(self.newer if after else self.older) == expected, 'STATE_CHANGED')
        self.check(expected_stage)

    def run(self):
        require(not self.used, 'ALREADY_ATTEMPTED')
        self.used = True
        result = dict(format='ido-launch0149-root-template-handoff-v1', status='refused',
            childStarted=False, automaticRetry=False, servicesStarted=False, databaseWrites=0,
            deploymentReady=False, guards=[], originalOwnerLockReleased=False)
        channel = child_channel = None; child = None; token = None
        try:
            require(threading.current_thread() is threading.main_thread() and threading.active_count() == 1
                and len(os.listdir('/proc/self/task')) == 1, 'SINGLE_THREAD_REQUIRED')
            snapshot = self.journal.snapshot()
            require(snapshot['lastAction'] == 'verify-writer-quiescence' and snapshot['lastPhase'] == 'confirmed'
                and snapshot['revision'] == 8, 'QUIESCENCE_REQUIRED')
            self.check('preflight')
            token = self.journal.attempt('handoff-template')
            self.journal.authorize_dispatch(token)
            channel, child_channel = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
            for item in (channel, child_channel):
                item.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1); item.settimeout(self.timeout)
            child = os.fork()
            if child == 0:
                try:
                    channel.close()
                    child_main(child_channel, self.pid, self.older, self.newer,
                        self.journal.plan['executionId'], self.journal.plan['authoritySha256'], self.uid, self.gid)
                except BaseException: os._exit(1)
                os._exit(0)
            result.update(childStarted=True, childPid=child, childUid=self.uid, childGid=self.gid)
            child_channel.close(); child_channel = None
            deadline = time.monotonic() + self.timeout
            self.deadline = deadline
            for stage in STAGES:
                channel.settimeout(max(.001, deadline-time.monotonic()))
                value = receive(channel, child, self.uid, self.gid)
                self.accept(value, stage)
                packet(channel, dict(stage=stage, intentSha256=M.sha(self.raw), permit=True))
                result['guards'].append(stage)
            value = receive(channel, child, self.uid, self.gid)
            require(type(value) is dict and set(value) == {'stage','result'} and value['stage'] == 'result', 'RESULT')
            report = value['result']; result['childReport'] = report
            require(report['status'] == 'handoff-applied' and report['intentSha256'] == M.sha(self.raw)
                and all(report[key] is True for key in ('durabilityAcknowledged','postWriteGuardVerified',
                    'sameLockReadbackConfirmed','temporaryCleanupConfirmed','newJournalReadbackConfirmed'))
                and report['outcomeUnknown'] is False, 'SUCCESS_UNCONFIRMED')
            self.check('completion')
            packet(channel, dict(stage='result', received=True))
            while True:
                pid, status = os.waitpid(child, os.WNOHANG)
                if pid: break
                require(time.monotonic() < deadline, 'CHILD_EXIT_TIMEOUT'); time.sleep(.01)
            child = None
            require(os.WIFEXITED(status) and os.WEXITSTATUS(status) == 0, 'CHILD_EXIT')
            self.check('completion')
            after = copy.deepcopy(self.intent['fromState'])
            after.update(runtimeTemplateSha256=self.newer.pins['template'], revision=after['revision'] + 1)
            require(self.read_state(self.newer) == after, 'FINAL_STATE')
            result.update(status='handoff-confirmed', originalOwnerLockReleased=True,
                intentSha256=M.sha(self.raw), beforeRevision=self.intent['fromState']['revision'], afterRevision=after['revision'])
            evidence = M.sha(M.canonical(result))
            def verified(action, outcome, digest):
                self.check('completion')
                return action == 'handoff-template' and outcome == 'confirmed' and digest == evidence and self.read_state(self.newer) == after
            self.journal.complete(token, 'confirmed', evidence, verified)
        except Exception as error:
            result.update(status='unknown' if token is not None and token.dispatched else 'refused',
                errorType=type(error).__name__, errorCode=str(error) if type(error) is ValueError
                    and re.fullmatch(r'(?:ROOT_HANDOFF|MAINTENANCE|RESOURCE)_[A-Z0-9_]{1,90}', str(error)) else None,
                nextAction='read-only-review-no-replay')
            # Do not infer durability from an after-state read or repair/reopen
            # the parent journal. Its attempted record remains terminal.
        finally:
            if child is not None:
                try: os.kill(child, signal.SIGKILL)
                except ProcessLookupError: pass
                os.waitpid(child, 0)
            for item in (channel, child_channel):
                if item is not None: item.close()
        return result


if __name__ == '__main__':
    raise SystemExit('LAUNCH0149_SEALED_CONTROLLER_REQUIRED')
