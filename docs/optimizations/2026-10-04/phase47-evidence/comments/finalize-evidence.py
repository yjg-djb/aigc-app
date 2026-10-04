from pathlib import Path
from datetime import datetime, timezone
import hashlib, json, subprocess
stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
relative='apps/mobile/tests/home-comments-recovery.test.tsx'
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,data): (stage/name).write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
assert (stage/'baseline'/relative).read_bytes()==(actual/relative).read_bytes()
head=subprocess.check_output(['git','-c',f'safe.directory={actual.as_posix()}','-C',str(actual),'rev-parse','HEAD'],text=True).strip()
files=[{'path':relative,'stagePath':str(stage/relative),'originalSha256':digest(stage/'baseline'/relative),'stagedSha256':digest(stage/relative),'bytes':(stage/relative).stat().st_size}]
write('source-manifest.json',{'phase':47,'part':'comments','status':'staged_frozen_test_only','head':head,'files':files})
executions=[]
for path in sorted(stage.glob('home-comments-*.json')):
    data=json.loads(path.read_text(encoding='utf-8'))
    if data.get('kind')!='recorded_execution_metadata' or 'rawLog' not in data: continue
    assert digest(Path(data['rawLog']))==data['sha256']
    executions.append({'metadata':path.name,**data})
assert len(executions)==5
write('home-comments-verification.json',{
    'kind':'recorded_execution_metadata','phase':47,'part':'comments','recordedAt':datetime.now(timezone.utc).isoformat(),
    'status':'staged_frozen_test_only','head':head,'files':files,'productionChanges':[],
    'rootFullRun':'../../nightly-close/mobile-suite-first.txt: four failures in this original test file; separate reaction eleven failures belong to the other owner.',
    'baseline':{'metadata':'home-comments-baseline-first.json','failed':4,'passed':0,'actualOriginalFixtureByteIdentical':True},
    'cause':[
        'Old content-A/author-A identifiers were rejected by the now-strict request UUID validation before a write could dispatch.',
        'The old singleton publicContent create/detail/comments mocks no longer owned mutation traffic: Phase33 uses a fresh session-bound scoped repository. Therefore the old finish resolver was never registered.',
        'Two old known-receipt recovery assertions expected a repeated create, contradicting Phase33 GET-only recovery after a verified receipt.',
    ],
    'fixtureChanges':[
        'Keep the initial presentation list deliberately empty/stale as before. All mutations and authority reads now run through real typed MobileApiClient, scoped repository, UUID normalization and strict 201/key/replayed/Request-ID receipt decoding, using synthetic HTTP.',
        'Wait for the real POST to dispatch before replacing work or account, then release a valid original-key response. Original draft-clear/preserve and no-old-accept/no-old-retry assertions remain, with zero follow-up authority assertions added.',
        'Original two reopening button cases retain draft clearing, one visible comment, bounded loading and parent metric acceptance. They now require one POST and two authority-read rounds after a known receipt.',
        'Add two genuinely unknown-first-write cases, one per original retry button. They preserve the original two identical create calls, exact key/body/parent/target, one current comment and draft clearing after authority. Same-key guarantees were relocated to the correct unknown scenario, not deleted.',
    ],
    'final':{'metadata':'home-comments-staged-final.json','passed':6,'failed':0,'originalCasesRetained':4,'newUnknownControls':2},
    'checks':{'strictNoUncheckedIndexedAccess':{'metadata':'home-comments-strict-final.json','exitCode':0},
              'targetLint':{'metadata':'home-comments-lint-final.json','exitCode':0,'errors':0,'warnings':0}},
    'intermediate':{'metadata':'home-comments-staged-first.json','passed':2,'failed':4,
                   'cause':'New synthetic wire fixture supplied save_count:null. The existing decoder accepts omitted aggregate as unknown, not explicit null. Fixture corrected to omit it; production unchanged.'},
    'independentReview':{'reviewer':'creation_display_audit','result':'Final source hash 870401fb14ee7ec3a7934dd5b6bbeb261dc475cca8e77d07a6dba6f99b5b004b reviewed against original four cases. Original lifecycle/draft/count/authority guarantees retained; two unknown controls preserve original key/body assertions. No remaining blocker. Reviewer read final6/6 and strict/lint0 metadata without repeating execution.'},
    'boundaries':['Only this test file staged; actual repository unchanged by this agent. No JSX/style/control or production behavior edited.',
                  'Synthetic HTTP and DOM lifecycle evidence only, not device/online service acceptance. No real API, SDK, package build, install or deployment.',
                  'Original raw failures remain intact. Counts are test cases, not number of production bugs; repeated runs and this subset must not be added again to the final full mobile suite.'],
    'executions':executions,
})
print(json.dumps({'files':files,'verifiedRawLogs':len(executions),'finalCases':6},indent=2))
