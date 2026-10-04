import hashlib,json,pathlib,re
stage=pathlib.Path(__file__).parent
actual=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
relative='apps/mobile/tests/home-reaction-recovery.test.tsx'
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
original=stage/'baseline'/relative
final=stage/relative
assert digest(original)==digest(actual/relative),'Actual source must still match the captured baseline'
old_titles=re.findall(r'\)\("([^"\n]+)"|it\("([^"\n]+)"',original.read_text(encoding='utf-8'))
new_titles=re.findall(r'\)\("([^"\n]+)"|it\("([^"\n]+)"',final.read_text(encoding='utf-8'))
assert old_titles==new_titles,'Keep every existing test title and parameterized group'
record={
 'kind':'recorded_execution_metadata','phase':47,'scope':'reaction existing fixture contract repair only',
 'baselineSource':'684b4d3da7898dbab4a9384915f9178ad26cb9db',
 'checkpoint':'checkpoint/uiux-42-phase47-20261005',
 'files':[{'path':relative,'originalSha256':digest(original),'stagedSha256':digest(final),'stagedPath':str(final),'actualUnchanged':True}],
 'tests':{'baseline':{'cases':11,'failed':11,'passed':0,'record':'baseline-first.json'},'final':{'cases':11,'failed':0,'passed':11,'record':'staged-final.json'},'newCases':0,'allOriginalTitlesRetained':True},
 'validation':{'strictNoUncheckedIndexedAccess':'strict-first.json','targetLint':'lint-first.json'},
 'changes':[
  'Use legal UUIDs for creation and author IDs; production repository validation remains unchanged.',
  'Replace the obsolete global publicContent singleton mock with real createMobileApiClient and HTTP response fixtures, exercising the committed-lease repository, request metadata, decoder and exact target checks.',
  'Six home/detail action variants retain UI pending/retry/other-action lock guarantees; acknowledged writes now assert one write and two same-target GETs rather than a second write.',
  'Inline recovery and subsequent cancellation assert two total writes (original true and new false), three GETs, and a different cancellation key.',
  'Two original unknown-action/desired-state cases now model an actually lost first write receipt; they retain same-key/same-arguments assertions, add identical HTTP body and no authority-before-ack checks.',
  'Old target retry isolation and authoritative aggregate display assertions remain.'
 ],
 'failureCause':'Outdated test fixture contracts after phase33; no production/UI change was needed.',
 'limitations':[
  '11 independent existing cases; baseline and final are the same cases, not 22 or new coverage count.',
  'The root 85-file/1188-case initial suite failure log remains the overall evidence and is not added to this targeted count.',
  'Existing non-target presentation component and detail-loading hook fixtures remain mocked; mutations exercise real hooks, bound repository, typed API and decoders with synthetic HTTP/native boundaries.',
  'No actual source copy, Git commit, build, deployment or external request performed by this subagent.'
 ],
}
for name in ['baseline-first','staged-first','staged-final','strict-first','lint-first']:
 execution=json.loads((stage/(name+'.json')).read_text())
 assert digest(stage/execution['rawLog'])==execution['sha256']
(stage/'reaction-fixture-verification.json').write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(record,ensure_ascii=False))
