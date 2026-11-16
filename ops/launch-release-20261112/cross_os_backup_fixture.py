"""Test-only encrypted transfer of real PG dumps; no production authority."""
import json, os, time
from pathlib import Path
import execution_bundle as E
import maintenance_backup as B
import production_journal_recovery as J
import recovery_recipient as R

def recover(owner,backup,directory,key,node):
    exchange=Path('/cross-os');public=json.loads((exchange/'public.json').read_bytes())
    R.public_key(public);operation=owner.phase.operation
    raw=B.canonical(backup);checkpoint=B.sha(B.canonical(backup['journal']))
    binding=dict(deploymentId=R.DEPLOYMENT,operationId=operation,purpose='backup-key',
        checkpointSha256=checkpoint,challenge=os.urandom(32).hex())
    envelope=R.seal(public,B.canonical(dict(format='ido-launch0149-backup-key-material-v1',
        backupReceiptSha256=B.sha(raw),key=R.b64(key))),binding);key=None
    # Only this run's randomly generated journal material enters this pipe.
    # It is immediately encrypted to Windows; never printed or stored plaintext.
    material=json.loads(node("import fs from 'node:fs';console.log(JSON.stringify({key:fs.readFileSync('/journal/key','ascii'),baseline:fs.readFileSync('/journal/data/baseline.coverage').toString('base64')}));"))
    J.baseline(R.un64(material['key']),R.un64(material['baseline']),backup['journal'])
    jb=dict(binding,purpose='journal-key',challenge=os.urandom(32).hex())
    je=R.seal(public,B.canonical(dict(format='ido-launch0149-first-journal-material-v1',
        key=material['key'],baseline=material['baseline'],journal=backup['journal'],
        backupReceiptSha256=B.sha(raw),backupEnvelopeSha256=B.sha(envelope))),jb);material=None
    files={role+s:(directory/(role+s)).read_bytes() for role in ('app','identity') for s in ('.binding.json','.dump.aesgcm')}
    capsule=E.sha(E.canonical(dict(fixtureOnly=True,operationId=operation,runtimePins=owner.inputs.pins)))
    packet=E.recovery_packet(operation,capsule,dict(operationId=operation,receipt=raw,
        backupEnvelope=envelope,journalEnvelope=je,files=files))
    with (exchange/'recovery.zip').open('xb') as f:f.write(packet);f.flush();os.fsync(f.fileno())
    with (exchange/'request.json').open('xb') as f:
        f.write(E.canonical(dict(operation=operation,capsule=capsule,packetSha256=E.sha(packet))));f.flush();os.fsync(f.fileno())
    deadline=time.monotonic()+300
    while not (exchange/'signed.json').exists():
        owner.check();assert time.monotonic()<deadline,'CROSS_OS_WAIT_TIMEOUT';time.sleep(.3)
    proof=json.loads((exchange/'signed.json').read_bytes())
    assert set(proof)=={'backup','journal'}
    assert R.verify_receipt(public,R.un64(proof['backup']),binding,envelope) is True
    assert R.verify_receipt(public,R.un64(proof['journal']),jb,je) is True
    # Check that a valid signature cannot authorize a different operation.
    wrong=dict(binding,challenge=os.urandom(32).hex())
    try:R.verify_receipt(public,R.un64(proof['backup']),wrong,envelope)
    except ValueError:pass
    else:raise AssertionError('CROSS_OPERATION_PROOF_ACCEPTED')
    owner.check()
    assert owner.phase.value['phase']=='db-ready' and owner.report()['databaseIds']=={r+'-db':v['containerId'] for r,v in backup['databases'].items()}
    evidence=dict(status='real-dumps-and-journal-recovered-on-windows',operationId=operation,
        packetSha256=E.sha(packet),signedProofSha256=E.sha((exchange/'signed.json').read_bytes()),
        dumpBytes={r:v['sealedBytes'] for r,v in backup['databases'].items()},databaseIdsUnchanged=True,
        migrationNotStartedBeforeAcceptance=True,wrongContextSignatureRefused=True,
        productionKeyCustody=False,formalHostControllerUsed=False,wholePackageRehearsal=False)
    with (exchange/'linux-accepted.json').open('xb') as f:f.write(E.canonical(evidence))
    return evidence
