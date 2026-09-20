"""Host composition and bounded root state reader; no CLI or implicit consent.

The outer loader must verify every supplied module/runtime, actual host and
installation. Authorization, read-only database and idle checks are mandatory
adapters, not permissive defaults. This file does not install or dispatch work.
"""
import copy
import os
import pwd
import stat

ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
PARTS = ('var', 'lib', 'ido-mobile-candidate-v1')
LIMIT = 16384
TEMPLATES = {
    'before': 'ee439bbc2ec17aa0f39e1976fe04a53990172ae8c959f84ce7e940657de98473',
    'after': 'fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484',
}


def require(value):
    if value is not True:
        raise ValueError('SESSION_HOST_REFUSED')


def account():
    value = pwd.getpwnam('ecs-user')
    require(value.pw_name == 'ecs-user' and value.pw_uid > 0 and value.pw_gid > 0
            and value.pw_dir == '/home/ecs-user')
    return value


def identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid)


def file_identity(value):
    return (*identity(value), value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)


class StateReader:
    """Read while the supervisor owns owner.lock; never steal/reacquire its lock."""
    def __init__(self, states):
        require(set(states) == {'before', 'after'})
        require(all(states[key].RUNTIME.TEMPLATE_SHA256 == pin for key, pin in TEMPLATES.items()))
        self.states = states

    def read(self):
        require(os.geteuid() == 0)
        owner = account()
        handles, links = [], []
        try:
            flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
            parent = os.open('/', flags)
            handles.append(parent)
            root = os.fstat(parent)
            require(stat.S_ISDIR(root.st_mode) and root.st_uid == 0 and not root.st_mode & 0o022)
            for index, name in enumerate(PARTS):
                child = os.open(name, flags, dir_fd=parent)
                handles.append(child)
                value = os.fstat(child)
                require(stat.S_ISDIR(value.st_mode) and not value.st_mode & 0o022)
                if index == len(PARTS) - 1:
                    require(value.st_uid == owner.pw_uid and value.st_gid == owner.pw_gid
                            and stat.S_IMODE(value.st_mode) == 0o700)
                else:
                    require(value.st_uid == 0)
                links.append((parent, name, child, identity(value)))
                parent = child
            fd = os.open('state.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
            handles.append(fd)
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == owner.pw_uid
                    and before.st_gid == owner.pw_gid and stat.S_IMODE(before.st_mode) == 0o600
                    and before.st_nlink == 1 and 1 <= before.st_size <= LIMIT)
            raw = bytearray()
            while len(raw) <= LIMIT:
                block = os.read(fd, min(4096, LIMIT + 1 - len(raw)))
                if not block:
                    break
                raw.extend(block)
            require(len(raw) == before.st_size and file_identity(before) == file_identity(os.fstat(fd))
                    == file_identity(os.stat('state.json', dir_fd=parent, follow_symlinks=False)))
            value = self.states['before'].RUNTIME.decode(bytes(raw), LIMIT)
            candidates = [module for module in self.states.values()
                          if module.RUNTIME.TEMPLATE_SHA256 == value.get('runtimeTemplateSha256')]
            require(len(candidates) == 1)
            result = candidates[0].validate(value, ID, AUTHORITY)
            for folder, name, child, expected in links:
                require(identity(os.fstat(child)) == expected
                        == identity(os.stat(name, dir_fd=folder, follow_symlinks=False)))
            require(file_identity(before) == file_identity(os.stat('state.json', dir_fd=parent, follow_symlinks=False)))
            require(account() == owner)
            return result
        finally:
            for fd in reversed(handles):
                os.close(fd)


class Host:
    def __init__(self, common, modules, runtimes, admission_modules, binding, authorization, database, idle):
        require(set(runtimes) == {'before', 'after'} and callable(authorization)
                and callable(database) and callable(idle))
        require(all(runtimes[key]['manifest']['newTemplateSha256'] == pin for key, pin in TEMPLATES.items()))
        self.C, self.modules, self.runtimes, self.binding = common, modules, runtimes, binding
        self.authorization, self.database, self.idle = authorization, database, idle
        self.reader = StateReader({key: value['state'] for key, value in runtimes.items()})
        self.operator = None
        self.gate = modules['admission'].Admission(common, admission_modules, self.selected, self.admission_guard)
        self.health = modules['health'].RuntimeHealth(common, binding, runtimes, self.reader.read, self.admission)

    def attach(self, operator):
        require(self.operator is None and operator.host is self and operator.transition_worker is None)
        require(operator.journal.assert_lease())
        self.evidence = self.modules['evidence'].ReviewEvidence(self.C, operator.journal, self.modules['renewal'], self.database)
        worker = self.modules['worker'].StateTransitionWorker(self.C, operator.journal.progress.fd, self.reader.read)
        operator.transition_worker = worker
        self.operator = operator
        return operator

    def authorize(self, plan, mode):
        require(self.operator is not None and plan == self.operator.plan and mode in ('apply', 'recover', 'finish'))
        require(self.authorization(copy.deepcopy(plan), mode))
        return True

    def verify_public_files(self, plan):
        return self.binding.verify_public_files(plan)

    def selected(self):
        value = self.reader.read()
        candidates = [key for key, runtime in self.runtimes.items()
                      if runtime['manifest']['newTemplateSha256'] == value['runtimeTemplateSha256']]
        require(len(candidates) == 1)
        return candidates[0]

    def admission(self):
        return self.gate.admission()

    def set_admission(self, opened):
        return self.gate.set_admission(opened)

    def verify_ready(self, which, opened):
        return self.health.verify_ready(which, opened)

    def verify_all_stopped(self):
        return self.health.verify_all_stopped()

    def verify_effective_units(self, which):
        return self.binding.verify_effective_units(which)

    def verify_review_and_budget(self, source):
        return self.evidence.verify(source)

    def verify_idle(self):
        before = self.reader.read()
        require(before['status'] == 'ready' and before['pending'] is None)
        require(self.idle(copy.deepcopy(before)))
        require(self.reader.read() == before)
        return True

    def verify_candidate_state(self):
        require(self.selected() == 'after')
        return True

    def verify_selectable_state(self):
        current = self.reader.read()
        require(current['status'] == 'stopped' and current['pending'] is None
                and current['resources']['container'] == {} and current['resources']['network'] == {}
                and current['resources']['volume'] == {role: 'ido-mobile-candidate-v1-' + ID + '-' + role
                                                       for role in ('app-db', 'identity-db')})
        return True

    def admission_guard(self, opened, which):
        op = self.operator
        require(op is not None and type(opened) is bool)
        require(op.assert_lease_and_plan(op.plan))
        self.authorize(op.plan, op.mode)
        entry = op.read_entry()
        require(entry is not None and self.selected() == which)
        if opened:
            require(entry['originalAdmissionOpen'])
            if entry['stopAttempted']:
                require(which == 'after' and entry['stage'] == 'open-intent')
                require(op.verify_restart_prerequisites(op.plan))
                require(op.verify_candidate_selected())
                require(op.verify_candidate_ready(False))
            else:
                require(which == 'before' and entry['stage'] in ('prepared', 'close-intent', 'closed'))
                require(op.verify_original_running(False))
        # Owned failure cleanup may close with an expired review; no reopening.
        return True


def build(common, progress, modules, runtimes, admission_modules, binding, authorization, database, idle, sample):
    host = Host(common, modules, runtimes, admission_modules, binding, authorization, database, idle)
    operator = modules['operator'].SwitchOperator(modules, common, progress, host, binding.baseline_units(), sample)
    return host.attach(operator)


def build_with_database(common, progress, modules, runtimes, admission_modules, binding, authorization, sample):
    """Wire fixed SQL/idle adapters; still requires verified installation/consent."""
    attached = {}
    operator = build(common, progress, modules, runtimes, admission_modules, binding, authorization,
                     lambda sql: attached['database'].database(sql),
                     lambda state: attached['database'].verify_idle(state), sample)
    def guard():
        require(operator.assert_lease_and_plan(operator.plan))
        require(operator.host.authorize(operator.plan, operator.mode))
        return True
    attached['database'] = modules['database'].Database(common, runtimes, operator.host.reader.read,
                                                       guard, modules['renewal'], modules['window'])
    return operator
