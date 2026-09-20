"""Host review/budget checks backed by immutable renewal files and DB snapshots.
No renew/dispatch calls. Database adapter must execute bounded READ ONLY SQL.
"""
import json
import os
import re
from types import SimpleNamespace


def require(value):
    if value is not True:
        raise ValueError('SESSION_REVIEW_EVIDENCE_REFUSED')


class ReviewEvidence:
    def __init__(self, common, journal, renewal, database):
        self.C, self.journal, self.R, self.database = common, journal, renewal, database
        self.path = common.PRIVATE / 'session-review-evidence.json'

    def lease(self):
        require(os.geteuid() == 0)
        require(self.journal.assert_lease())

    def receipt(self):
        R = self.R
        raw_intent = self.C.read(R.DIRECTORY / 'intent.json', mode=0o400)
        raw_receipt = self.C.read(R.DIRECTORY / 'receipt.json', mode=0o400)
        intent, receipt = json.loads(raw_intent), json.loads(raw_receipt)
        require(isinstance(intent, dict) and isinstance(receipt, dict))
        before, after = intent['before'], receipt['after']
        R.preserve(before, after)
        require(before['newState'] is None)
        require(intent == {'format': 'ido-session-startup-review-v1', 'sourceSha256': R.EXPECTED_NODE_SHA,
                           'progressSha256': R.PROGRESS_SHA, 'probeId': R.NEW_PROBE,
                           'before': before, 'maximumAdditionalCalls': 1})
        require(receipt == {'format': 'ido-session-startup-review-v1', 'status': 'accepted', 'probeId': R.NEW_PROBE,
                            'before': before, 'after': after, 'sourceSha256': R.EXPECTED_NODE_SHA,
                            'moderationPostsTotal': 1, 'modelCalls': 0, 'serviceSwitches': 0,
                            'historicalReceiptsPreserved': True, 'budgetReset': False})
        return {'intentSha256': R.sha(raw_intent), 'receiptSha256': R.sha(raw_receipt), 'snapshot': after}

    def current(self):
        snapshot = self.R.snapshot(SimpleNamespace(database=self.database))
        self.R.validate(snapshot, after=True)
        row_sha = self.database("SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') "
                                "FROM ai_agent_safety_reviews r WHERE data_id='" + snapshot['acceptanceId'] + "';")
        require(isinstance(row_sha, str) and re.fullmatch('[a-f0-9]{64}', row_sha) is not None)
        return snapshot, row_sha

    def verify(self, source):
        require(source in ('live', 'preserved'))
        self.lease()
        receipt = self.receipt()
        exists = self.path.exists() or self.path.is_symlink()
        if not exists:
            require(source == 'live' and self.journal.read_entry() is None)
            snapshot, row_sha = self.current()
            require(snapshot == receipt['snapshot'])
            record = {'format': 'ido-session-review-evidence-v1', **receipt, 'reviewRowSha256': row_sha}
            self.lease()
            require(self.receipt() == receipt)
            fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(self.C.canonical(record) + b'\n')
                os.fchmod(stream.fileno(), 0o400)
                stream.flush()
                os.fsync(stream.fileno())
            self.C.fsync_directory(self.C.PRIVATE)
        record = json.loads(self.C.read(self.path, mode=0o400))
        require(isinstance(record, dict) and set(record) == {
            'format', 'intentSha256', 'receiptSha256', 'snapshot', 'reviewRowSha256'})
        require(record['format'] == 'ido-session-review-evidence-v1'
                and all(record[k] == receipt[k] for k in receipt)
                and isinstance(record['reviewRowSha256'], str)
                and re.fullmatch('[a-f0-9]{64}', record['reviewRowSha256']) is not None)
        if source == 'live':
            snapshot, row_sha = self.current()
            require(snapshot == record['snapshot'] and row_sha == record['reviewRowSha256'])
        # Offline verification authenticates retained files, not database state.
        # A final live check after startup must precede reopening admission.
        self.lease()
        require(self.receipt() == receipt)
        return True
