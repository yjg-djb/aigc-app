import json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
def git(*a):return subprocess.check_output(['git','-C',str(R),*a])
base='6f491c69cdebc8cd0ec1a9132043954dd18d6ea8'
assert git('rev-parse','HEAD').decode().strip()==base and not git('diff','--cached','--name-only')
assert not (P/'baseline.json').exists()
status=git('status','--porcelain=v1','-z');(P/'original-status.bin').write_bytes(status)
git('branch','codex/0149-readonly-validation-20261117-v1',base)
(P/'baseline.json').write_text(json.dumps(dict(commit=base,branch=git('branch','--show-current').decode().strip(),originalChanges=18)),encoding='utf8')
S=P/'sources';S.mkdir()
for n in ('production_release_context.py','production_runtime_guardian.py','test_production_runtime_guardian.py'):
 (S/n).write_bytes((O/n).read_bytes())
text=(S/'production_release_context.py').read_text(encoding='utf8')
text=text.replace('import copy\n','import copy\nfrom contextlib import contextmanager\nimport threading\n',1)
old='''    def verify(self):
        self.lease.assert_held(); self.install.verify(); self.newer.recheck(); return True
'''
new='''    def _validation_bindings(self):
        return (self.lease, self.install, self.newer,
                getattr(self, 'journal', None), getattr(self, 'entry_install', None))

    def _verify_sources(self):
        self.lease.assert_held(); self.install.verify(); self.newer.recheck(); return True

    def _validation_boundary(self, scope):
        require(scope['pid'] == os.getpid() and scope['thread'] == threading.get_ident(),
                'READONLY_VALIDATION_OWNER')
        require(all(a is b for a, b in zip(scope['bindings'], self._validation_bindings())),
                'READONLY_VALIDATION_BINDINGS')
        self.lease.assert_held()

    def verify(self):
        scope = getattr(self, '_readonly_validation', None)
        if scope is None: return self._verify_sources()
        try:
            require(not scope['failed'], 'READONLY_VALIDATION_FAILED')
            self._validation_boundary(scope)
            return True
        except BaseException:
            scope['failed'] = True
            raise

    @contextmanager
    def readonly_validation(self):
        """Bracket one sealed read-only guard, never a dispatch or request body.

        Nested source-tree checks share this call's entry/exit scans. Lease,
        process/thread and object bindings are still checked on every verify;
        journal, expiry, gate, peer and unit-state checks are not coalesced.
        No success survives the outer guard's return, failure, or next request.
        """
        scope = getattr(self, '_readonly_validation', None)
        outer = scope is None
        if outer:
            scope = dict(pid=os.getpid(), thread=threading.get_ident(),
                         bindings=self._validation_bindings(), failed=False)
            self._verify_sources(); self._validation_boundary(scope)
            self._readonly_validation = scope
        try:
            require(self._readonly_validation is scope and not scope['failed'],
                    'READONLY_VALIDATION_FAILED')
            self._validation_boundary(scope)
            yield
            require(self._readonly_validation is scope and not scope['failed'],
                    'READONLY_VALIDATION_FAILED')
            self._validation_boundary(scope)
        except BaseException:
            scope['failed'] = True
            raise
        finally:
            if outer:
                self._readonly_validation = None
                self._validation_boundary(scope)
                self._verify_sources()
                self._validation_boundary(scope)
'''
assert text.count(old)==1;text=text.replace(old,new)
(S/'production_release_context.py').write_text(text,encoding='utf8',newline='\n')
text=(S/'production_runtime_guardian.py').read_text(encoding='utf8')
text=text.replace('self.original_authenticate=None;self.selected_owner=None','self.original_authenticate=None;self.original_channel_guard=None;self.selected_owner=None',1)
old='    def authenticate(self,selection):\n        self.guard();owner=self._owner()'
new='''    def authenticate(self,selection):
        with self.context.readonly_validation():
            return self._authenticate(selection)

    def _authenticate(self,selection):
        self.guard();owner=self._owner()'''
assert text.count(old)==1;text=text.replace(old,new)
old='''        owner.server.authenticate=lambda:self.authenticate(self.config['selection'])
        owner.guard=self.owner_guard
'''
new='''        owner.server.authenticate=lambda:self.authenticate(self.config['selection'])
        # Only RootControl.guard is read-only. Do not wrap serve_one, custody,
        # read_state or dispatch: the request body stays between fresh scans.
        self.original_channel_guard=owner.server.guard
        owner.server.guard=self.channel_guard
        owner.guard=self.owner_guard

    def channel_guard(self):
        require(callable(self.original_channel_guard),'CHANNEL_GUARD_REQUIRED')
        with self.context.readonly_validation():
            return self.original_channel_guard()
'''
assert text.count(old)==1;text=text.replace(old,new)
(S/'production_runtime_guardian.py').write_text(text,encoding='utf8',newline='\n')
text=(S/'test_production_runtime_guardian.py').read_text(encoding='utf8')
text=text.replace("self.c.journal=self.journal;self.c.verify=Mock(return_value=True);self.c.entry_install=", "self.c.install=types.SimpleNamespace(verify=Mock(return_value=True))\n        self.c.journal=self.journal;self.c.entry_install=",1)
text=text.replace("self.c.newer=types.SimpleNamespace(root=self.root/'runtime',pins=self.pins,modules=", "self.c.newer=types.SimpleNamespace(recheck=Mock(return_value=True),root=self.root/'runtime',pins=self.pins,modules=",1)
(S/'test_production_runtime_guardian.py').write_text(text,encoding='utf8',newline='\n')
for f in S.glob('*.py'):compile(f.read_text(encoding='utf8'),str(f),'exec')
print(json.dumps(dict(status='prepared-in-workspace',baseline=base,productionFilesWritten=0)))
