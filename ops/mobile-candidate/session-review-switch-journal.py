"""Switch entries in the existing root-owned Progress journal and flock.

No separate lock, CLI, credential access, service command or runtime mutation.
The caller acquires a verified deployment-common.Progress before construction.
"""
import copy
import hashlib
import json
import os
import stat

FIELD = 'sessionReviewSwitch'
BASELINE_SHA = '6e19a20f6518fdb89447d090740fa686d3dec6ad07c00106f39e1f1ba2fefe30'
BASELINE_REVISION = 214
MAX_EVENTS = 64
NEXT = {
    None: {'prepared'},
    'prepared': {'close-intent', 'prior-running-restored'},
    'close-intent': {'closed', 'prior-running-restored'},
    'closed': {'stop-intent', 'prior-running-restored'},
    'stop-intent': {'stopped', 'select-intent'},
    'stopped': {'select-intent'},
    'select-intent': {'select-intent', 'selected'},
    'selected': {'select-intent', 'start-intent'},
    'start-intent': {'started', 'open-intent', 'complete'},
    'started': {'open-intent', 'complete'},
    'open-intent': {'open-intent', 'complete'},
    'complete': set(),
    'prior-running-restored': set(),
}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def require(value):
    if value is not True:
        raise ValueError('SESSION_SWITCH_JOURNAL_REFUSED')


class SwitchJournal:
    def __init__(self, common, progress, plan):
        self.C, self.progress = common, progress
        self.plan = copy.deepcopy(plan)  # Must come from the verified flow module.
        self.poisoned = False
        self.assert_lease()

    def validate_entry(self, entry, previous):
        require(isinstance(entry, dict) and set(entry) == {
            'plan', 'stage', 'originalAdmissionOpen', 'stopAttempted', 'startAttempted'})
        require(entry['plan'] == self.plan and entry['stage'] in NEXT)
        require(all(type(entry[k]) is bool for k in ('originalAdmissionOpen', 'stopAttempted', 'startAttempted')))
        require(entry['stopAttempted'] == (entry['stage'] in {
            'stop-intent', 'stopped', 'select-intent', 'selected', 'start-intent', 'started', 'open-intent', 'complete'}))
        require(entry['startAttempted'] == (entry['stage'] in {'start-intent', 'started', 'open-intent', 'complete'}))
        require(entry['stage'] in NEXT[previous['stage'] if previous else None])
        if previous:
            require(entry['originalAdmissionOpen'] == previous['originalAdmissionOpen'])
        if entry['stage'] == 'open-intent':
            require(entry['originalAdmissionOpen'])

    def validate(self, value):
        baseline = {k: v for k, v in value.items() if k != FIELD}
        baseline.update(revision=BASELINE_REVISION, phase='opened')
        require(hashlib.sha256(canonical(baseline)).hexdigest() == BASELINE_SHA)
        require(type(value['revision']) is int)
        if FIELD not in value:
            require(value['revision'] == BASELINE_REVISION and value['phase'] == 'opened')
            return None
        record = value[FIELD]
        require(isinstance(record, dict) and set(record) == {'format', 'baselineSha256', 'events'})
        require(record['format'] == 'ido-session-review-switch-v1' and record['baselineSha256'] == BASELINE_SHA)
        events = record['events']
        require(isinstance(events, list) and 1 <= len(events) <= MAX_EVENTS)
        previous = None
        for index, event in enumerate(events, BASELINE_REVISION + 1):
            require(isinstance(event, dict) and set(event) == {'revision', 'entry'})
            require(type(event['revision']) is int and event['revision'] == index)
            self.validate_entry(event['entry'], previous)
            previous = event['entry']
        require(value['revision'] == events[-1]['revision'])
        expected_phase = 'opened' if previous['stage'] in ('complete', 'prior-running-restored') else 'runtime-installed'
        require(value['phase'] == expected_phase)
        return copy.deepcopy(previous)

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
        require((opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
        require(self.progress.path == self.C.PRIVATE / 'progress.json')
        actual = json.loads(self.C.read(self.progress.path, mode=0o600))
        require(actual == self.progress.value)
        self.validate(actual)
        return True

    def read_entry(self):
        self.assert_lease()
        return self.validate(self.progress.value)

    def write_entry(self, entry):
        previous = self.read_entry()
        self.validate_entry(entry, previous)
        events = copy.deepcopy(self.progress.value.get(FIELD, {}).get('events', []))
        require(len(events) < MAX_EVENTS)
        events.append({'revision': self.progress.value['revision'] + 1, 'entry': copy.deepcopy(entry)})
        record = {'format': 'ido-session-review-switch-v1', 'baselineSha256': BASELINE_SHA, 'events': events}
        phase = 'opened' if entry['stage'] in ('complete', 'prior-running-restored') else 'runtime-installed'
        expected = {**self.progress.value, FIELD: record, 'phase': phase, 'revision': events[-1]['revision']}
        self.validate(expected)
        self.assert_lease()
        # A failed fsync/replace may already have persisted the event. This
        # handle must never retry; a fresh process reads and validates the log.
        self.poisoned = True
        self.progress.set(phase, **{FIELD: record})
        require(self.progress.value == expected)
        require(json.loads(self.C.read(self.progress.path, mode=0o600)) == expected)
        self.poisoned = False
        self.assert_lease()
