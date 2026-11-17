import ast,hashlib,json,pathlib,shutil,subprocess,sys
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
def git(*args):return subprocess.run(['git',*args],cwd=R,capture_output=True,check=True).stdout
assert not git('diff','--cached','--name-only')
head=git('rev-parse','HEAD').decode().strip();assert head=='4c4693e7b94824fb36d81e1e42751f7654178a94'
git('branch','codex/0149-idle-pulse-before-20261118-v1',head)
p=O/'host_execution_controller.py';raw=p.read_text(encoding='utf8')
before='        def owner_pulse():context.verify();return pulse()\n        started=owner.start(pulse=owner_pulse);'
after='''        # An idle startup pulse must not delay accepting a queued owner frame.
        # Every dispatch and request keeps its own fresh authority guards; the
        # heartbeat grants no permission and does not extend either deadline.
        started=owner.start(pulse=pulse);'''
assert raw.count(before)==1;p.write_text(raw.replace(before,after),encoding='utf8',newline='\n')
p=O/'test_execution_controller_linux.py';raw=p.read_text(encoding='utf8')
raw=raw.replace('    def flow(self,fail=None):','    def flow(self,fail=None,idle_pulses=0):',1)
before="            return types.SimpleNamespace(start=lambda **kw:self.event('owner-start',{'fixture':True}))"
after="""            def start(**kw):
                for _ in range(idle_pulses):self.assertIs(kw['pulse'](),True)
                return self.event('owner-start',{'fixture':True})
            return types.SimpleNamespace(start=start)"""
assert raw.count(before)==1;raw=raw.replace(before,after)
before='    def test_unconfirmed_prefix_cannot_start_new_owner(self):'
after="""    def test_idle_startup_pulse_does_not_repeat_authorization_before_accept(self):
        self.context.verify=Mock(side_effect=AssertionError('idle pulse is not an authority action'))
        with patch.object(C.G,'notify') as notify:
            self.assertEqual(self.flow(idle_pulses=3),'fixture-finished')
            notify.assert_called_once()
        self.context.verify.assert_not_called()
    def test_unconfirmed_prefix_cannot_start_new_owner(self):"""
assert raw.count(before)==1;p.write_text(raw.replace(before,after),encoding='utf8',newline='\n')
source=P/'candidate-run-request-v1/bundle';stage=P/'candidate-run-request-v2-stage';assert not stage.exists();shutil.copytree(source,stage)
shutil.copyfile(O/'host_execution_controller.py',stage/'host_execution_controller.py')
for folder in (O,stage):
 p=folder/'host_release_prepare.py';raw=p.read_text(encoding='utf8');tree=ast.parse(raw)
 node=next(n for n in tree.body if isinstance(n,ast.Assign) and n.targets[0].id=='CODE_PINS');pins=ast.literal_eval(node.value)
 name='host_execution_controller.py';digest=hashlib.sha256((O/name).read_bytes()).hexdigest();assert raw.count(pins[name])==1
 p.write_text(raw.replace(pins[name],digest),encoding='utf8',newline='\n')
sys.path.insert(0,str(O));import build_execution_bundle as B
print(json.dumps(B.build(stage,P/'candidate-run-request-v2')))
