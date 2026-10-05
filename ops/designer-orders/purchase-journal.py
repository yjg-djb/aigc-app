"""Adapter to verified deployment-common.Progress: same global lock, independent purchase field, no CLI or baseline adoption."""
import copy
import hashlib
import json
import os
import re
import stat

FIELD = 'purchaseMigration'


def require(value):
    if value is not True:
        raise ValueError('PURCHASE_JOURNAL_REFUSED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


class PurchaseJournal:
    def __init__(self, common, progress, *, baseline_sha256, baseline_revision, baseline_phase, plan_sha256):
        require(all(isinstance(v, str) and re.fullmatch('[a-f0-9]{64}', v) is not None
                    for v in (baseline_sha256, plan_sha256)))
        require(type(baseline_revision) is int and baseline_revision >= 0)
        # An installed service may already have completed its previous opening.
        # This preserves that pinned historical phase; live gates/writers are
        # independently verified by the maintenance boundary on every action.
        require(baseline_phase in ('runtime-installed', 'opened'))
        # Baseline must be pinned by the verified maintenance loader AFTER stop/backup,
        # not synthesized here from whatever happens to be on disk.
        self.C, self.progress = common, progress
        self.baseline_sha = baseline_sha256
        self.baseline_revision, self.baseline_phase = baseline_revision, baseline_phase
        self.plan_sha = plan_sha256
        self.poisoned = False
        self.assert_lease()

    def validate(self, value):
        baseline = {k: v for k, v in value.items() if k != FIELD}
        baseline.update(revision=self.baseline_revision, phase=self.baseline_phase)
        require(hashlib.sha256(canonical(baseline)).hexdigest() == self.baseline_sha)
        require(type(value['revision']) is int and value['phase'] == self.baseline_phase)
        if FIELD not in value:
            require(value['revision'] == self.baseline_revision)
            return None
        record = value[FIELD]
        require(isinstance(record, dict) and set(record) == {'format', 'baselineSha256', 'events'})
        require(record['format'] == 'ido-purchase-migration-journal-v1' and record['baselineSha256'] == self.baseline_sha)
        events = record['events']
        require(isinstance(events, list) and 1 <= len(events) <= 2)
        for index, event in enumerate(events):
            require(isinstance(event, dict) and set(event) == {'revision', 'entry'})
            require(type(event['revision']) is int and event['revision'] == self.baseline_revision + index + 1)
            expected = {'planSha256': self.plan_sha, 'stage': ['purchase-intent', 'purchase-complete'][index]}
            require(event['entry'] == expected)
        require(value['revision'] == events[-1]['revision'])
        return copy.deepcopy(events[-1]['entry'])

    def assert_lease(self):
        import fcntl
        require(not self.poisoned and self.progress.fd is not None)
        self.C.directory(self.C.PRIVATE)
        require(stat.S_IMODE(self.C.PRIVATE.lstat().st_mode) == 0o700)
        fd = self.progress.fd
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        opened, named = os.fstat(fd), (self.C.PRIVATE / 'lock').lstat()
        require(stat.S_ISREG(opened.st_mode) and opened.st_uid == 0 and opened.st_nlink == 1
                and stat.S_IMODE(opened.st_mode) == 0o600)
        require(not stat.S_ISLNK(named.st_mode) and (opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
        require(self.progress.path == self.C.PRIVATE / 'progress.json')
        actual = json.loads(self.C.read(self.progress.path, mode=0o600))
        require(actual == self.progress.value)
        self.validate(actual)
        return True

    def read(self):
        self.assert_lease()
        return self.validate(self.progress.value)

    def compare_and_set(self, before, after):
        require(self.read() == before)
        next_stage = 'purchase-intent' if before is None else 'purchase-complete' if before['stage'] == 'purchase-intent' else None
        require(next_stage is not None and after == {'planSha256': self.plan_sha, 'stage': next_stage})
        events = copy.deepcopy(self.progress.value.get(FIELD, {}).get('events', []))
        events.append({'revision': self.progress.value['revision'] + 1, 'entry': copy.deepcopy(after)})
        record = {'format': 'ido-purchase-migration-journal-v1', 'baselineSha256': self.baseline_sha, 'events': events}
        expected = {**self.progress.value, FIELD: record, 'revision': events[-1]['revision']}
        self.validate(expected)
        self.assert_lease()
        self.poisoned = True
        self.progress.set(self.baseline_phase, **{FIELD: record})
        require(self.progress.value == expected)
        require(json.loads(self.C.read(self.progress.path, mode=0o600)) == expected)
        self.poisoned = False
        self.assert_lease()
