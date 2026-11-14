"""Read-only peer verification of already-completed local fixture evidence."""
import hashlib
import json
from pathlib import Path
import re

HERE=Path(__file__).resolve().parent
SRC=HERE.parent/'maintenance-control-20261114-v1'
OPS=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
EXPECTED={
    'test_staged_systemd_db.py':'fad6af7a99af0ce6084d445e7d724d729af1b6f87271cfb26447a3cd1c1f6412',
    'staged-systemd-controller.py':'992a53404c5feb1dc6a8e0c449249b5c3344868e01b6d5bc8bf443e8345aa7cf',
    'staged-systemd-entry.py':'84ef7dd6f7e51d18e1daf01c0dba8315b7279b12e7a80a5fb8b18506c1073930',
    'docker-stdio-bridge.py':'e51b4814c6ddac98c9ac79040f6ae126feccb629fbdaa87a6008369825563ee9',
    'staged-systemd-db.md':'1970ea6503f2e39c25a75fd3af1b5258a366dd5cee14fd301a88604479e1c1a9'}
CASES={
    'graceful':'systemd-db-graceful-ef93f6494c6746cd97ee824d8476a408',
    'crash':'systemd-db-crash-995a2951f41f4be889e26c66ba42723f'}
def sha(raw):return hashlib.sha256(raw).hexdigest()
def pin(path):
    raw=path.read_bytes();return dict(bytes=len(raw),sha256=sha(raw))
source_pins={}
for name,digest in EXPECTED.items():
    raw=(SRC/name).read_bytes()
    assert sha(raw)==digest and b'\r' not in raw
    assert (OPS/name).read_bytes()==raw
    source_pins[name]=dict(bytes=len(raw),sha256=digest,formalOpsByteEqual=True)
records=[]
for case,folder in CASES.items():
    path=SRC/folder/'proof.json';proof=json.loads(path.read_bytes());result=proof['result']
    cleanup_path=path.parent/'cleanup-confirmed.json';cleanup=json.loads(cleanup_path.read_bytes())
    assert proof['case']==case and proof['status']=='passed' and proof['errors']==[]
    assert proof['bootStable'] and proof['bootBefore']==proof['bootAfter']
    assert proof['unitsRemoved'] and proof['fixtureDirectoryRemoved'] and proof['globalPathsUnchanged']
    assert proof['realDatabaseServices']==2 and proof['realManager'] and proof['realTemplateHandoff']
    assert proof['fixtureUid']==65534 and proof['fixtureUser']=='nobody'
    for key in ('productionUidVerified','encryptedCredentialDecryptionVerified','realRootDeploymentLease',
                'writerQuiescenceVerified','productionUnitAuthentication','old110FullStackRun',
                'fullProductionSystemdIntegrationVerified','productionEvidence','deploymentReady','watchdogIntervalSubstitution'):
        assert proof[key] is False
    assert proof['namespaceMirrorSynthetic'] and proof['syntheticCredential']
    for name,digest in proof['handoffSourcePins'].items():assert EXPECTED[name]==digest
    for key,name in [('ownerSha256','staged-owner.py'),('runnerSha256','staged-runner.py'),('protocolSha256','staged-protocol.py')]:
        assert proof[key]==sha((OPS/name).read_bytes())
    assert proof['sourcePins']['stopped-template-handoff.py']['sha256']==sha((OPS/'stopped-template-handoff.py').read_bytes())
    assert proof['baselineFixtureFiles']==110 and proof['runtimeFixtureFiles']==116
    handoff=result['handoff'];before,after=handoff['before'],handoff['after']
    assert handoff['status']=='handoff-applied' and handoff['originalJournal'] and handoff['rootAuthorityGuardSynthetic']
    assert before['status']==after['status']=='stopped' and after['revision']==before['revision']+1
    assert before['runtimeTemplateSha256']!=after['runtimeTemplateSha256']
    assert before['resources']['volume']==after['resources']['volume']==result['finalState']['resources']['volume']
    assert result['finalState']['status']=='stopped' and result['finalState']['resources']['container']=={} and result['finalState']['resources']['network']=={}
    events=result['events']
    assert sum(e['event']=='entry' and e['role']=='main' for e in events)==1
    assert [e['name'] for e in events if e['event']=='credential-file-open']==['runtime']
    assert not any(e['event']=='notify-READY=1' for e in events)
    native=[e for e in events if e['event']=='native-docker-probe-passed']
    health=[e for e in events if e['event']=='notify-WATCHDOG=1']
    assert len(native)==1 and native[0]['role']=='handoff' and len(health)>=1
    assert native[0]['monotonic']<next(e['monotonic'] for e in events if e['event']=='entry' and e['role']=='main')
    healthy=result['healthyManager']
    assert result['activeBeforeDbHealthy'] and healthy['type']=='exec' and healthy['watchdogUsec']==300000000
    assert healthy['mainPid']==health[0]['pid'] and healthy['active']=='active' and healthy['watchdogTimestamp']>0
    ids=result['realDatabaseIds'];assert set(ids)=={'app-db','identity-db'} and len(set(ids.values()))==2
    assert all(re.fullmatch('[a-f0-9]{64}',value) for value in ids.values()) and ids==health[0]['databaseIds']
    post=result['post']
    assert post['status']=='staged-recovery-stopped' and post['databaseStopConfirmed'] and post['stopConfirmed']
    assert post['credentialsRead'] is False and post['startDispatched'] is False
    assert len(proof['ownedEmptyAttachmentDirectories'])==2
    if case=='graceful':
        assert result['main']['report']['status']=='staged-runner-stopped' and result['failure'] is None
        assert proof['attachmentDirectoriesRemainingAfterOwnerStop']==[]
    else:
        manager=result['managerMain'];failure=result['failure']
        assert manager['result']=='signal' and manager['execMainStatus']==9 and manager['restarts']==0
        assert failure['status']=='staged-recovery-stopped' and failure['credentialsRead'] is False and failure['startDispatched'] is False
        assert next(e['monotonic'] for e in events if e['role']=='post' and e['event']=='entry-complete')<next(e['monotonic'] for e in events if e['role']=='failure' and e['event']=='entry')
        assert proof['attachmentDirectoriesRemainingAfterOwnerStop']==proof['ownedEmptyAttachmentDirectories']
    assert all(e['event']!='external-guard-run' for e in events if e['role'] in ('post','failure'))
    bridge=proof['bridge'];assert bridge['activeConnections']==0 and bridge['connectionsOpened']==bridge['connectionsClosed']
    assert bridge['bodyLogging'] is False and bridge['responseRewriting'] is False and bridge['tcpListener'] is False
    assert set(bridge['fixedErrors'])<={'BRIDGE_CONNECTION_CLOSED'}
    assert cleanup['status']=='exact-local-test-resources-removed' and cleanup['localTestVolumeCount']==2
    assert cleanup['fallbackContainerRemovals']==[] and cleanup['fallbackNetworkRemovals']==[]
    assert cleanup['daemonDirectoryRemoved'] and cleanup['sourceTreeMarkerAndHashesVerified'] and cleanup['localTestVolumesRemoved']
    assert cleanup['productionResourcesTouched'] is False and cleanup['sourceVolumesRemoved'] is False
    assert cleanup['daemonIdentityAfter']==json.loads((path.parent/'daemon-namespace.json').read_bytes())
    records.append(dict(case=case,proof=dict(path=str(path),**pin(path)),cleanup=dict(path=str(cleanup_path),**pin(cleanup_path)),
        sourcePinsMatch=True,handoffRevisionBefore=before['revision'],handoffRevisionAfter=after['revision'],
        realDatabaseCount=2,healthyMainPid=healthy['mainPid'],singleMainInvocation=True,
        recoveryStartDispatched=False,recoveryCredentialRead=False,finalStateStopped=True,
        originalVolumesPreservedUntilFixtureCleanup=True,fallbackContainerRemovals=0,fallbackNetworkRemovals=0,
        bridgeConnectionsOpened=bridge['connectionsOpened'],bridgeConnectionsClosed=bridge['connectionsClosed'],
        fixedTransportClosureCount=len(bridge['fixedErrors']),bootStable=True,ownedUnitsAndDirectoryRemoved=True,
        attachmentDirectoriesRecordedAtHealth=2,attachmentDirectoriesRequiringFixtureCleanup=0 if case=='graceful' else 2))
report=dict(format='ido-stage16-independent-readonly-review-v1',status='passed-with-explicit-local-scope',
    sourcePins=source_pins,sourceLineEndings='LF-no-CR',proofReviewCases=records,
    sourceReview=['Original product owner/runner/protocol/handoff remain pinned; the added entry is an isolated test adapter.',
        'Native Docker info and daemon ID must match before the synthetic old Journal is initialized or handed off.',
        'Same random absolute runtime paths in WSL and daemon namespaces are two explicitly synthetic copies, not shared storage.',
        'RuntimeInputs, exact mount.Source and container-copy checks remain in the actual original product paths.',
        'Both health observations come from the actual runner and two real PostgreSQL services; systemd tracks the same main PID.',
        'SIGKILL cleanup accepts only the two empty Attachment directories recorded during health; same device/inode/mode/UID/GID/nlink and emptiness are rechecked.',
        'Cleanup deletes exact owned resources; no blanket tmp prefix deletion, recursive global delete, prune or business-volume mount.',
        'Current Windows driver uses trusted local PATH resolution for docker; the bridge uses the absolute official Windows Docker.exe path. Both select and verify the fixed local desktop-linux endpoint.'],
    boundaries=['UID 65534 nobody/nogroup is a test substitution; production ecs-user/UID 1000 is not accepted by this evidence.',
        'Old 110 full stack is not run; old stopped state is synthetic, while Journal/file locking and template handoff are real.',
        'Root source authorization, root deployment lease and writer quiescence callbacks are synthetic; this does not combine the full maintenance controller.',
        'LoadCredential materialization and the original parser are real; input secrets are synthetic, and LoadCredentialEncrypted is not tested.',
        'The transparent stdio bridge and mirrored runtime trees are local test infrastructure, not a proposed production dependency.',
        'Crash transport closure codes are retained; successful owner/recovery facts and zero remaining connections do not erase them.',
        'Formal ops files are byte-identical; formal-path reruns are handled by the root/release agent and are not claimed executed by this peer.'],
    AUnitControl=dict(status='draft-not-installed',onlyMockTokenTests=3,realWriterControlVerified=False),
    externalActionsExecutedByThisReview=0,additionalTestCasesRun=0,formalOpsFilesByteEqual=True,
    fullProductionSystemdIntegrationVerified=False,writerQuiescenceVerified=False,deploymentReady=False)
(HERE/'staged-systemd-independent-review.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
names=['review_staged_systemd_db.py','staged-systemd-independent-review.json']
manifest=dict(format='ido-independent-copy-manifest-v1',files=[dict(name=name,source=str(HERE/name),**pin(HERE/name)) for name in names])
(HERE/'staged-systemd-independent-copy-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf8')
print(json.dumps(dict(status=report['status'],sourcePins=source_pins,review=pin(HERE/'staged-systemd-independent-review.json'),manifest=pin(HERE/'staged-systemd-independent-copy-manifest.json'))))
