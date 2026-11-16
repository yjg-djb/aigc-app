"""Explicit LOCAL TEST release authority; never install this adapter on a server."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import deployment_lease as L
import maintenance_backup as B
import production_release_finish as F

selected=None


def release_configuration(process):
    return F.configuration(dict(status='release-configuration',operationId=selected['operationId'],
        actor='00000000-0000-4000-8000-000000000001',reason=F.REASON),selected['operationId'])


def restore_workers(process):
    # Synthetic unit evidence for the IPC callback test only.
    return F.workers(dict(status='release-workers-restored',operationId=selected['operationId'],
        runtimePins=selected['runtimePins'],evidenceSha256=B.sha(b'explicit synthetic task receipt'),
        actualUnitsVerified=True,legacyRetentionSuppressed=True),selected['operationId'],selected['runtimePins'])


def prepare(config,package):
    global selected
    assert config['fixtureOnly'] is True and config['productionEvidence'] is False
    selection=config['selection'];private=Path(config['leaseDirectory'])
    selected=selection
    raw=(private/'progress.json').read_bytes()
    assert B.sha(raw)==config['progressSha256']
    def source():package.recheck();return True
    lease=L._Lease(private,selection['executionId'],'a'*64,config['progressSha256'],source,lambda data:data==raw)
    spec=importlib.util.spec_from_file_location('original_gate',package.path.parent/'linux-admission.py')
    G=importlib.util.module_from_spec(spec);spec.loader.exec_module(G)
    gate=SimpleNamespace(RECORD=G.RECORD,verify=lambda:G.verify(Path(selection['admissionDirectory'])))
    assert G.RECORD==bytes.fromhex(config['admissionRecordHex'])
    def authenticate(value):
        package.recheck()
        return value==selection and B.sha(Path(config['ownerUnitPath']).read_bytes())==config['ownerUnitFileSha256']
    return lease,selection,authenticate,gate
