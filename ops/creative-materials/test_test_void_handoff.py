import ast,contextlib,importlib.util,io,json,subprocess,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('exporter',HERE/'prepare-test-void.py');E=importlib.util.module_from_spec(spec);spec.loader.exec_module(E)
class HandoffTests(unittest.TestCase):
    def program(self,status='user-confirmed-test-payment-voided'):
        sources={'diagnose.py':('JOB="old.service"\nSCRIPT="/fixed/run.py"\ndef main(action):return {"status":'+repr(status)+'}\ndef read_controller():return b"fixed"\n').encode(),'cancel-test-payment.py':b'def run(*args):return {}\n'}
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);root=Path(temp.name)
        with patch.object(E.subprocess,'check_output',side_effect=lambda args,**kw:sources[args[-1].split('/')[-1]]),contextlib.redirect_stdout(io.StringIO()):E.export('a'*40,root)
        command=(root/'06处理测试支付并继续启用.txt').read_text(encoding='utf-8')
        code=command.split("<<'IDO_TEST_VOID_RESUME'\n",1)[1].rsplit('IDO_TEST_VOID_RESUME',1)[0]
        tree=ast.parse(code);tree.body=[node for node in tree.body if not isinstance(node,ast.Try)]
        ns={};exec(compile(tree,'handoff','exec'),ns)
        ns['Path']=lambda _:root/'run'
        return ns,root
    def execute(self,ns,state='failed',launch=0):
        calls=[]
        def command(args,**kw):
            calls.append(args);return types.SimpleNamespace(stdout=state,returncode=0 if args[0].endswith('systemctl') else launch)
        with patch.object(ns['os'],'geteuid',return_value=0,create=True),patch.object(ns['socket'],'gethostname',return_value='ido-staging-app-01'),patch.object(ns['os'],'O_NOFOLLOW',0,create=True),patch.object(ns['os'],'O_CLOEXEC',0,create=True),patch.object(ns['subprocess'],'run',side_effect=command),contextlib.redirect_stdout(io.StringIO()):
            try:ns['run']();error=None
            except Exception as e:error=e
        return calls,error
    def test_cleanup_failure_never_resumes(self):
        ns,root=self.program('test-payment-void-stopped');calls,error=self.execute(ns)
        self.assertIn('NO_RESUME',str(error));self.assertEqual(len(calls),1);self.assertFalse((root/'run').exists())
    def test_active_original_job_prevents_cleanup_or_resume(self):
        ns,_=self.program();calls,error=self.execute(ns,state='active')
        self.assertIn('STILL_ACTIVE',str(error));self.assertEqual(len(calls),1)
    def test_success_resumes_only_fixed_controller_once(self):
        ns,_=self.program();calls,error=self.execute(ns)
        self.assertIsNone(error);self.assertEqual(len(calls),2)
        self.assertEqual(calls[1][-2:],['/fixed/run.py','switch-materials-service'])
        calls,error=self.execute(ns);self.assertIn('ALREADY_CREATED',str(error));self.assertEqual(calls,[])
    def test_launch_failure_is_not_success(self):
        ns,_=self.program();calls,error=self.execute(ns,launch=1)
        self.assertIn('LAUNCH_UNCONFIRMED',str(error));self.assertEqual(len(calls),2)
    def test_bundle_tamper_refuses_before_external_commands(self):
        ns,_=self.program();ns['DIGEST']='b'*64;calls,error=self.execute(ns)
        self.assertIn('BUNDLE_CHANGED',str(error));self.assertEqual(calls,[])
if __name__=='__main__':unittest.main(verbosity=2)
