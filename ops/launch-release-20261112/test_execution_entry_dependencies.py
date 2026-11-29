"""Missing native crypto must refuse before writes; stop imports stay available."""
import builtins,pathlib,subprocess,sys,unittest,uuid
from unittest.mock import Mock,patch
import host_execution_entry as Entry
class EntryDependencies(unittest.TestCase):
 def test_real_native_crypto_backend(self):self.assertTrue(Entry.runtime_dependencies())
 def test_missing_crypto_refuses_before_install_mutations(self):
  original=builtins.__import__
  def blocked(name,*args,**kwargs):
   if name=='cryptography' or name.startswith('cryptography.'):raise ModuleNotFoundError('blocked test dependency',name='cryptography')
   return original(name,*args,**kwargs)
  E=Mock();digest='a'*64;root=pathlib.Path('/srv/ido-launch0149-execution-'+digest)
  E.verify_bundle.return_value = ({}, {})
  with patch('builtins.__import__',side_effect=blocked),patch.object(Entry.Path,'mkdir',side_effect=AssertionError('must not create state')) as mkdir,patch.object(Entry,'command',side_effect=AssertionError('must not call systemd')) as command:
   with self.assertRaisesRegex(ValueError,'EXECUTION_ENTRY_RUNTIME_DEPENDENCY_MISSING'):Entry.install(E,root,digest,str(uuid.uuid4()))
   mkdir.assert_not_called();command.assert_not_called();E.write.assert_not_called()
 @unittest.skipUnless(sys.platform=='linux','Linux flock and root control imports')
 def test_stop_controller_imports_without_crypto(self):
  source=pathlib.Path(Entry.__file__).resolve().parent
  code="import builtins,sys\nsys.path.insert(0,"+repr(str(source))+")\noriginal=builtins.__import__\ndef blocked(name,*args,**kwargs):\n if name=='cryptography' or name.startswith('cryptography.'):raise ModuleNotFoundError(name)\n return original(name,*args,**kwargs)\nbuiltins.__import__=blocked\nimport host_execution_controller as C\nassert callable(C.stop)\nprint('stop-import-available')\n"
  result=subprocess.run([sys.executable,'-I','-B','-c',code],capture_output=True)
  self.assertEqual(result.returncode,0,result.stderr.decode());self.assertEqual(result.stdout.strip(),b'stop-import-available')
if __name__=='__main__':unittest.main(verbosity=2)
