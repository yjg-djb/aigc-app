"""Bound restart-proof clock window, including while the database is stopped.

No provider calls, CLI, credential reads or authorization grants. Host adapter
must hold the lease, authenticate the database/receipt, persist this evidence
root-only and immutable, and preserve other restart prerequisites separately.
"""
import copy
import math
import json
import os
from pathlib import Path
import re
import time

ACCEPTANCE = 'eea063f154921f66f332061acf00c4487434d8877954fa18ba94a8949b3dd711'
SCOPE = '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528'
TEMPLATE = 'fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484'
DAY = 86400
WINDOW = 1800
SKEW = 2
RESERVE = {'prepare': 1800, 'stop': 1500, 'select': 1200, 'start': 900, 'finish': 300}
SQL = """SELECT json_build_object(
 'databaseNow',extract(epoch from statement_timestamp()),
 'acceptanceId',data_id,'scopeHash',scope_hash,'state',state,
 'purpose',purpose,'decision',decision,'completedAt',extract(epoch from completed_at))
 FROM ai_agent_safety_reviews WHERE data_id='""" + ACCEPTANCE + "';"


def require(value):
    if value is not True:
        raise ValueError('SESSION_REVIEW_TIME_WINDOW_REFUSED')


def number(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def clock():
    boot = Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    first = time.clock_gettime(time.CLOCK_BOOTTIME)
    wall = time.time()
    last = time.clock_gettime(time.CLOCK_BOOTTIME)
    require(last - first <= 0.1)
    return {'bootId': boot, 'uptime': first, 'wall': wall}


def validate_clock(value):
    require(isinstance(value, dict) and set(value) == {'bootId', 'uptime', 'wall'})
    require(isinstance(value['bootId'], str) and re.fullmatch('[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}', value['bootId']) is not None)
    require(number(value['uptime']) and number(value['wall']))


def elapsed(before, after):
    validate_clock(before)
    validate_clock(after)
    require(before['bootId'] == after['bootId'])
    duration = after['uptime'] - before['uptime']
    require(duration >= 0 and abs(after['wall'] - before['wall'] - duration) <= SKEW)
    return duration


def build(proof, before, after, plan):
    require(plan.get('acceptanceId') == ACCEPTANCE and plan.get('afterTemplate') == TEMPLATE)
    duration = elapsed(before, after)
    require(duration <= 15)
    require(isinstance(proof, dict) and set(proof) == {
        'databaseNow', 'acceptanceId', 'scopeHash', 'state', 'purpose', 'decision', 'completedAt'})
    require(proof['acceptanceId'] == ACCEPTANCE and proof['scopeHash'] == SCOPE
            and proof['state'] == 'completed' and proof['purpose'] == 'probe' and proof['decision'] == 'allow')
    require(number(proof['completedAt']) and number(proof['databaseNow']))
    age = proof['databaseNow'] - proof['completedAt']
    require(0 <= age < DAY)
    require(before['wall'] - SKEW <= proof['databaseNow'] <= after['wall'] + SKEW)
    # Anchor at the beginning of the query, so its whole latency is subtracted.
    # Keep five minutes before the provider proof's strict 24-hour expiry.
    deadline = min(after['uptime'] + WINDOW, before['uptime'] + DAY - age - 300 - SKEW)
    return {'format': 'ido-session-review-clock-v1', 'plan': copy.deepcopy(plan),
            'proof': copy.deepcopy(proof), 'before': copy.deepcopy(before), 'after': copy.deepcopy(after),
            'deadlineUptime': deadline}


def capture(database, plan, sample=clock):
    before = sample()
    proof = database(SQL)  # Trusted adapter uses a bounded READ ONLY transaction.
    after = sample()
    evidence = build(proof, before, after, plan)
    check(evidence, plan, 'prepare', after)
    return evidence


def check(evidence, plan, action, now=None):
    require(action in RESERVE)
    require(isinstance(evidence, dict) and set(evidence) == {
        'format', 'plan', 'proof', 'before', 'after', 'deadlineUptime'})
    require(evidence['plan'] == plan)
    require(evidence == build(evidence['proof'], evidence['before'], evidence['after'], plan))
    current = clock() if now is None else now
    elapsed(evidence['after'], current)
    # Query latency consumes proof lifetime. Two-second tolerance is ONLY
    # clock-sampling skew, never a grace period past the expiry/deadline.
    require(evidence['deadlineUptime'] - current['uptime'] >= RESERVE[action])
    return True


class RestartWindow:
    """Immutable evidence stored beside the deployment journal, under its lock.
    Existing evidence is never refreshed. Expiry requires operator handoff.
    """
    def __init__(self, common, journal, plan, sample=clock):
        self.C, self.journal = common, journal
        self.plan, self.sample = copy.deepcopy(plan), sample
        self.path = common.PRIVATE / 'session-review-clock.json'

    def lease(self):
        require(os.geteuid() == 0)
        require(self.journal.assert_lease())

    def verify(self, action):
        self.lease()
        evidence = json.loads(self.C.read(self.path, mode=0o400))
        check(evidence, self.plan, action, self.sample())
        self.lease()
        return True

    def prepare(self, database):
        self.lease()
        if self.path.exists() or self.path.is_symlink():
            return self.verify('stop')
        require(self.journal.read_entry() is None)
        evidence = capture(database, self.plan, self.sample)
        self.lease()
        # Exclusive creation: a failed write remains evidence of an attempt,
        # never permission to query again and reset the local window.
        fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(self.C.canonical(evidence) + b'\n')
            os.fchmod(stream.fileno(), 0o400)
            stream.flush()
            os.fsync(stream.fileno())
        self.C.fsync_directory(self.C.PRIVATE)
        return self.verify('stop')
