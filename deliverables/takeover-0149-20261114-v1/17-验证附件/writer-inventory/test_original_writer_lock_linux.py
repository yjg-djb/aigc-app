"""Linux root/tmpfs test of original Progress and backup flock; no business actions."""
import base64,hashlib,json,os,select,signal,sys,tempfile,types,unittest
from pathlib import Path

SOURCE_JSON = None

def load(name,raw):
    m=types.ModuleType(name);m.__file__='/sealed-synthetic/'+name+'.py'
    exec(compile(raw,m.__file__,'exec'),m.__dict__);return m

class OriginalWriterLockTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='ido-original-lock-',dir='/run')
        self.path=Path(self.tmp.name)
        self.C=load('original_common',SOURCES['deployment-common.py'])
        self.B=load('original_backup',SOURCES['backup-source.py'])
        self.C.PRIVATE=self.B.PRIVATE=self.path
        self.progress=self.C.Progress('a'*64)
        self.lock_identity=self.inode(self.path/'lock')
    def tearDown(self):
        self.progress.close()
        self.assertEqual(self.path.resolve().parent,Path('/run'))
        self.assertTrue(self.path.name.startswith('ido-original-lock-'))
        self.tmp.cleanup()
    @staticmethod
    def inode(path):
        x=path.stat();return [x.st_dev,x.st_ino]
    def child(self,kind,inherited_fd):
        read,write=os.pipe();pid=os.fork()
        if pid==0:
            os.close(read)
            if inherited_fd is not None:os.close(inherited_fd)
            try:
                if kind=='backup':
                    fd=self.B.deployment_lock();obj=None
                else:
                    obj=self.C.Progress('a'*64);fd=obj.fd
                meta=os.fstat(fd);result={'acquired':True,'inode':[meta.st_dev,meta.st_ino]}
                obj.close() if obj is not None else os.close(fd)
            except BlockingIOError:result={'acquired':False,'busy':True}
            except BaseException:result={'acquired':False,'unexpected':True}
            os.write(write,json.dumps(result).encode());os.close(write);os._exit(0)
        os.close(write)
        try:
            if not select.select([read],[],[],3)[0]:
                os.kill(pid,signal.SIGKILL);self.fail('child did not return nonblocking')
            result=json.loads(os.read(read,4096))
        finally:
            os.close(read);_,status=os.waitpid(pid,0)
        self.assertEqual(status,0);return result
    def test_progress_excludes_backup_and_another_progress_without_writes(self):
        before={p.name for p in self.path.iterdir()}
        self.assertEqual(self.child('backup',self.progress.fd),{'acquired':False,'busy':True})
        self.assertEqual(self.child('progress',self.progress.fd),{'acquired':False,'busy':True})
        self.assertEqual(before,{p.name for p in self.path.iterdir()})
        self.assertEqual(self.lock_identity,self.inode(self.path/'lock'))
    def test_backup_excludes_progress_and_backup(self):
        self.progress.close();fd=self.B.deployment_lock()
        try:
            self.assertEqual(self.child('progress',fd),{'acquired':False,'busy':True})
            self.assertEqual(self.child('backup',fd),{'acquired':False,'busy':True})
        finally:os.close(fd)
    def test_release_allows_same_existing_inode(self):
        self.progress.close()
        self.assertEqual(self.child('backup',None),{'acquired':True,'inode':self.lock_identity})
        self.assertEqual(self.child('progress',None),{'acquired':True,'inode':self.lock_identity})
    def test_actual_progress_update_keeps_lock_until_close(self):
        self.progress.set('prepared',syntheticMarker=True)
        raw=json.loads((self.path/'progress.json').read_bytes())
        self.assertEqual(raw['revision'],1);self.assertTrue(raw['syntheticMarker'])
        self.assertEqual(self.lock_identity,self.inode(self.path/'lock'))
        self.assertEqual(self.child('backup',self.progress.fd),{'acquired':False,'busy':True})
        self.progress.close()
        self.assertEqual(self.child('backup',None),{'acquired':True,'inode':self.lock_identity})

if __name__=='__main__':
    if sys.platform!='linux' or os.geteuid()!=0 or SOURCE_JSON is None:raise SystemExit('SYNTHETIC_LINUX_ROOT_ONLY')
    SOURCES={k:base64.b64decode(v['base64']) for k,v in SOURCE_JSON.items()}
    if any(hashlib.sha256(raw).hexdigest()!=SOURCE_JSON[k]['sha256'] for k,raw in SOURCES.items()):raise SystemExit('SOURCE_PIN_MISMATCH')
    result=unittest.TextTestRunner(stream=sys.stdout,verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(OriginalWriterLockTests))
    print(json.dumps({'status':'passed' if result.wasSuccessful() else 'failed','tests':result.testsRun,'sourcePins':{k:v['sha256'] for k,v in SOURCE_JSON.items()},'realLinuxFlock':True,'realForkedProcesses':True,'syntheticRootPaths':True,'backupOnceExecuted':False,'review33PruneExecuted':False,'serverAuthenticated':False,'databaseWrites':0,'servicesChanged':False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
