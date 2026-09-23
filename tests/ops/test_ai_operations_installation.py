"""Root/Linux installation, exact replay, unknown inputs and tamper rejection."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import tarfile
import types
import unittest

ROOT=Path(__file__).resolve().parents[2]
def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

class AiInstallationTests(unittest.TestCase):
    def test_install_complete_bundle_then_reject_modified_code(self):
        v=load(ROOT/'ops/designer-orders/maintenance-installation.py')
        load(ROOT/'ops/management/ai-operations-installation.py').configure(v)
        v.socket=types.SimpleNamespace(gethostname=lambda:'ido-staging-app-01')
        files={name:((ROOT/name) if name.startswith('server/') else (ROOT/'ops'/name)).read_bytes().replace(b'\r\n',b'\n') for name in v.FILES}
        raw=json.dumps(dict(format=v.FORMAT,sourceCommit='1'*40,files={name:dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest()) for name,raw in files.items()}),sort_keys=True,separators=(',',':')).encode()
        files[v.MANIFEST]=raw;manifest_sha=hashlib.sha256(raw).hexdigest()
        stream=io.BytesIO()
        with tarfile.open(fileobj=stream,mode='w:gz') as archive:
            for name,raw in files.items():
                info=tarfile.TarInfo(name);info.mode=0o444;info.size=len(raw);archive.addfile(info,io.BytesIO(raw))
        raw=stream.getvalue()
        with tempfile.TemporaryDirectory(dir='/run') as temporary:
            v.ROOT=Path(temporary)/'installed'
            self.assertEqual(v.install(raw,hashlib.sha256(raw).hexdigest(),manifest_sha)['status'],'maintenance-tools-installed')
            self.assertEqual(v.install(raw,hashlib.sha256(raw).hexdigest(),manifest_sha)['status'],'maintenance-tools-already-installed')
            sources=v.verify(manifest_sha);self.assertEqual(set(sources),v.FILES)
            for name in ('ai-operations-host','ai-operations-container-owner','ai-operations-maintenance-entry'):
                load(v.ROOT/'management'/(name+'.py'))
            target=v.ROOT/'server/candidates/ai-operations-activation.ts';target.chmod(0o644);target.write_bytes(b'changed');target.chmod(0o444)
            with self.assertRaises(ValueError):v.verify(manifest_sha)

    def test_runtime_archive_rederived_from_pinned_parent(self):
        s=load(ROOT/'ops/management/stage-ai-operations-runtime.py')
        d=load(ROOT/'ops/management/derive-ai-operations-runtime.py')
        values=s.unpack((ROOT/'.tmp/ai-operations-runtime-20260923-v1.tar.gz').read_bytes())
        actual=d.derive(lambda name:(ROOT/'.tmp/phone-login-runtime-20260922-v1'/name).read_bytes(),lambda name:values['management-web/'+name])
        self.assertEqual(values,actual)
        with self.assertRaises(ValueError):s.unpack(b'changed')

if __name__=='__main__':unittest.main()
