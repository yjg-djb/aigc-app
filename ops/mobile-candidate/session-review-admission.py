"""Fixed old/new root-owned admission files. No CLI or automatic authorization.
guard(opened, which) must authenticate the maintenance lease and operation.
Verified admission modules are supplied by the host loader.
"""
import os
from pathlib import Path
import secrets

DIRECTORIES = {
    'before': Path('/srv/ido-mobile-candidate-v1/management-20260913-v2/admission'),
    'after': Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1/admission'),
}


def require(value):
    if value is not True:
        raise ValueError('SESSION_ADMISSION_REFUSED')


class Admission:
    def __init__(self, common, modules, selected, guard):
        require(set(modules) == set(DIRECTORIES))
        require(modules['before'].RECORD == modules['after'].RECORD)
        self.C, self.modules, self.selected, self.guard = common, modules, selected, guard

    def states(self):
        return {which: module.verify(DIRECTORIES[which]) for which, module in self.modules.items()}

    def admission(self):
        which = self.selected()
        require(which in DIRECTORIES)
        states = self.states()
        require(all(not value for name, value in states.items() if name != which))
        return states[which]

    def set_admission(self, opened):
        require(os.geteuid() == 0 and type(opened) is bool)
        which = self.selected()
        require(which in DIRECTORIES)
        require(self.guard(opened, which))
        states = self.states()  # Reject foreign or malformed files before writes.
        if not opened:
            for name, was_open in states.items():
                if was_open:
                    require(self.guard(False, which))
                    require(self.modules[name].verify(DIRECTORIES[name]))
                    os.unlink(DIRECTORIES[name] / 'open.json')
                    self.C.fsync_directory(DIRECTORIES[name])
            require(not any(self.states().values()))
            return True
        require(all(not value for name, value in states.items() if name != which))
        if states[which]:
            return True
        directory = DIRECTORIES[which]
        temporary = directory.parent / ('.session-admission-' + secrets.token_hex(16))
        created = False
        try:
            fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400)
            created = True
            with os.fdopen(fd, 'wb') as stream:
                stream.write(self.modules[which].RECORD)
                os.fchmod(stream.fileno(), 0o444)
                stream.flush()
                os.fsync(stream.fileno())
            require(self.guard(True, which))
            require(self.selected() == which and not any(self.states().values()))
            # Atomic no-overwrite publication. A crash before unlinking the
            # staging hardlink leaves nlink=2 and is rejected by verify().
            os.link(temporary, directory / 'open.json', follow_symlinks=False)
            os.unlink(temporary)
            created = False
            self.C.fsync_directory(directory.parent)
            self.C.fsync_directory(directory)
            require(self.admission() is True)
            return True
        finally:
            if created:
                try:
                    os.unlink(temporary)
                except FileNotFoundError:
                    pass  # Only our exclusive staging filename is eligible.
