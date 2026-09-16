"""Bound same-schema media repair switch to an already accepted review reference.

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

DELIVERY = Path('/srv/ido-mobile-candidate-v1/media-repair-control-20260916-v1')
FIELD = 'mediaRepairActivation'
SOURCE_PROGRESS = '6e19a20f6518fdb89447d090740fa686d3dec6ad07c00106f39e1f1ba2fefe30'
PRIOR = Path('/srv/ido-mobile-candidate-v1/management-switch-20260913-v2/switch-management-runtime.py')
PRIOR_SHA = '913e80ef63a0e6fe8aea16acf34b61bd0db32497e82243a94f2c12cb978cc45a'
PRIOR_DELIVERY = '546197ecc00b05110d8942b5a98b7799cffb50f887e007515b5d8ff8494b4d0d'
FILES = {'switch-media-runtime.py', 'derive-runtime.py'}


def require(value, code='MEDIA_SWITCH_REFUSED'):
    if not value:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def history(value):
    return {key: value for key, value in value.items() if key not in (FIELD, 'revision', 'phase')}


def validate_progress(value, pin):
    entry = value.get(FIELD)
    if entry is None:
        require(value['revision'] == 214 and value['phase'] == 'opened'
                and sha(canonical(value)) == SOURCE_PROGRESS, 'MEDIA_SWITCH_BASELINE_CHANGED')
    else:
        require(entry['deliverySha256'] == pin and entry['sourceProgressSha256'] == SOURCE_PROGRESS
                and entry['parentSha256'] == sha(canonical(history(value))),
                'MEDIA_SWITCH_RESUME_CONFLICT')


def may_start(entry):
    require(not any(event['stage'] == 'start-intent' for event in entry.get('events', [])),
            'MEDIA_SWITCH_ALREADY_ATTEMPTED_USE_FINISH')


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
    require(descriptor['format'] == 'ido-media-repair-control-v1' and set(descriptor['files']) == FILES)
    sources = {name: public(name) for name in FILES}
    require(all(descriptor['files'][k] == {'bytes': len(v), 'sha256': sha(v)} for k, v in sources.items()))
    for path in (PRIOR.parent, *PRIOR.parent.parents):
        st = path.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022)
    st = PRIOR.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o022)
    old_source = PRIOR.read_bytes()
    require(sha(old_source) == PRIOR_SHA, 'MEDIA_PRIOR_CHANGED')
    prior = load(PRIOR, old_source).operator(PRIOR_DELIVERY)
    derive = load(DELIVERY / 'derive-runtime.py', sources['derive-runtime.py'])
    C = prior.n.C
    expected = derive.derive(lambda name: C.read(Path(derive.BEFORE) / name),
        api_image=descriptor['apiImage'], source_commit=descriptor['sourceCommit'])
    require(sha(expected['ai-deployment-manifest.json']) == descriptor['manifestSha256'])
    for name, content in expected.items():
        require(C.read(Path(derive.AFTER) / name) == content, 'MEDIA_SWITCH_DERIVED_FILE_CHANGED')

    class Switch(type(prior)):
        def __init__(self):
            self.__dict__.update(prior.__dict__)
            self.before, self.after = Path(derive.BEFORE), Path(derive.AFTER)
            self.d, self.previous = prior.n, prior.following
            self.R.BEFORE, self.R.AFTER = self.before, self.after
            self.R.SOURCE_SCHEMA = self.R.TARGET_SCHEMA = '0123_management_account_domains'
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
            require((first.st_dev, first.st_ino) == (second.st_dev, second.st_ino), 'MEDIA_SWITCH_LOCK_CHANGED')
            actual = json.loads(self.C.read(self.progress.path, mode=0o600))
            require(actual == self.progress.value and history(actual) == self.baseline)
            validate_progress(actual, self.pin)
            self.R.verify_units(self.d, self.n, self.old, self.authority)

        def update(self, stage, **values):
            self.assert_lease()
            entry = self.progress.value.get(FIELD, {})
            entry = {**entry, **values, 'stage': stage, 'deliverySha256': pin, 'sourceProgressSha256': SOURCE_PROGRESS,
                'parentSha256': sha(canonical(self.baseline)), 'manifestSha256': descriptor['manifestSha256'],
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
            require(all(n == 0 for n in value.values()), 'MEDIA_SWITCH_ACTIVE_WORK')

        def review_fresh(self):
            value = self.database("SELECT json_build_object('fresh',exists(select 1 from ai_agent_safety_reviews "
                "where data_id='" + derive.ACCEPTANCE + "' and state='completed' and decision='allow' and purpose='probe' "
                "and completed_at>clock_timestamp()-interval '23 hours 30 minutes' and completed_at<=clock_timestamp()));")
            require(value['fresh'] is True, 'MEDIA_SWITCH_FRESH_REVIEW_REQUIRED')

        def check(self):
            self.assert_lease()
            state, folder = self.state()
            require(state['status'] == 'ready', 'MEDIA_SWITCH_NOT_READY')
            self.ready(folder, self.C.module(folder / 'runtime/linux-admission.py').verify())
            self.queue_idle()
            self.review_fresh()
            self.schema_ready()
            self.management_ready()
            quota = self.inspect()
            initial = self.progress.value.get(FIELD, {}).get('initialQuota')
            require(initial is None or initial == quota, 'MEDIA_SWITCH_MODEL_BUDGET_CHANGED')
            return {'status': 'media-runtime-verified', 'schema': self.following['schema'],
                'runtime': str(folder), 'quotaPreserved': True, 'modelCalls': 0, 'moderationPosts': 0, 'databaseMigrations': 0}

        def schema_ready(self):
            value = self.database("SELECT coalesce(json_agg(t ORDER BY id),'[]') FROM (SELECT id,checksum FROM app_schema_migrations)t;")
            require(len(value) == 123 and sha(canonical(value)) ==
                'd32b1572d10abf8d002824148d194a2d19a78e458f3a31d328e38a261a71c049', 'MEDIA_SCHEMA_CHANGED')

        def management_ready(self):
            state, folder = self.state()
            require(folder in (self.before, self.after))
            cid = state['resources']['container']['identity-db']
            raw = self.C.docker(['exec', '-i', cid, 'psql', '-X', '--no-password', '-U', 'keycloak', '-d', 'keycloak', '-qAt', '-v', 'ON_ERROR_STOP=1'],
                b"BEGIN READ ONLY; SELECT count(*) FROM realm WHERE name IN ('ido-store','ido-platform');ROLLBACK;")
            require(raw.strip() == b'2', 'MANAGEMENT_REALMS_NOT_READY')
            import ssl
            for path, realm in [('/manage/', None),
                ('/mobile-candidate/auth/realms/ido-store/.well-known/openid-configuration', 'ido-store'),
                ('/mobile-candidate/auth/realms/ido-platform/.well-known/openid-configuration', 'ido-platform')]:
                connection = self.old.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
                try:
                    connection.request('GET', path, headers={'Host': 'staging.fcztcx.com', 'Connection': 'close'})
                    response = connection.getresponse()
                    body = response.read(65537)
                    require(response.status == 200 and len(body) <= 65536, 'MANAGEMENT_HTTPS_NOT_READY')
                    if realm:
                        require(json.loads(body)['issuer'] == 'https://staging.fcztcx.com/mobile-candidate/auth/realms/' + realm)
                    else:
                        require(b'<html' in body.lower())
                finally:
                    connection.close()

        def finish(self):
            entry = self.progress.value.get(FIELD, {})
            require(any(e['stage'] == 'start-intent' for e in entry.get('events', [])), 'MEDIA_SWITCH_NO_START_INTENT')
            require(self.state()[1] == self.after, 'MEDIA_SWITCH_WRONG_RUNTIME')
            try:
                self.check()
                if not self.C.module(self.after / 'runtime/linux-admission.py').verify():
                    self.update('verified')
                    self.R.open_admission(self.C, self.after)
                result = self.check()
                if self.progress.value[FIELD]['stage'] != 'opened':
                    self.update('opened')
                return {**result, 'status': 'media-runtime-opened'}
            except Exception:
                self.close()
                self.update('repair-required')
                raise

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
    result = Switch()
    result.C.target()
    return result


def main():
    require(Path(__file__).absolute() == DELIVERY / 'switch-media-runtime.py' and os.geteuid() == 0)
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
        print(json.dumps({'status': 'media-switch-stopped', 'code': code if re.fullmatch('[A-Z][A-Z0-9_]{1,100}', code) else 'MEDIA_SWITCH_FAILED'}))
        raise SystemExit(1)
