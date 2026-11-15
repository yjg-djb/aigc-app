"""LOCAL TEST ONLY: freshly materialized, root-owned input identity checks.

Full hashes at initial capture, before owner dispatch and at test exit. Every
fixture authority callback checks inode/metadata and ancestor identity. Runtime
and unit-source production verifiers remain unchanged and still hash their bytes.
This is not a production source-authority or hostile-root filesystem verifier.
"""
import hashlib
import os
from pathlib import Path
import stat


def identity(m):
    return (m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)


class FixtureSources:
    def __init__(self,root,pins):
        self.root=Path(root);assert os.geteuid()==0 and self.root.resolve()==self.root
        self.pins=dict(pins);self.files={};self.directories={};self.full_checks=0
        for name in pins:
            path=self.root/name
            assert path.is_relative_to(self.root) and '..' not in path.parts
            m=path.lstat();assert stat.S_ISREG(m.st_mode) and m.st_uid==0 and m.st_nlink==1 and not m.st_mode&0o222
            self.files[name]=identity(m)
            for parent in path.parents:
                m=parent.lstat();assert stat.S_ISDIR(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022
                self.directories[parent]=(m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid)
        self.full()
    def check(self):
        for path,expected in self.directories.items():
            m=path.lstat()
            if (m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid)!=expected:return False
        return all(identity((self.root/name).lstat())==expected for name,expected in self.files.items())
    def full(self):
        assert self.check(),'FIXTURE_SOURCE_IDENTITY_CHANGED'
        for name,pin in self.pins.items():
            raw=(self.root/name).read_bytes()
            assert dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())==pin,'FIXTURE_SOURCE_HASH_CHANGED'
        assert self.check(),'FIXTURE_SOURCE_CHANGED_DURING_HASH'
        self.full_checks+=1;return True
