"""Existing systemd host-key binding. Never reads, creates or rotates the host secret."""
import os
from pathlib import Path
import stat


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_HOST_KEY_REFUSED')


class HostKey:
    def __init__(self, common):
        require(os.geteuid() == 0)
        self.C = common
        self.path = Path('/var/lib/systemd/credential.secret')
        self.bound = self.identity()

    def identity(self):
        self.C.directory(self.path.parent)
        value = self.path.lstat()
        require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
                and stat.S_IMODE(value.st_mode) in (0o400, 0o600) and value.st_size == 4112)
        return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid,
                value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)

    def check(self):
        require(self.identity() == self.bound)

    def encrypt(self, key):
        require(isinstance(key, bytes) and len(key) == 32)
        self.check()
        raw = self.C.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host',
                              '--name=designer-backup-key', '-', '-'], key, limit=16384)
        self.check()
        require(isinstance(raw, bytes) and 0 < len(raw) <= 16384)
        require(self.decrypt(raw) == key)
        return raw

    def decrypt(self, raw):
        require(isinstance(raw, bytes) and 0 < len(raw) <= 16384)
        self.check()
        key = self.C.command(['/usr/bin/systemd-creds', 'decrypt', '--newline=no',
                              '--name=designer-backup-key', '-', '-'], raw, limit=64)
        self.check()
        require(isinstance(key, bytes) and len(key) == 32)
        return key
