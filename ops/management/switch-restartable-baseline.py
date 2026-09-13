"""Bound same-image/schema switch to an already accepted review reference.

No provider invocation, migration, backup restore or account creation. An
uncertain startup is reconciled with finish; apply never repeats a startup.
"""
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import types

DELIVERY = Path('/srv/ido-mobile-candidate-v1/management-restart-control-20260913-v1')
FIELD = 'managementReviewActivation'
SOURCE_PROGRESS = '1eb6a40c0b953f139275a78e5c9cf5642d42351c97d5f7d48c8e8cd4f306202f'
SOURCE_HISTORY = '7f6634e773bbca860ffd58fdd1a1c8220b57d0f426ed5666c84d8bf35174c3c0'
FILES = {'switch-restartable-baseline.py', 'derive-restartable-baseline.py', 'renew-startup-review.py'}


def require(value, code='MANAGEMENT_RESTART_SWITCH_REFUSED'):
    if not value:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def history(value):
    return {key: value for key, value in value.items() if key not in (FIELD, 'revision', 'phase')}


def validate_progress(value, pin):
    require(sha(canonical(history(value))) == SOURCE_HISTORY, 'MANAGEMENT_RESTART_HISTORY_CHANGED')
    entry = value.get(FIELD)
    if entry is None:
        require(value['revision'] == 197 and value['phase'] == 'opened'
                and sha(canonical(value)) == SOURCE_PROGRESS, 'MANAGEMENT_RESTART_BASELINE_CHANGED')
    else:
        require(entry['deliverySha256'] == pin and entry['sourceProgressSha256'] == SOURCE_PROGRESS,
                'MANAGEMENT_RESTART_RESUME_CONFLICT')


def may_start(entry):
    require(not any(event['stage'] == 'start-intent' for event in entry.get('events', [])),
            'MANAGEMENT_RESTART_ALREADY_ATTEMPTED_USE_FINISH')


def load(path, raw):
    value = types.ModuleType('management_' + path.stem.replace('-', '_'))
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def operator(pin):
    # A root-only reader is bootstrapped without importing unverified files.
    import stat
    for path in (DELIVERY, *DELIVERY.parents):
        st = path.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022)
    def public(name):
        path = DELIVERY / name
        st = path.lstat()
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o022)
        return path.read_bytes()
    raw = public('delivery.json')
    require(sha(raw) == pin)
    descriptor = json.loads(raw)
    require(descriptor['format'] == 'ido-management-restart-control-v1' and set(descriptor['files']) == FILES)
    sources = {name: public(name) for name in FILES}
    require(all(descriptor['files'][k] == {'bytes': len(v), 'sha256': sha(v)} for k, v in sources.items()))
    prior = load(DELIVERY / 'renew-startup-review.py', sources['renew-startup-review.py']).load_control()
    derive = load(DELIVERY / 'derive-restartable-baseline.py', sources['derive-restartable-baseline.py'])
    C = prior.n.C
    expected = derive.derive(lambda name: C.read(Path(derive.BEFORE) / name))
    require(sha(expected['ai-deployment-manifest.json']) == descriptor['manifestSha256'])
    for name, content in expected.items():
        require(C.read(Path(derive.AFTER) / name) == content, 'MANAGEMENT_RESTART_DERIVED_FILE_CHANGED')

    class Switch(type(prior)):
        def __init__(self):
            self.__dict__.update(prior.__dict__)
            self.before, self.after = Path(derive.BEFORE), Path(derive.AFTER)
            self.d, self.previous = prior.n, prior.following
            self.R.BEFORE, self.R.AFTER = self.before, self.after
            self.R.SOURCE_SCHEMA = self.R.TARGET_SCHEMA = '0121_display_try_on_v2_candidate'
            self.n, self.following = self.R.load_runtime(self.after, descriptor['manifestSha256'], sha(expected['deploy.py']))
            self.C, self.pin, self.progress = self.d.C, pin, None

        def acquire(self):
            self.progress = self.C.Progress(self.parent.control.ROOT_PIN)
            validate_progress(self.progress.value, self.pin)
            self.baseline = copy.deepcopy(history(self.progress.value))
            self.assert_lease()

        def assert_lease(self):
            import fcntl
            require(self.progress.fd is not None)
            fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            first, second = os.fstat(self.progress.fd), (self.C.PRIVATE / 'lock').lstat()
            require((first.st_dev, first.st_ino) == (second.st_dev, second.st_ino), 'MANAGEMENT_RESTART_LOCK_CHANGED')
            actual = json.loads(self.C.read(self.progress.path, mode=0o600))
            require(actual == self.progress.value and history(actual) == self.baseline)
            validate_progress(actual, self.pin)
            self.R.verify_units(self.d, self.n, self.old, self.authority)

        def update(self, stage, **values):
            self.assert_lease()
            entry = self.progress.value.get(FIELD, {})
            entry = {**entry, **values, 'stage': stage, 'deliverySha256': pin, 'sourceProgressSha256': SOURCE_PROGRESS,
                'events': [*entry.get('events', []), {'stage': stage, 'revision': self.progress.value['revision'] + 1}]}
            self.progress.set('opened' if stage == 'opened' else 'runtime-installed', **{FIELD: entry})

        def queue_idle(self):
            value = self.database("""SELECT json_build_object(
              'jobs',(SELECT count(*) FROM ai_generation_jobs WHERE status IN('queued','processing','cancel_requested')),
              'agent',(SELECT count(*) FROM agent_runtime_tasks WHERE status IN('queued','running')),
              'text',(SELECT count(*) FROM ai_designer_turns WHERE state IN('queued','running')),
              'personal',(SELECT count(*) FROM ai_personal_try_on_media WHERE state IN('reviewing','publishing')),
              'refunds',(SELECT count(*) FROM payment_refunds WHERE status IN('pending','processing')),
              'queries',(SELECT count(*) FROM payment_query_jobs WHERE status IN('leased','processing','running')));""")
            require(all(n == 0 for n in value.values()), 'MANAGEMENT_RESTART_ACTIVE_WORK')

        def review_fresh(self):
            value = self.database("SELECT json_build_object('fresh',exists(select 1 from ai_agent_safety_reviews "
                "where data_id='" + derive.ACCEPTANCE + "' and state='completed' and decision='allow' and purpose='probe' "
                "and completed_at>clock_timestamp()-interval '23 hours 30 minutes' and completed_at<=clock_timestamp()));")
            require(value['fresh'] is True, 'MANAGEMENT_RESTART_FRESH_REVIEW_REQUIRED')

        def check(self):
            self.assert_lease()
            state, folder = self.state()
            require(state['status'] == 'ready', 'MANAGEMENT_RESTART_NOT_READY')
            self.ready(folder, self.C.module(folder / 'runtime/linux-admission.py').verify())
            self.queue_idle()
            self.review_fresh()
            quota = self.inspect()
            initial = self.progress.value.get(FIELD, {}).get('initialQuota')
            require(initial is None or initial == quota, 'MANAGEMENT_RESTART_MODEL_BUDGET_CHANGED')
            return {'status': 'restartable-baseline-verified', 'schema': self.following['schema'],
                'runtime': str(folder), 'quotaPreserved': True, 'modelCalls': 0, 'moderationPosts': 0, 'databaseMigrations': 0}

        def finish(self):
            entry = self.progress.value.get(FIELD, {})
            require(any(e['stage'] == 'start-intent' for e in entry.get('events', [])), 'MANAGEMENT_RESTART_NO_START_INTENT')
            require(self.state()[1] == self.after, 'MANAGEMENT_RESTART_WRONG_RUNTIME')
            self.check()
            if not self.C.module(self.after / 'runtime/linux-admission.py').verify():
                self.update('verified')
                self.R.open_admission(self.C, self.after)
            result = self.check()
            if self.progress.value[FIELD]['stage'] != 'opened':
                self.update('opened')
            return {**result, 'status': 'restartable-baseline-opened'}

        def apply(self):
            entry = self.progress.value.get(FIELD, {})
            may_start(entry)
            if not entry:
                self.check()
                require(self.state()[1] == self.before)
                self.update('prepared', initialQuota=self.inspect())
            try:
                self.close()
                if self.state()[0]['status'] == 'ready':
                    self.queue_idle()
                    self.review_fresh()
                    self.update('stopping')
                    self.old.stop_owned()
                self.R.stopped(self.state()[0])
                if self.state()[1] != self.after:
                    self.transition(True)
                self.R.set_units(self.C, self.d, self.n, self.old, self.authority, True)
                require(self.old.systemctl('show', self.d.MAIN, '--property=Restart', '--value').strip() == b'no')
                self.update('start-intent')
                self.old.reset_failed_owned()
                self.old.systemctl('start', self.d.MAIN, timeout=630)
                self.update('started')
                return self.finish()
            except Exception:
                self.close()
                self.update('repair-required')
                raise
    return Switch()


def main():
    require(Path(__file__).absolute() == DELIVERY / 'switch-restartable-baseline.py' and os.geteuid() == 0)
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['check', 'apply', 'finish'])
    parser.add_argument('--delivery-sha256', required=True)
    args = parser.parse_args()
    require(re.fullmatch('[a-f0-9]{64}', args.delivery_sha256))
    op = operator(args.delivery_sha256)
    try:
        op.acquire()
        print(json.dumps(getattr(op, args.mode)()), flush=True)
    finally:
        if op.progress:
            op.progress.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        code = str(error)
        print(json.dumps({'status': 'restart-switch-stopped', 'code': code if re.fullmatch('[A-Z][A-Z0-9_]{1,100}', code) else 'MANAGEMENT_RESTART_FAILED'}))
        raise SystemExit(1)
