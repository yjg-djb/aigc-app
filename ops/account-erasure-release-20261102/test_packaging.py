"""Delivery-boundary tests; no host, cloud, credentials, database or service mutations."""
import importlib.util
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

HERE=Path(__file__).resolve().parent


def module(name):
    spec=importlib.util.spec_from_file_location('release_'+name,HERE/(name+'.py'))
    loaded=importlib.util.module_from_spec(spec);spec.loader.exec_module(loaded)
    return loaded


prepare,launch,build=module('prepare'),module('launch'),module('build')


def crafted(name,kind=tarfile.REGTYPE):
    buf=io.BytesIO()
    with tarfile.open(fileobj=buf,mode='w:gz') as archive:
        item=tarfile.TarInfo(name);item.type=kind;item.linkname='/etc/passwd'
        if kind==tarfile.REGTYPE:item.size=1
        archive.addfile(item,io.BytesIO(b'x') if kind==tarfile.REGTYPE else None)
    return buf.getvalue()


class DeliveryTests(unittest.TestCase):
    def test_reproducible_archive(self):
        files={'build.py':b'pass','context/inputs.json':b'{}','context/a':b'a'}
        self.assertEqual(prepare.archive(files),prepare.archive(dict(reversed(list(files.items())))))
        self.assertEqual(launch.members(prepare.archive(files)),files)

    def test_unsafe_archive_rejected_before_any_write(self):
        for name,kind in [('context/../../x',tarfile.REGTYPE),('/etc/passwd',tarfile.REGTYPE),('context/a',tarfile.SYMTYPE),('context/a',tarfile.LNKTYPE),('context/a',tarfile.FIFOTYPE),('context/a',tarfile.DIRTYPE),('outside',tarfile.REGTYPE),('context\\x',tarfile.REGTYPE)]:
            with self.subTest(name=name,kind=kind),self.assertRaises(SystemExit):launch.members(crafted(name,kind))

    def test_file_directory_collision_rejected(self):
        with self.assertRaisesRegex(SystemExit,'COLLISION'):
            launch.members(prepare.archive({'build.py':b'pass','context/inputs.json':b'{}','context/a':b'x','context/a/b':b'y'}))

    def test_duplicate_name_rejected(self):
        buf=io.BytesIO()
        with tarfile.open(fileobj=buf,mode='w:gz') as out:
            for _ in range(2):
                item=tarfile.TarInfo('build.py');item.size=1;out.addfile(item,io.BytesIO(b'x'))
        with self.assertRaises(SystemExit):launch.members(buf.getvalue())

    def test_context_missing_extra_and_changed_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp);(folder/'Dockerfile').write_bytes(b'FROM parent\n')
            raw=prepare.canonical({'format':'ido-account-erasure-image-build-v1','parentImage':build.PARENT,'files':{'Dockerfile':prepare.pin(b'FROM parent\n')}})
            (folder/'inputs.json').write_bytes(raw)
            self.assertEqual(build.context(folder,prepare.sha(raw))['parentImage'],build.PARENT)
            (folder/'Dockerfile').write_bytes(b'FROM other\n')
            with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):build.context(folder,prepare.sha(raw))
            (folder/'Dockerfile').unlink()
            with self.assertRaisesRegex(ValueError,'CONTEXT_MISSING'):build.context(folder,prepare.sha(raw))
            (folder/'Dockerfile').write_bytes(b'FROM parent\n');(folder/'extra').write_bytes(b'x')
            with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):build.context(folder,prepare.sha(raw))

    def test_context_manifest_and_parent_pinned(self):
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp);raw=b'{"format":"ido-account-erasure-image-build-v1","parentImage":"wrong"}';(folder/'inputs.json').write_bytes(raw)
            with self.assertRaisesRegex(ValueError,'INPUTS_CHANGED'):build.context(folder,'0'*64)
            with self.assertRaisesRegex(ValueError,'INPUT_SCOPE'):build.context(folder,prepare.sha(raw))

    def test_receipt_never_overwrites(self):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'receipt.json';build.write_receipt(path,{'ok':True})
            with self.assertRaises(FileExistsError):build.write_receipt(path,{'ok':False})
            self.assertEqual(json.loads(path.read_text()),{'ok':True})

    def test_actual_packed_context(self):
        if len(sys.argv)<2 or not sys.argv[-1].endswith('.tar.gz'):
            self.skipTest('Pass the final .tar.gz artifact to exercise its real contents')
        files=launch.members(Path(sys.argv[-1]).read_bytes())
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp)
            for name,raw in files.items():
                path=folder/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
            value=build.context(folder/'context',prepare.sha(files['context/inputs.json']))
            self.assertEqual(value['sourceCommit'],prepare.SOURCE)


if __name__=='__main__':
    unittest.main(argv=[sys.argv[0]],verbosity=2)
