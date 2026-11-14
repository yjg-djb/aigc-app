"""Actual Linux memfd tests; synthetic observation modules are explicitly labeled."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('detail_builder',HERE / 'prepare-command.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)
SECRET = 'SYNTHETIC_DETAIL_PRIVATE_ERROR_MUST_NOT_ESCAPE'


def modules(status='lifecycle-detail-observed', override=None, failure=False, noise=False, huge=False):
    value = dict(format='ido-launch0149-lifecycle-detail-v1',status=status,authorityAuthenticated=False,
        writerQuiescenceVerified=False,lockAcquired=False,continuouslyProtected=False,buildReady=False,
        deploymentReady=False,servicesChanged=False,databaseWrites=0,credentialFilesRead=False,testFixture=True)
    if override:
        value.update(override)
    lines = ['import os', 'def observe(meta, lifecycle):', " assert meta.marker=='metadata' and lifecycle.marker=='lifecycle'"]
    if noise:
        lines.extend([' os.write(1,'+repr(SECRET.encode())+')',' os.write(2,'+repr(SECRET.encode())+')'])
    if huge:
        lines.extend([' result='+repr(value)," result['syntheticPadding']='x'*262144",' return result'])
    else:
        lines.append(' raise RuntimeError('+repr(SECRET)+')' if failure else ' return '+repr(value))
    return {'metadata':b"marker='metadata'\n",'lifecycle':b"marker='lifecycle'\n",'detail':('\n'.join(lines)+'\n').encode()}


def execute(raw, args=('collect',), prefix=''):
    return subprocess.run([sys.executable,'-I','-B','-',*args],input=(prefix+M.F.memory_wrapper(raw)).encode(),
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30)


class DetailMemoryTests(unittest.TestCase):
    def result(self, result, code):
        self.assertEqual(result.returncode,code,result.stderr)
        self.assertEqual(result.stderr,b'')
        self.assertEqual(len(result.stdout.splitlines()),1)
        self.assertNotIn(SECRET.encode(),result.stdout)
        self.assertLessEqual(len(result.stdout),262144)
        value=json.loads(result.stdout)
        self.assertFalse(value['deploymentReady'])
        self.assertFalse(value['servicesChanged'])
        self.assertFalse(value['buildReady'])
        self.assertEqual(value['databaseWrites'],0)
        return value

    def test_synthetic_success_pins_all_modules(self):
        sources=modules(noise=True)
        value=self.result(execute(M.build_source(sources)),0)
        self.assertTrue(value['testFixture'])
        self.assertEqual(value['status'],'lifecycle-detail-observed')
        self.assertEqual(set(value['modulePins']),set(sources))
        for role,raw in sources.items():
            self.assertEqual(value['modulePins'][role],{'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()})

    def test_partial_result_is_preserved_exit_one(self):
        value=self.result(execute(M.build_source(modules(status='lifecycle-detail-with-blockers'))),1)
        self.assertEqual(value['status'],'lifecycle-detail-with-blockers')
        self.assertTrue(value['testFixture'])

    def test_unexpected_exception_does_not_leak(self):
        value=self.result(execute(M.build_source(modules(failure=True,noise=True))),1)
        self.assertEqual(value['code'],'DETAIL_WRAPPER_FAILED')

    def test_unsafe_result_claims_are_rejected(self):
        for field in ('buildReady','deploymentReady','credentialFilesRead','authorityAuthenticated','writerQuiescenceVerified','lockAcquired'):
            with self.subTest(field=field):
                value=self.result(execute(M.build_source(modules(override={field:True}))),1)
                self.assertEqual(value['code'],'DETAIL_RESULT_BOUNDARY')

    def test_module_hash_and_set_checked_before_loading(self):
        sources=modules()
        raw=M.build_source(sources).replace(hashlib.sha256(sources['metadata']).hexdigest().encode(),b'f'*64)
        self.assertEqual(self.result(execute(raw),1)['code'],'DETAIL_MODULE_DIGEST_MISMATCH')
        sources['extra']=b"raise RuntimeError('unreachable')\n"
        self.assertEqual(self.result(execute(M.build_source(sources)),1)['code'],'DETAIL_MODULE_SET')

    def test_source_digest_and_memfd_failures_are_safe(self):
        raw=M.build_source(modules())
        wrapper=M.F.memory_wrapper(raw).replace(hashlib.sha256(raw).hexdigest(),'f'*64)
        result=subprocess.run([sys.executable,'-I','-B','-','collect'],input=wrapper.encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30)
        self.assertEqual(self.result(result,2)['code'],'DETAIL_SOURCE_DIGEST_MISMATCH')
        prefix="import os\nos.memfd_create=lambda *a: (_ for _ in ()).throw(RuntimeError('"+SECRET+"'))\n"
        self.assertEqual(self.result(execute(raw,prefix=prefix),2)['code'],'DETAIL_MEMORY_RUN_FAILED')

    def test_fixed_arguments_and_host_guards(self):
        raw=M.build_source(modules())
        for args in ((),('inspect',),('collect','--write')):
            with self.subTest(args=args):
                self.assertEqual(self.result(execute(raw,args=args),2)['code'],'DETAIL_ARGUMENTS')
        prefix="import socket\nsocket.gethostname=lambda:'different-host'\n"
        self.assertEqual(self.result(execute(raw,prefix=prefix),2)['code'],'DETAIL_WRONG_HOST')
        prefix='import os\nos.geteuid=lambda:1000\n'
        self.assertEqual(self.result(execute(raw,prefix=prefix),2)['code'],'DETAIL_WRONG_HOST')

    def test_output_limit_keeps_small_refusal(self):
        value=self.result(execute(M.build_source(modules(huge=True))),1)
        self.assertEqual(value['code'],'DETAIL_OUTPUT_LIMIT')

    def test_actual_memfd_cannot_be_written(self):
        raw=b'''import errno,fcntl,json,os
fd=int(__file__.split('/')[-1])
assert fcntl.fcntl(fd,fcntl.F_GET_SEALS)==fcntl.F_SEAL_WRITE|fcntl.F_SEAL_GROW|fcntl.F_SEAL_SHRINK|fcntl.F_SEAL_SEAL
try:os.write(fd,b'x')
except OSError as error:assert error.errno==errno.EPERM
else:raise AssertionError('unsealed')
os.write(_DETAIL_OUTPUT_FD,(json.dumps({'deploymentReady':False,'servicesChanged':False,'buildReady':False,'databaseWrites':0})+'\\n').encode())
'''
        self.result(execute(raw),0)

    def test_exact_command_and_original_modules_refuse_without_deployment(self):
        command=(HERE / '06b-detail-readonly-command.txt').read_bytes()
        base=(HERE / 'base-command-test-only.txt').read_bytes()
        raw=(HERE / 'detail-sealed.py').read_bytes()
        self.assertEqual(command,b'sudo '+base)
        self.assertEqual(command,M.F.command(raw,sudo=True).encode())
        self.assertLess(max(map(len,command.splitlines())),1000)
        for role,pin in json.loads((HERE / 'command-metadata.json').read_bytes())['modulePins'].items():
            source=(HERE / ('sealed-'+role+'.py')).read_bytes()
            self.assertEqual({'bytes':len(source),'sha256':hashlib.sha256(source).hexdigest()},pin)
        result=subprocess.run(['/bin/sh'],input=base,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=45)
        value=self.result(result,1)
        self.assertEqual(value['status'],'lifecycle-detail-with-blockers')
        self.assertFalse(value['coreSnapshotStable'])


if __name__ == '__main__':
    unittest.main()
