"""Linux unit selection component; no CLI, start, stop or migration entrypoint.

The caller holds the existing maintenance lease, has persisted select-intent,
and supplies verified baseline unit/theme bytes. This is not a full host adapter.
"""
import os
from pathlib import Path
import secrets
import stat

ROOT = Path('/etc/systemd/system')
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
UNITS = (MAIN, RECOVERY)
DROPIN = '90-ido-ai-experience.conf'
THEME = '80-ido-login-theme.conf'
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
BEFORE = '/srv/ido-mobile-candidate-v1/management-20260913-v2'
AFTER = '/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1'


def require(value):
    if value is not True:
        raise ValueError('SESSION_UNIT_SELECTION_REFUSED')


def dropins(folder):
    require(folder in (BEFORE, AFTER))
    runner = '/usr/bin/python3 -I -B ' + folder + '/runtime/linux-runner.py'
    run = runner + ' --run ' + ID + ' ' + AUTHORITY
    recover = runner + ' --recover ' + ID + ' ' + AUTHORITY
    return {
        MAIN: ('[Unit]\nRequires=ido-alipay-signer.service\nAfter=ido-alipay-signer.service\n'
               '[Service]\nLoadCredentialEncrypted=ai:/etc/ido-mobile-candidate-v1/ai.cred\n'
               'ExecStart=\nExecStart=' + run + '\nRestart=no\nExecStopPost=\nExecStopPost=' + recover + '\n').encode(),
        RECOVERY: ('[Service]\nExecStart=\nExecStart=' + recover + '\n').encode(),
    }


class UnitSelection:
    def __init__(self, common, systemctl, guard, baseline):
        """guard verifies lease, durable intent, closed gate, stopped runtime,
        candidate state binding and fresh restart prerequisites on EVERY call.
        baseline maps exact unit names to verified {'unit': bytes, 'theme': bytes}.
        common is the hash-verified deployment-common module.
        """
        require(set(baseline) == set(UNITS))
        require(all(set(v) == {'unit', 'theme'} and all(type(b) is bytes and b for b in v.values())
                    for v in baseline.values()))
        self.C, self.systemctl, self.guard = common, systemctl, guard
        self.baseline = {k: dict(v) for k, v in baseline.items()}

    def check(self):
        require(self.guard())
        for unit in UNITS:
            value = self.systemctl('show', unit, '--property=ActiveState', '--value').strip()
            require(value in (b'inactive', b'failed'))
        require(self.guard())

    def inspect(self):
        self.check()
        for parent in (ROOT, *ROOT.parents):
            self.C.directory(parent)
        current = {}
        for unit in UNITS:
            folder = ROOT / (unit + '.d')
            self.C.directory(folder)
            require({p.name for p in folder.iterdir()} == {THEME, DROPIN})
            require(self.C.read(ROOT / unit) == self.baseline[unit]['unit'])
            require(self.C.read(folder / THEME) == self.baseline[unit]['theme'])
            raw = self.C.read(folder / DROPIN, mode=0o644)
            require(raw in (dropins(BEFORE)[unit], dropins(AFTER)[unit]))
            current[unit] = raw
        return current

    def replace(self, unit, expected, content):
        self.check()
        folder = ROOT / (unit + '.d')
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
        temporary = '.session-unit-' + secrets.token_hex(16)
        created = False
        try:
            opened, named = os.fstat(fd), folder.lstat()
            require((opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
            require(stat.S_ISDIR(opened.st_mode) and opened.st_uid == 0 and not opened.st_mode & 0o022)
            require(self.C.read(folder / DROPIN, mode=0o644) == expected)
            out = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                          0o600, dir_fd=fd)
            created = True
            with os.fdopen(out, 'wb') as stream:
                stream.write(content)
                os.fchmod(stream.fileno(), 0o644)
                stream.flush()
                os.fsync(stream.fileno())
            self.check()
            named = folder.lstat()
            require((opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
            require(self.C.read(folder / DROPIN, mode=0o644) == expected)
            os.replace(temporary, DROPIN, src_dir_fd=fd, dst_dir_fd=fd)
            created = False
            os.fsync(fd)
        finally:
            try:
                if created:
                    try:
                        os.unlink(temporary, dir_fd=fd)
                    except FileNotFoundError:
                        pass  # Only this call's exclusively created file.
            finally:
                os.close(fd)

    def select_candidate(self):
        self.inspect()  # Validate BOTH units before the first write.
        for unit in UNITS:
            current = self.inspect()
            target = dropins(AFTER)[unit]
            if current[unit] != target:
                self.replace(unit, current[unit], target)
        require(self.inspect() == dropins(AFTER))
        self.check()
        self.systemctl('daemon-reload')
        require(self.inspect() == dropins(AFTER))
        for unit in UNITS:
            output = self.systemctl('show', unit, '--property=FragmentPath,DropInPaths,NeedDaemonReload').decode()
            rows = output.splitlines()
            fields = dict(row.split('=', 1) for row in rows)
            require(len(rows) == len(fields) == 3)
            folder = ROOT / (unit + '.d')
            require(fields == {'FragmentPath': str(ROOT / unit), 'DropInPaths':
                    str(folder / THEME) + ' ' + str(folder / DROPIN), 'NeedDaemonReload': 'no'})
        self.check()
        return True
