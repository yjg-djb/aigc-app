import hashlib,json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent;S=P/'sources';S.mkdir(exist_ok=True)
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
baseline='2c13319bc1d33edc9409c4af46f23e8100dccd94'
assert git('rev-parse','HEAD').decode().strip()==baseline
assert not git('diff','--cached','--name-only')
status=git('status','--porcelain=v1','-z')
assert set(status.split(b'\0'))==set((P.parent/'0149-formal-owner-20261116-v1/original-status.bin').read_bytes().split(b'\0'))
(P/'original-status.bin').write_bytes(status)
git('branch','codex/0149-guardian-poll-20261117-v1',baseline)
def patch(name,changes):
 raw=(O/name).read_bytes();text=raw.decode();newline='\r\n' if b'\r\n' in raw else '\n'
 text=text.replace('\r\n','\n')
 for before,after in changes:
  assert text.count(before)==1,(name,before[:60]);text=text.replace(before,after)
 compile(text,name,'exec');data=text.replace('\n',newline).encode();(S/name).write_bytes(data)
 return hashlib.sha256(raw).hexdigest(),hashlib.sha256(data).hexdigest()
g=patch('runtime_guardian.py',[
 ('def serve(config,package,adapter):', '''def check_maintenance_authority(adapter,control):
    """One fresh authentication per loop, or the request's stricter two checks.

    Only the sealed adapter can supply this callback. It must authenticate idle
    or unauthenticated traffic as well, and retain request pre/post checks.
    A legacy polling callback never qualifies as proof of authentication.
    """
    poll=getattr(adapter,'poll_maintenance_and_authenticate',None)
    if poll is None:
        control.guard();return False
    require(callable(poll) and poll() is True,'GUARDIAN_MAINTENANCE_AUTHENTICATION')
    return True


def serve(config,package,adapter):'''),
 ('            else:\n                control.guard()\n                value=accepted(control)',
  '            else:\n                maintenance_polled=check_maintenance_authority(adapter,control)\n                value=accepted(control)'),
 ("            if not released and poll is not None:require(callable(poll) and poll() is True,'GUARDIAN_MAINTENANCE_CHANNEL')",
  "            if not released and not maintenance_polled and poll is not None:\n                require(callable(poll) and poll() is True,'GUARDIAN_MAINTENANCE_CHANNEL')")])
p=patch('production_runtime_guardian.py',[
 ("    def poll_maintenance(self):\n        owner=self._owner();require(self.control is not None,'CONTROL_REQUIRED')\n        ready,_,_=select.select([owner.server.listener,self.control.listener],[],[],.2)\n        if owner.server.listener in ready:owner.server.serve_one()\n        require(not owner.server.failed,'MAINTENANCE_FAILED')",
 '''    def poll_maintenance_and_authenticate(self):
        # This contract is available only to the sealed root guardian loop.
        # Keep the public poll hook for the existing test timing boundary.
        return self.poll_maintenance()

    def poll_maintenance(self):
        owner=self._owner();require(self.control is not None,'CONTROL_REQUIRED')
        before=owner.server.requests
        require(type(before) is int and before>=0,'MAINTENANCE_REQUEST_COUNTER')
        ready,_,_=select.select([owner.server.listener,self.control.listener],[],[],.2)
        if owner.server.listener in ready:owner.server.serve_one()
        require(not owner.server.failed,'MAINTENANCE_FAILED')
        after=owner.server.requests
        require(type(after) is int and after in (before,before+1),'MAINTENANCE_REQUEST_COUNTER')
        if after==before:
            # No successful request means no pre/post authentication evidence:
            # idle and rejected unauthenticated traffic must still check all
            # source/unit/lease gates before recovery work or watchdog notify.
            self.control.guard()
        # Server increments requests only after its full post-request guard.
        # Its pre/post guards both invoke this guardian's authenticate; neither
        # is removed. A failed send marks the channel failed and is rejected
        # above. No result is cached or reused by a later loop iteration.''')])
test=(O/'test_production_runtime_guardian.py').read_bytes().decode().replace('\r\n','\n')
test=test.replace('continuation=True,listener=object(),serve_one=Mock())','continuation=True,listener=object(),serve_one=Mock(),requests=0)')
test=test.replace('self.g.control=types.SimpleNamespace(listener=object())','self.g.control=types.SimpleNamespace(listener=object(),guard=Mock())')
assert test!=(O/'test_production_runtime_guardian.py').read_bytes().decode().replace('\r\n','\n')
(S/'test_production_runtime_guardian.py').write_text(test,encoding='utf8',newline='\n')
raw=(O/'host_release_prepare.py').read_bytes()
for old,new in (g,p):
 assert raw.count(old.encode())==1;raw=raw.replace(old.encode(),new.encode())
(S/'host_release_prepare.py').write_bytes(raw)
(P/'baseline.json').write_text(json.dumps(dict(commit=baseline,checkpoint='codex/0149-guardian-poll-20261117-v1',originalChanges=18)),encoding='utf8')
print('Prepared guarded maintenance polling; original request guards and deadlines unchanged.')
