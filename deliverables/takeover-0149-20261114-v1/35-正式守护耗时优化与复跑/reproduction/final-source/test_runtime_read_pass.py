"""Per-pass runtime reads: fresh bytes, stable directories and cleanup on refusal."""
import importlib.util,json,os,statistics,tempfile,time,unittest
from pathlib import Path
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('batch_runtime_owner',Path(__file__).with_name('staged-owner.py'))
O=importlib.util.module_from_spec(spec);spec.loader.exec_module(O)

class RuntimeReadPassTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='ido-runtime-read-',dir='/run')
        self.base=Path(self.tmp.name);self.root=self.base/'tree';self.root.mkdir()
        (self.root/'admission').mkdir();(self.root/'code').mkdir()
        self.inputs=O.RuntimeInputs.__new__(O.RuntimeInputs);self.inputs.root=self.root
        self.inputs.files={'code/a':b'one','code/b':b'two'}
        for name,raw in self.inputs.files.items():
            p=self.root/name;p.write_bytes(raw);p.chmod(0o444)
        self.inputs.admission_record=b'{}'
    def tearDown(self):self.tmp.cleanup()
    def test_fresh_bytes_on_every_pass(self):
        self.inputs.recheck()
        p=self.root/'code/a';p.chmod(0o644);p.write_bytes(b'bad');p.chmod(0o444)
        with self.assertRaisesRegex(ValueError,'STAGED_RUNTIME_CHANGED'):self.inputs.recheck()
    def test_standalone_plan_reader_needs_only_root(self):
        reader=type('PlanReader',(),{'root':self.root})()
        self.assertEqual(O.RuntimeInputs.read(reader,'code/a'),b'one')
    def test_uid1000_can_traverse_execute_only_ancestor(self):
        self.base.chmod(0o711)
        pid=os.fork()
        if pid==0:
            try:
                os.setgroups([]);os.setgid(1000);os.setuid(1000)
                self.inputs.recheck()
            except BaseException:os._exit(1)
            os._exit(0)
        _,status=os.waitpid(pid,0)
        self.assertEqual(os.waitstatus_to_exitcode(status),0)
    def test_file_mode_and_links_still_rejected(self):
        p=self.root/'code/a';p.chmod(0o644)
        with self.assertRaisesRegex(ValueError,'METADATA'):self.inputs.recheck()
        p.chmod(0o444);os.link(p,self.base/'second-link')
        with self.assertRaisesRegex(ValueError,'METADATA'):self.inputs.recheck()
    def test_writable_ancestor_rejected(self):
        self.base.chmod(0o777)
        with self.assertRaisesRegex(ValueError,'DIRECTORY'):self.inputs.recheck()
    def test_symlink_directory_rejected(self):
        (self.root/'code').rename(self.base/'original');(self.root/'code').symlink_to(self.base/'original',target_is_directory=True)
        with self.assertRaises(ValueError):self.inputs.recheck()
    def test_same_content_directory_replacement_during_read_rejected(self):
        original=self.inputs._read_file;changed=False
        def read(*args,**kwargs):
            nonlocal changed
            value=original(*args,**kwargs)
            if not changed:
                changed=True;(self.root/'code').rename(self.base/'original');(self.root/'code').mkdir()
                for name,raw in self.inputs.files.items():
                    p=self.root/name;p.write_bytes(raw);p.chmod(0o444)
            return value
        with patch.object(self.inputs,'_read_file',side_effect=read):
            with self.assertRaisesRegex(ValueError,'DIRECTORY_CHANGED'):self.inputs.recheck()
    def test_directory_handles_closed_on_read_failure(self):
        before=set(os.listdir('/proc/self/fd'))
        error=OSError('fixture read failure')
        with patch.object(self.inputs,'_read_file',side_effect=error):
            with self.assertRaises(OSError) as caught:self.inputs.recheck()
        self.assertIs(caught.exception,error)
        self.assertEqual(set(os.listdir('/proc/self/fd')),before)

def benchmark(previous_class):
    case=RuntimeReadPassTests();case.setUp()
    try:
        for index in range(108):
            name='code/file-%03d'%index;raw=b'synthetic runtime data\n'*256
            p=case.root/name;p.write_bytes(raw);p.chmod(0o444);case.inputs.files[name]=raw
        old_inputs=previous_class.__new__(previous_class);old_inputs.__dict__.update(case.inputs.__dict__)
        previous=old_inputs.recheck
        previous();case.inputs.recheck();old=[];new=[]
        for _ in range(40):
            start=time.monotonic();previous();old.append(time.monotonic()-start)
            start=time.monotonic();case.inputs.recheck();new.append(time.monotonic()-start)
        return dict(scope='isolated-110-file-read-only-microbenchmark',samples=40,
            priorMedianMs=statistics.median(old)*1000,newMedianMs=statistics.median(new)*1000,
            ratio=statistics.median(new)/statistics.median(old),fullChainResult=False)
    finally:case.tearDown()

if __name__=='__main__':unittest.main()
