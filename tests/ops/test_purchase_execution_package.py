"""Protected filesystem/source assembly checks; no service or database execution."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]


def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


T=load(ROOT/'ops/designer-orders/purchase-execution-template.py')
E=load(ROOT/'ops/designer-workspace/prepare-purchase-execution.py')


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir='/srv');self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)
        delivery=ROOT/'.tmp/phase61-purchase-delivery-v3/source'
        manifest=(delivery/'purchase-source-manifest.json').read_text()
        # Existing delivery fixture preserves LF Git blobs; no generated source
        # substitute is accepted if the image's exact manifest hash differs.
        self.assertEqual(hashlib.sha256(manifest.encode()).hexdigest(),T.SOURCE_SHA)
        frozen={Path(name).name:(delivery/name).read_text() for name in json.loads(manifest)['files']
                if name.startswith('ops/designer-orders/')}
        sources={name:dict(source=(ROOT/name).read_text()) for name in E.PATHS}
        for item in sources.values():item['sha256']=hashlib.sha256(item['source'].encode()).hexdigest()
        for name,value in dict(SOURCE_COMMIT='a'*40,SOURCES=sources,FROZEN=frozen,SOURCE_MANIFEST=manifest,BASE=self.base).items():
            p=patch.object(T,name,value);p.start();self.addCleanup(p.stop)

    def test_stage_reentry_imports_complete_host_without_mixing_frozen_worker(self):
        root,verify=T.stage();self.assertTrue(verify())
        snapshot={p.relative_to(root).as_posix():p.stat().st_ino for p in root.rglob('*') if p.is_file()}
        self.assertEqual(T.stage()[0],root)
        self.assertEqual(snapshot,{p.relative_to(root).as_posix():p.stat().st_ino for p in root.rglob('*') if p.is_file()})
        execution=load(root/'host/ops/designer-orders/purchase-execution.py')
        self.assertTrue(callable(execution.execute))
        self.assertTrue((root/'host/ops/designer-orders/purchase-session.py').is_file())
        self.assertFalse((root/'frozen/maintenance/purchase-session.py').exists())
        self.assertEqual((root/'frozen/maintenance/purchase-worker.py').read_text(),T.FROZEN['purchase-worker.py'])
        self.assertEqual(len(list((root/'frozen/maintenance').iterdir())),12)
        self.assertTrue(all(p.stat().st_mode&0o777==0o444 for p in root.rglob('*') if p.is_file()))

    def test_changed_source_extra_file_and_symlink_are_refused(self):
        root,verify=T.stage();path=root/'frozen/maintenance/purchase-entry.ts'
        raw=path.read_bytes();path.chmod(0o644);path.write_bytes(raw+b'\n');path.chmod(0o444)
        with self.assertRaises(ValueError):verify()
        path.chmod(0o644);path.write_bytes(raw);path.chmod(0o444)
        extra=root/'unexpected.py';extra.write_bytes(b'pass')
        with self.assertRaises(ValueError):verify()
        extra.unlink();path.unlink();path.symlink_to(root/'frozen/maintenance/purchase-input.ts')
        with self.assertRaises((ValueError,OSError)):T.stage()

    def test_wrong_frozen_manifest_or_worker_refused_before_staging(self):
        with patch.object(T,'SOURCE_MANIFEST',T.SOURCE_MANIFEST+' '):
            with self.assertRaises(ValueError):T.stage()
        changed=copy.deepcopy(T.FROZEN);changed['purchase-entry.ts']+='\n'
        with patch.object(T,'FROZEN',changed):
            with self.assertRaises(ValueError):T.stage()
        self.assertEqual(list(self.base.iterdir()),[])

    def test_explicit_mode_required_before_any_staging(self):
        with patch.object(T.socket,'gethostname',lambda:'ido-staging-app-01'),patch.object(T.sys,'argv',['tool']),\
             patch.object(T,'stage',side_effect=AssertionError('must not stage')):
            self.assertEqual(T.run(),1)


if __name__=='__main__':unittest.main()
