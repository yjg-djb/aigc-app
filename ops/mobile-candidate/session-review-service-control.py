"""Bound systemctl operations with durable one-shot dispatch claims. No CLI.

Requires the verified common module and switch journal. guard(action) owns
authorization, effective unit verification, gate/runtime binding and review
lifetime checks. A successful start command alone is NOT application readiness.
"""
import os

MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
UNITS = (MAIN, RECOVERY)


def require(value):
    if value is not True:
        raise ValueError('SESSION_SERVICE_CONTROL_REFUSED')


class ServiceControl:
    def __init__(self, common, journal, guard):
        self.C, self.journal, self.guard = common, journal, guard

    def check(self, action, stage):
        require(os.geteuid() == 0)
        require(self.journal.assert_lease())
        entry = self.journal.read_entry()
        require(entry is not None and entry['stage'] == stage)
        require(entry['stopAttempted'] and entry['startAttempted'] == (action == 'start'))
        require(self.guard(action))
        require(self.journal.assert_lease())

    def command(self, args, timeout=30):
        return self.C.command(['/usr/bin/systemctl', *args], timeout=timeout, limit=16384)

    def inspect(self, unit):
        require(unit in UNITS)
        raw = self.command(['show', unit, '--property=LoadState,ActiveState,Result', '--all'])
        rows = raw.decode('ascii').splitlines()
        fields = dict(row.split('=', 1) for row in rows)
        require(len(rows) == len(fields) == 3 and set(fields) == {'LoadState', 'ActiveState', 'Result'})
        require(fields['LoadState'] == 'loaded')
        return fields

    def claim(self, action, stage):
        self.check(action, stage)
        # Different from idempotent write_new: even the same existing claim
        # MUST refuse another dispatch. Never delete a claim after failure.
        path = self.C.PRIVATE / ('session-review-' + action + '-dispatch.json')
        self.C.directory(self.C.PRIVATE)
        raw = self.C.canonical({'format': 'ido-session-service-dispatch-v1', 'action': action,
                                'entry': self.journal.read_entry()}) + b'\n'
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw)
            os.fchmod(stream.fileno(), 0o400)
            stream.flush()
            os.fsync(stream.fileno())
        self.C.fsync_directory(self.C.PRIVATE)
        self.check(action, stage)
        require(self.C.read(path, mode=0o400) == raw)

    def stop_original_runtime(self):
        self.check('stop', 'stop-intent')
        for unit in UNITS:
            require(self.inspect(unit)['ActiveState'] in ('active', 'inactive', 'failed'))
        self.claim('stop', 'stop-intent')
        self.command(['stop', MAIN, RECOVERY], timeout=520)
        require(self.journal.assert_lease())
        for unit in UNITS:
            require(self.inspect(unit)['ActiveState'] in ('inactive', 'failed'))
        # Caller must also verify the runtime state has no containers/network.
        return True

    def start_candidate_once(self):
        self.check('start', 'start-intent')
        for unit in UNITS:
            require(self.inspect(unit)['ActiveState'] in ('inactive', 'failed'))
        self.claim('start', 'start-intent')
        for unit in UNITS:
            self.check('start', 'start-intent')
            current = self.inspect(unit)
            require(current['ActiveState'] in ('inactive', 'failed'))
            if current['ActiveState'] == 'failed' or current['Result'] == 'start-limit-hit':
                self.check('start', 'start-intent')
                self.command(['reset-failed', unit])
                current = self.inspect(unit)
            require(current['ActiveState'] == 'inactive' and current['Result'] == 'success')
        self.check('start', 'start-intent')
        self.command(['start', MAIN], timeout=630)
        require(self.journal.assert_lease())
        main, recovery = self.inspect(MAIN), self.inspect(RECOVERY)
        require(main['ActiveState'] == 'active' and main['Result'] == 'success'
                and recovery['ActiveState'] == 'inactive' and recovery['Result'] == 'success')
        # Application readiness and reopening admission belong to flow.finish.
        return True
