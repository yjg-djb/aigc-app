"""Read-only stop guard over the verified installed 0123 context and existing Progress.

Does not close admission, stop services, write stop intent or authorize maintenance.
The caller must keep Progress open throughout use; context comes from verified loader.
"""
import json
import os
import stat

TEMPLATE = '41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0'
MANIFEST = '426b0e8e90f0421c72b4cdf6e3374133b62970816ced53728016c0b4bcf3f4e5'


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_RUNTIME_STOP_REQUIRED')


class RuntimeStopGuard:
    def __init__(self, context, progress):
        self.context, self.C, self.progress = context, context['common'], progress
        modules, runtimes = context['modules'], context['runtimes']
        require(set(runtimes) == {'before', 'after'})
        require(runtimes['after']['manifest']['newTemplateSha256'] == TEMPLATE
                and runtimes['after']['manifest']['schema'] == '0123_management_account_domains')
        require(modules['operator'].F.PLAN['afterManifest'] == MANIFEST)
        self.reader = modules['host'].StateReader({key: runtime['state'] for key, runtime in runtimes.items()})
        self.health = modules['health'].RuntimeHealth(self.C, context['binding'], runtimes, self.reader.read, self.admission)
        self.assert_lease()

    def assert_lease(self):
        import fcntl
        require(self.progress.fd is not None and self.progress.path == self.C.PRIVATE / 'progress.json')
        self.C.directory(self.C.PRIVATE)
        require(stat.S_IMODE(self.C.PRIVATE.lstat().st_mode) == 0o700)
        opened = os.fstat(self.progress.fd)
        named = (self.C.PRIVATE / 'lock').lstat()
        require(stat.S_ISREG(opened.st_mode) and opened.st_uid == 0 and opened.st_nlink == 1
                and stat.S_IMODE(opened.st_mode) == 0o600 and not stat.S_ISLNK(named.st_mode)
                and (opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
        fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(json.loads(self.C.read(self.progress.path, mode=0o600)) == self.progress.value)
        return True

    def state(self):
        state = self.reader.read()
        require(state['runtimeTemplateSha256'] == TEMPLATE)
        runtime = self.context['runtimes']['after']
        runtime['state'].validate(state, self.C.ID, self.context['modules']['health'].AUTHORITY)
        return state

    def admission(self):
        # Read both fixed, verified gate directories; no admission mutator is exposed.
        directories = self.context['modules']['admission'].DIRECTORIES
        require(set(directories) == set(self.context['gates']) == {'before', 'after'})
        values = {key: self.context['gates'][key].verify(directories[key]) for key in directories}
        require(values['before'] is False and type(values['after']) is bool)
        return values['after']

    def observe(self):
        self.assert_lease()
        before = self.state()
        opened = self.admission()
        require(self.state() == before and self.admission() is opened)
        self.assert_lease()
        return {'runtimeStatus': before['status'], 'admissionOpen': opened, 'runtimeTemplateSha256': TEMPLATE}

    def verify(self):
        self.assert_lease()
        before = self.state()
        require(self.health.verify_all_stopped() is True)
        require(self.state() == before)
        self.assert_lease()
        return True
