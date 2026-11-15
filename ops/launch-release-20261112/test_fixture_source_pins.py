import hashlib,os
from pathlib import Path
import shutil,unittest,uuid
from fixture_source_pins import FixtureSources


class SourceTests(unittest.TestCase):
    def setUp(self):
        self.root=Path('/run')/('ido-fixture-pins-'+uuid.uuid4().hex);self.root.mkdir(mode=0o755)
        self.file=self.root/'source.py';self.raw=b'print("source")\n';self.file.write_bytes(self.raw);self.file.chmod(0o444)
        self.pins={'source.py':dict(bytes=len(self.raw),sha256=hashlib.sha256(self.raw).hexdigest())}
        self.value=FixtureSources(self.root,self.pins)
    def tearDown(self):
        assert self.root.parent==Path('/run') and self.root.name.startswith('ido-fixture-pins-')
        for p in self.root.iterdir():p.unlink()
        self.root.chmod(0o755);self.root.rmdir()
    def test_full_hash_boundaries_and_identity_checks(self):
        self.assertTrue(self.value.check());self.assertTrue(self.value.full());self.assertEqual(self.value.full_checks,2)
    def test_replacement_with_identical_bytes_refused(self):
        replacement=self.root/'new';replacement.write_bytes(self.raw);replacement.chmod(0o444);replacement.replace(self.file)
        self.assertFalse(self.value.check())
    def test_content_rewrite_and_restored_mtime_refused(self):
        old=self.file.stat();self.file.chmod(0o644);self.file.write_bytes(b'X'*len(self.raw));self.file.chmod(0o444)
        os.utime(self.file,ns=(old.st_atime_ns,old.st_mtime_ns));self.assertFalse(self.value.check())
    def test_mode_change_refused(self):
        self.file.chmod(0o644);self.assertFalse(self.value.check())
    def test_hardlink_addition_refused(self):
        os.link(self.file,self.root/'alias');self.assertFalse(self.value.check())
    def test_parent_permissions_change_refused(self):
        self.root.chmod(0o777);self.assertFalse(self.value.check())
