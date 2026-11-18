"""Time the local 0149 run using same-operation gate transitions and durable phase receipts."""
import json, pathlib, re, sys
P=pathlib.Path(__file__).resolve().parent
def load(path):return json.loads(path.read_bytes())
def delta(a,b):return round((b-a)/1_000_000_000,3)
def summarize(folder):
 install=load(folder/'install.json');op=install['operationId'];events=[json.loads(l) for l in (folder/'duration-timeline.jsonl').read_text().splitlines() if l]
 assert folder.parent==P and re.fullmatch(r'duration-host-entry-[a-f0-9]{32}',folder.name)
 assert events and all(events[i-1]['monotonicNs']<events[i]['monotonicNs'] for i in range(1,len(events)))
 m={};closed=None;reopened=None;prev=None;wall_variation=[]
 def bracket(index):
  event=events[index];last=event['previousSample'];assert last
  # A sample timestamps itself just before stat(). The next probe is known
  # to start after the current probe finishes, even if events are sparse.
  upper=None
  if index+1<len(events):
   following=events[index+1];following_prior=following['previousSample']
   upper=following_prior[1] if following_prior and following_prior[1]>event['monotonicNs'] else following['monotonicNs']
  return [last[1],upper]
 for index,event in enumerate(events):
  mark=event['markers'];sample=event['previousSample']
  if sample:
   assert event['monotonicNs']>=sample[1]
   wall_variation.append(abs(delta(sample[0],event['hostTimeNs'])-delta(sample[1],event['monotonicNs'])))
  if prev is not None:
   if prev['markers']['oldIngressOpen'] and not mark['oldIngressOpen'] and closed is None:
    closed=bracket(index)
   if not prev['markers']['newIngressOpen'] and mark['newIngressOpen'] and closed and reopened is None:
    reopened=bracket(index)
  m.update({k:v for k,v in mark.items() if type(v)is int});prev=event
 v=load(folder/'validation.json') if (folder/'validation.json').is_file() else {}
 result=dict(format='ido-0149-local-duration-v1',operationId=op,measurementOnly=True,complete=False,formalWindowSelected=False,productionReleaseAuthorized=False,formalPackagePassed=False,observations=len(events),oldGateClosureObserved=closed is not None,newGateOpeningObserved=reopened is not None,observedMarkerSeconds={},localRunStatus=v.get('status','running'))
 for label,a,b in [('custodyToAppDump','key.credential','app.dump.aesgcm'),('appRestore','app-restore-intent.json','app-verified.json'),('betweenAppRestoreAndIdentityDump','app-verified.json','identity.dump.aesgcm'),('identityRestore','identity-restore-intent.json','identity-verified.json'),('dualBackupIncludingVerification','intent.json','receipt.json'),('windowsRecoveryExchange','recovery-ready.json','recovery-accepted.json'),('businessToRelease','launch0149-business-'+op+'.json','launch0149-release-'+op+'.json')]:
  if a in m and b in m and m[b]>=m[a]:result['observedMarkerSeconds'][label]=delta(m[a],m[b])
 if closed and closed[1] is not None and not reopened:result['elapsedClosedAtLastEventAtLeastSeconds']=max(0,delta(closed[1],events[-1]['monotonicNs']))
 if closed and reopened and closed[1] is not None and reopened[1] is not None:result['gateClosedSeconds']={'lower':max(0,delta(closed[1],reopened[0])),'upper':delta(closed[0],reopened[1])}
 if v.get('code'):result['failureCode']=v['code']
 if v.get('measurementAcceptance') and 'gateClosedSeconds' in result and (folder/'independent-stop-verification.json').is_file():
  proof=load(folder/'independent-stop-verification.json');result['complete']=bool(proof['operationId']==op and proof['status']=='actual-stopped-resources-verified' and v.get('cleanupConfirmed') is True)
 if wall_variation:result['maxWallVsMonotonicSampleDifferenceSeconds']=round(max(wall_variation),3)
 return result
if __name__=='__main__':
 folder=P/sys.argv[1];result=summarize(folder)
 if (folder/'validation.json').is_file():(folder/'duration-result.json').write_text(json.dumps(result,sort_keys=True)+'\n',encoding='utf8')
 print(json.dumps(result))

