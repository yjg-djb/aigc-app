"""After the original run is terminal, prepare a bounded event-wait correction."""
import json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
run=next((P/'rehearsal-v2').glob('cross-os-*'))
validation=json.loads((run/'validation.json').read_bytes())
proof=json.loads(next(run.glob('owner-start-*/proof.json')).read_bytes())
assert validation['status']=='failed' and validation['temporaryRecipientRemoved'] and proof['cleanupConfirmed'] and proof['sourcePinsStable']
assert json.loads((P/'latest-observation.json').read_bytes())==[]
assert (P/'delivery/result.json').is_file(),'PRESERVE_FIRST_TERMINAL_RUN_BEFORE_EDITING'
assert subprocess.check_output(['git','-C',str(R),'rev-parse','HEAD']).decode().strip()=='49d67f41eb5fe66ead8442b230c7bfe9cf9e223d'
assert not (P/'attempt-v2').exists();(P/'delivery').rename(P/'attempt-v2')
old=P/'checks-before-idle';old.mkdir()
for name in ('unit.stdout','unit.stderr'):(P/name).rename(old/name)
source=(O/'production_runtime_guardian.py').read_text(encoding='utf8')
needle='        ready,_,_=select.select([owner.server.listener,self.control.listener],[],[],.2)'
assert source.count(needle)==1
source=source.replace(needle,'''        # Either channel wakes this wait immediately. Give the owner time to
        # prepare its next request without an intervening full idle check;
        # this is not a larger maintenance window or a cached authority proof.
        ready,_,_=select.select([owner.server.listener,self.control.listener],[],[],.5)''')
(P/'sources/production_runtime_guardian.py').write_text(source,encoding='utf8',newline='\n')
source=(O/'test_guardian_poll_authority.py').read_text(encoding='utf8')
source=source.replace('import json,os,socket,tempfile,types,unittest,uuid','import json,os,socket,tempfile,threading,time,types,unittest,uuid')
needle='    def test_legacy_poll_success_does_not_replace_explicit_authentication(self):'
assert source.count(needle)==1
tests='''    def delayed(self,callback):
        errors=[]
        def send():
            try:time.sleep(.3);callback()
            except BaseException as e:errors.append(e)
        thread=threading.Thread(target=send);thread.start();return thread,errors
    def test_delayed_request_wakes_same_poll_without_an_idle_authentication(self):
        clients=[];thread,errors=self.delayed(lambda:clients.append(self.request()))
        try:G.check_maintenance_authority(self.g,self.control)
        finally:thread.join(timeout=2)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assertEqual(self.server.requests,1)
        self.assertTrue(json.loads(clients[0].recv(16384))['allowed'])
        self.assertEqual(self.events,['authenticate','authenticate','recovery'])
        self.control.guard.assert_not_called()
    def test_source_revoked_while_waiting_still_refuses_delayed_request(self):
        clients=[]
        def revoked():self.valid=False;clients.append(self.request())
        thread,errors=self.delayed(revoked)
        try:
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_FAILED'):
                G.check_maintenance_authority(self.g,self.control)
        finally:thread.join(timeout=2)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assert_refused_connection(clients[0]);self.assertEqual(self.server.requests,0)
        self.g.exchange.poll.assert_not_called()
    def test_runtime_control_wakes_wait_and_keeps_source_authentication(self):
        seen=[];original=P.select.select
        def selected(*args):
            value=original(*args);seen.append(value[0]);return value
        thread,errors=self.delayed(lambda:self.control_peer.send(b'fixture-wakeup'))
        try:
            with patch.object(P.select,'select',side_effect=selected):
                G.check_maintenance_authority(self.g,self.control)
        finally:thread.join(timeout=2)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assertEqual(seen,[[self.control_listener]])
        self.control.guard.assert_called_once();self.assertEqual(self.server.requests,0)
        self.assertEqual(self.events,['authenticate','recovery'])
    def test_idle_wait_is_bounded_and_still_fully_authenticates(self):
        with patch.object(P.select,'select',wraps=P.select.select) as wait:
            G.check_maintenance_authority(self.g,self.control)
        wait.assert_called_once_with([self.listener,self.control_listener],[],[],.5)
        self.control.guard.assert_called_once()
        self.assertEqual(self.events,['authenticate','recovery'])
'''
source=source.replace(needle,tests+needle)
(P/'sources/test_guardian_poll_authority.py').write_text(source,encoding='utf8',newline='\n')
print(json.dumps(dict(status='idle-wait-candidate-prepared',priorRunPreserved=True,productionFilesWritten=0)))
