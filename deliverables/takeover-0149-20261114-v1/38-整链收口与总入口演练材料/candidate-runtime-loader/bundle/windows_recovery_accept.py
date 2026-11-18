"""Offline Windows acceptance. No SSH, secret output or plaintext backup files."""
import argparse,hashlib,importlib.util,json,os,re,sys,uuid
from pathlib import Path

def accept(E,root,bundle_digest,packet,operation,capsule,recipient,output):
    E.require(sys.platform=='win32','WINDOWS_REQUIRED');manifest,source=E.verify_bundle(root,bundle_digest)
    E.require(str(uuid.UUID(operation))==operation and re.fullmatch('[a-f0-9]{64}',capsule) is not None,'ACCEPT_SCOPE')
    import production_journal_recovery as J
    import recovery_recipient as R
    R.acl(recipient);public=R.read(recipient/'recipient-public.json',16384)
    E.require(public==source['release-prepare-inputs/recipient-public.json'],'RECIPIENT_NOT_SELECTED')
    raw=E.read(packet,E.MAX);files=E.parse_recovery(raw,operation,capsule)
    # Preserve the encrypted inputs inside the selected ACL/DPAPI custody area
    # before producing proof. No plaintext dump or key is written anywhere.
    scope=recipient/('execution-'+uuid.UUID(operation).hex)
    E.require(not os.path.lexists(scope),'ACCEPT_PREVIOUS_ATTEMPT');scope.mkdir();R.acl(scope,initialize=True)
    R.write(scope/'intent.json',E.canonical(dict(operationId=operation,capsuleSha256=capsule,packetSha256=E.sha(raw))))
    R.write(scope/'recovery.zip',raw)
    E.require(E.read(scope/'recovery.zip',E.MAX)==raw,'CUSTODY_PACKET_READBACK')
    proof=J.accept_full(recipient,files['journal-envelope.json'],files['backup-envelope.json'],files['receipt.json'],{n:files[n] for n in ('app.binding.json','app.dump.aesgcm','identity.binding.json','identity.dump.aesgcm')})
    R.write(scope/'signed-recovery.json',proof)
    E.require(R.read(scope/'signed-recovery.json',131072)==proof,'PROOF_READBACK')
    E.write(output,proof,0o600)
    return dict(status='windows-full-recovery-verified',operationId=operation,signedReceipt=str(output),encryptedCustodyDirectory=str(scope),
        plaintextFilesWritten=False,privateKeyPrinted=False,serverDeploymentVerified=False)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for n in ('bundle-sha256','packet','operation','capsule-sha256','recipient','output'):p.add_argument('--'+n,required=True)
    a=p.parse_args();root=Path(__file__).resolve().parent
    raw=(root/'manifest.json').read_bytes()
    if hashlib.sha256(raw).hexdigest()!=a.bundle_sha256:raise ValueError('EXECUTION_BOOTSTRAP_MANIFEST')
    manifest=json.loads(raw)
    for n in ('execution_bundle.py','windows_recovery_accept.py'):
        b=(root/n).read_bytes()
        if manifest['files'][n]!=dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest()):raise ValueError('EXECUTION_BOOTSTRAP_SOURCE')
    spec=importlib.util.spec_from_file_location('execution_bundle',root/'execution_bundle.py');E=importlib.util.module_from_spec(spec);spec.loader.exec_module(E)
    E.verify_bundle(root,a.bundle_sha256);sys.path.insert(0,str(root))
    result=accept(E,root,a.bundle_sha256,Path(a.packet).absolute(),a.operation,a.capsule_sha256,Path(a.recipient).absolute(),Path(a.output).absolute())
    print(json.dumps(result,sort_keys=True))
if __name__=='__main__':
    try:main()
    except Exception as e:
        code=str(e);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(e).__name__
        print(json.dumps(dict(status='windows-recovery-refused',code=code,automaticRetry=False)));raise SystemExit(1)
