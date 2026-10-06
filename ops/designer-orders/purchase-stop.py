"""Current release stop once; original durable window is reused on resumption.

No CLI/default approval. Loader owns the shared lease, seals the scope and supplies
other-writer checks. Stopped callback plugs directly into PurchaseFlow. No starts,
gate reopening, image build, database writes or expired-window cleanup bypass.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


R, B = load('purchase-runtime'), load('maintenance-backup')


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_STOP_REFUSED')


class PurchaseStop:
    def __init__(self, runtime, scope, *, lease, authorize, other_writers, completion_window=None):
        require(type(scope) is dict and set(scope) == {'executionId', 'databaseIdentity',
                'identityDatabaseIdentity', 'deliverySha256', 'image'})
        require(scope['executionId'] == R.ID and all(B.valid_hash(scope[k]) for k in
                ('databaseIdentity', 'identityDatabaseIdentity', 'deliverySha256'))
                and type(scope['image']) is str and re.fullmatch('sha256:[a-f0-9]{64}', scope['image']) is not None)
        require(all(callable(v) for v in (lease, authorize, other_writers)))
        self.runtime, self.C, self.scope = runtime, runtime.C, copy.deepcopy(scope)
        self.lease, self.authorize, self.other_writers = lease, authorize, other_writers
        self.completion_window = completion_window
        self.clock = R.algorithm('proof-window')
        self.intent = self.C.PRIVATE / 'purchase-stop-intent.json'
        self.dispatch = self.C.PRIVATE / 'purchase-stop-dispatch.json'

    def read(self, path):
        return json.loads(self.C.read(path, mode=0o400))

    def access(self):
        require(self.lease() is True and self.authorize(copy.deepcopy(self.scope)) is True)

    def guard(self):
        self.access()
        record = self.read(self.intent)
        require(type(record) is dict and set(record) == {'format', 'scope', 'configurationSha256', 'started', 'windowSeconds'})
        require(record['format'] == 'ido-purchase-stop-intent-v1' and record['scope'] == self.scope
                and type(record['windowSeconds']) is int and 0 < record['windowSeconds'] <= 1800
                and record['configurationSha256'] == self.runtime.configuration())
        self.check_window(record)
        self.access()
        return record

    def check_window(self, record):
        if self.completion_window is not None:
            require(self.completion_window.check(record, 'release') is True)
        else:
            require(self.clock.elapsed(record['started'], self.clock.clock()) < record['windowSeconds'])
        return True

    def prepare(self, window_seconds=1800):
        require(self.completion_window is None)
        self.access()
        require(type(window_seconds) is int and 0 < window_seconds <= 1800)
        if self.intent.exists() or self.intent.is_symlink():
            record = self.guard()
            require(record['windowSeconds'] == window_seconds)
            return record
        require(not self.dispatch.exists() and not self.dispatch.is_symlink())
        configuration = self.runtime.configuration()
        state = self.runtime.reader.read()
        require(state['status'] == 'ready' and state['pending'] is None)
        started = self.clock.clock()
        self.clock.validate_clock(started)
        self.access()
        record = dict(format='ido-purchase-stop-intent-v1', scope=self.scope,
            configurationSha256=configuration, started=started, windowSeconds=window_seconds)
        self.C.write_new(self.intent, B.canonical(record), 0o400)
        require(self.read(self.intent) == record)
        return self.guard()

    def stop(self):
        require(self.completion_window is None)
        record = self.guard()
        claim = dict(format='ido-purchase-stop-dispatch-v1', stopIntentSha256=B.digest(record))
        if self.dispatch.exists() or self.dispatch.is_symlink():
            require(self.read(self.dispatch) == claim)
        else:
            def idle_guard():
                self.guard()
                return True
            # Refuse before closing ingress when payments/jobs are already busy.
            # Recheck after closure to catch work admitted during the first read.
            require(self.runtime.idle(idle_guard) is True)
            require(self.runtime.close_admission() is True)
            self.guard()
            require(self.runtime.gate.verify() is False)
            require(self.runtime.idle(idle_guard) is True)
            require(self.runtime.gate.verify() is False)
            # Persist before invoking systemd. Lost replies are observation-only.
            self.C.write_new(self.dispatch, B.canonical(claim), 0o400)
            require(self.read(self.dispatch) == claim)
            self.guard()
            self.C.command(['/usr/bin/systemctl', 'stop', *self.runtime.U.UNITS], timeout=630, limit=16384)
        scope = {**self.scope, 'stopIntentSha256': B.digest(record)}
        self.verify(scope)
        return scope

    def verify(self, scope):
        record = self.guard()
        require(scope == {**self.scope, 'stopIntentSha256': B.digest(record)})
        require(self.read(self.dispatch) == dict(format='ido-purchase-stop-dispatch-v1', stopIntentSha256=B.digest(record)))
        require(self.runtime.stopped() is True)
        require(self.other_writers(copy.deepcopy(scope)) is True)
        require(self.guard() == record and self.runtime.stopped() is True)
        return True
