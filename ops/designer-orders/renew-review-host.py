"""Current 0123 host for renewal; verified modules only, no service mutations.

The outer loader must verify this source, renewal and the existing context before
constructing Host. Authorization remains in renewal.run, not in this factory.
"""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

LEDGER_SQL = ("SELECT coalesce(json_agg(t ORDER BY id),'[]') FROM "
              "(SELECT id,checksum FROM app_schema_migrations ORDER BY id LIMIT 1001) t;")
LEDGER_OBJECT_SQL = ("SELECT json_build_object('ledger',coalesce(json_agg(t ORDER BY id),'[]')) FROM "
                     "(SELECT id,checksum FROM app_schema_migrations ORDER BY id LIMIT 1001) t;")


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_REVIEW_HOST_REFUSED')


class Host:
    def __init__(self, context, stop_module, renewal):
        self.ctx, self.C, self.stop_module, self.renewal = context, context['common'], stop_module, renewal
        self.after = Path('/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1')
        self.progress = self.observer = self.reader = None
        self.observed = None

    def acquire(self):
        require(self.progress is None)
        self.C.target()
        raw = self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600)
        baseline = json.loads(raw)
        require(hashlib.sha256(self.renewal.canonical(baseline)).hexdigest() == self.renewal.PROGRESS_SHA)
        self.progress = self.C.Progress(baseline['manifestSha256'])
        # run() owns close even when setup below refuses.
        require(self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600) == raw and self.progress.value == baseline)
        self.observer = self.stop_module.RuntimeStopGuard(self.ctx, self.progress)
        self.observed = self.observer.state()
        self.assert_lease()
        require(self.ctx['binding'].verify_effective_units('after') is True)
        require(self.observer.health.verify_ready('after', True) is True)
        modules = self.ctx['modules']
        self.reader = modules['database'].Database(self.C, self.ctx['runtimes'], self.observer.state,
            self.assert_lease, modules['renewal'], modules['window'])
        require(self.reader.verify_schema() is True and self.reader.verify_idle(self.observed) is True)
        captured = []
        def capture(sql):
            captured.append(sql)
            return {'scope': self.renewal.SCOPE} if len(captured) == 1 else {}
        self.renewal.snapshot(SimpleNamespace(database=capture))
        require(len(captured) == 2 and len(set(captured)) == 2)
        # New queries come only from the independently verified fixed renewal
        # source; never accept a caller-supplied SQL extension or change history.
        self.queries = frozenset(captured)
        self.reader.allowed.update({sql: 'json' for sql in (*captured, LEDGER_OBJECT_SQL)})
        self.assert_lease()

    def assert_lease(self):
        require(self.observer is not None and self.observer.assert_lease() is True)
        require(self.observer.state() == self.observed and self.observer.admission() is True)
        require(hashlib.sha256(self.renewal.canonical(self.progress.value)).hexdigest() == self.renewal.PROGRESS_SHA)
        return True

    def state(self):
        self.assert_lease()
        return self.observer.state(), self.after

    def database(self, sql):
        require(self.reader is not None and (sql == LEDGER_SQL or sql in self.queries))
        self.assert_lease()
        value = self.reader.database(LEDGER_OBJECT_SQL if sql == LEDGER_SQL else sql)
        self.assert_lease()
        if sql == LEDGER_SQL:
            require(type(value) is dict and set(value) == {'ledger'} and type(value['ledger']) is list)
            return value['ledger']
        return value
