"""Local Docker network-none transport rehearsal. Creates no images, app builds or host ports."""
import argparse,hashlib,importlib.util,io,json,os,subprocess,sys,tarfile,uuid
from datetime import datetime,timedelta,timezone
from pathlib import Path
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
IMAGES={
    "1.24.0":"nginx@sha256:77e5d4a6ad906c5d3793764085706577fa705b1dc6f244ea0241c4b5e2155385",
    "1.30.6":"nginx@sha256:583b7f2fce1cdb8da5ad5c39ebd3c33b98b87d493190e548bdee1fa8c619c311",
}
SOURCE_FILES=('http-entry.conf.in','entry.conf.in','fixture_client.py','fixture_upstream.py','rehearse.py','render.py','test_render.py')
PYTHON="python:3.12-slim"
RUN=uuid.uuid4().hex[:12]
WORK=ROOT/'.tmp'/('production-entry-'+RUN)
LABEL='io.ido.production-entry-rehearsal'
created=[]
def run(args,timeout=120,check=True):
    r=subprocess.run(['docker',*args],capture_output=True,text=True,timeout=timeout)
    if check and r.returncode:raise RuntimeError('DOCKER_FAILED '+r.stderr[-2000:])
    return r

def certs():
    ca_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'IDO synthetic rehearsal CA')])
    now=datetime.now(timezone.utc)
    ca=x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(ca_key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=1)).not_valid_after(now+timedelta(days=1)).add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True).sign(ca_key,hashes.SHA256())
    (WORK/'ca.pem').write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    for filename,host in [('public','api.fcztcx.com'),('upstream','staging.fcztcx.com'),('untrusted','staging.fcztcx.com')]:
        key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        cert=x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,host)])).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=1)).not_valid_after(now+timedelta(days=1)).add_extension(x509.SubjectAlternativeName([x509.DNSName(host)]),critical=False).add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True).sign(key if filename=='untrusted' else ca_key,hashes.SHA256())
        (WORK/(filename+'.pem')).write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        (WORK/(filename+'-key.pem')).write_bytes(key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))

def create(name,image,args,network='none',mount='/fixture',user='1000:1000'):
    result=run(['create','--pull=never','--name','ido-entry-'+RUN+'-'+name,'--label',LABEL+'='+RUN,'--network',network,'--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user',user,'--memory','128m','--pids-limit','96','--mount','type=bind,source='+str(WORK)+',target='+mount+',readonly',*args[0],image,*args[1]])
    cid=result.stdout.strip();created.append(cid);run(['start',cid]);return cid

def acme_archive():
    # The unprivileged gateway extracts only these generated entries into its tmpfs.
    # This also exercises Linux symlinks without creating Windows host symlinks.
    output=WORK/'synthetic-acme.tar'
    with tarfile.open(output,'w') as archive:
        for name in ('.well-known','.well-known/acme-challenge'):
            entry=tarfile.TarInfo(name);entry.type=tarfile.DIRTYPE;entry.mode=0o755;entry.uid=101;entry.gid=101;archive.addfile(entry)
        entry=tarfile.TarInfo('.well-known/acme-challenge/Synthetic_ChallengeToken_0123456789012345678901')
        value=b'Synthetic-key-authorization.not-a-real-account-key'
        entry.size=len(value);entry.mode=0o644;entry.uid=101;entry.gid=101;archive.addfile(entry,io.BytesIO(value))
        entry=tarfile.TarInfo('.well-known/acme-challenge/Linked_ChallengeToken_012345678901234567890123')
        entry.type=tarfile.SYMTYPE;entry.linkname='/etc/nginx/ido-entry-rehearsal/ca.pem';entry.mode=0o777;entry.uid=101;entry.gid=101;archive.addfile(entry)
    return output

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--nginx-version',choices=tuple(IMAGES),default='1.24.0')
    args=parser.parse_args()
    nginx=IMAGES[args.nginx_version]
    evidence=HERE/('transport-validation-nginx'+args.nginx_version.replace('.','')+'-bootstrap-v1.json')
    WORK.mkdir(parents=True,exist_ok=False)
    spec=importlib.util.spec_from_file_location('render',HERE/'render.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    # Synthetic address only. Never import a real Keycloak address into the rehearsal.
    os.environ[mod.REVOKE_UPSTREAM_ENV] = '10.254.254.99:18080'
    text=mod.render('/etc/nginx/ido-entry-rehearsal/public.pem','/etc/nginx/ido-entry-rehearsal/public-key.pem','/etc/nginx/ido-entry-rehearsal/ca.pem')
    (WORK/'entry.conf').write_text(mod.render_bootstrap(),encoding='utf-8',newline='\n')
    (WORK/'nginx.conf').write_text('pid /tmp/nginx.pid;\nerror_log /dev/stderr warn;\nevents { worker_connections 128; }\nhttp { client_body_temp_path /tmp/client-body; proxy_temp_path /tmp/proxy; include /etc/nginx/ido-entry-rehearsal/entry.conf; }\n',encoding='utf-8',newline='\n')
    for filename in ('fixture_upstream.py','fixture_client.py'):(WORK/filename).write_bytes((HERE/filename).read_bytes())
    # No host publication or external route exists; nginx joins the synthetic target namespace.
    target=create('target',PYTHON,([],['python','-I','-B','-c','import time; time.sleep(300)']))
    gateway=create('nginx',nginx,(['--tmpfs','/var/lib/letsencrypt/ido-production-api:rw,noexec,nosuid,size=1m,uid=101,gid=101','--tmpfs','/var/cache/nginx:rw,noexec,nosuid,size=16m,uid=101,gid=101','--tmpfs','/tmp:rw,noexec,nosuid,size=16m,uid=101,gid=101','--tmpfs','/var/log/nginx:rw,noexec,nosuid,size=4m,uid=101,gid=101','--entrypoint','nginx'],['-c','/etc/nginx/ido-entry-rehearsal/nginx.conf','-g','daemon off;']),network='container:'+target,mount='/etc/nginx/ido-entry-rehearsal',user='101:101')
    acme_archive()
    run(['exec',gateway,'tar','-xf','/etc/nginx/ido-entry-rehearsal/synthetic-acme.tar','-C','/var/lib/letsencrypt/ido-production-api','--no-same-owner'])
    tested=run(['exec',gateway,'nginx','-t','-c','/etc/nginx/ido-entry-rehearsal/nginx.conf']);print(tested.stderr.strip(),flush=True)
    bootstrap_result=run(['exec',target,'python','-I','-B','/fixture/fixture_client.py','--bootstrap'])
    print(bootstrap_result.stdout,flush=True)
    bootstrap=json.loads(bootstrap_result.stdout.strip().splitlines()[-1])
    # Only after HTTP-only acceptance do synthetic certificates/upstream exist.
    certs()
    run(['exec','-d',target,'python','-I','-B','/fixture/fixture_upstream.py'])
    (WORK/'entry.conf').write_text(text,encoding='utf-8',newline='\n')
    tested=run(['exec',gateway,'nginx','-t','-c','/etc/nginx/ido-entry-rehearsal/nginx.conf']);print(tested.stderr.strip(),flush=True)
    run(['exec',gateway,'nginx','-s','reload','-c','/etc/nginx/ido-entry-rehearsal/nginx.conf'])
    result=run(['exec',target,'python','-I','-B','/fixture/fixture_client.py'],timeout=100)
    print(result.stdout,flush=True)
    proof=json.loads(result.stdout.strip().splitlines()[-1])
    proof['checks']=['bootstrap/'+name for name in bootstrap['checks']]+proof['checks']
    proof['bootstrap']=bootstrap
    proof['transition']='same-config-path: http-only -> full after synthetic certificate creation'
    proof['realCertbotInvoked']=False
    proof['renewalHookAcceptance']=False
    for marker in ('wrong-host','wrong-ca'):
        flag=WORK/marker;flag.write_text('synthetic',encoding='ascii')
        try:
            run(['exec',gateway,'nginx','-s','reload','-c','/etc/nginx/ido-entry-rehearsal/nginx.conf'])
            negative=run(['exec',target,'python','-I','-B','/fixture/fixture_client.py','--unavailable'])
            print(marker+': '+negative.stdout.strip(),flush=True);proof['checks'].append('upstream-tls-'+marker+'-rejected')
        finally:flag.unlink()

    proof.update({'observedAt':datetime.now(timezone.utc).isoformat(),'nginxImage':nginx,'nginxVersion':run(['exec',gateway,'nginx','-v']).stderr.strip(),'sourceFiles':{name:hashlib.sha256((HERE/name).read_bytes()).hexdigest() for name in SOURCE_FILES},'servicesChanged':False,'mobileBuilds':0,'isolatedNetwork':'none','publicHostPorts':0,'actualHostNginxVerified':False,'liveDnsAndCertificateVerified':False,'distribution':'official-alpine-container; not Ubuntu host package','acmeCertificateIssued':False,'renewalJobInstalled':False,'webroot':'/var/lib/letsencrypt/ido-production-api'})
    evidence.write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8',newline='\n')
    print(json.dumps({'status':proof['status'],'groups':len(proof['checks']),'evidence':str(evidence)}),flush=True)

if __name__=='__main__':
    try:main()
    except BaseException:
        for cid in created:
            result=run(['logs',cid],check=False)
            (WORK/(cid+'-failure.log')).write_text(result.stdout+result.stderr,encoding='utf-8')
            print((result.stdout+result.stderr)[-2000:],file=sys.stderr)
        raise
    finally:
        for cid in reversed(created):
            data=json.loads(run(['inspect',cid]).stdout)[0]
            if data.get('Config',{}).get('Labels',{}).get(LABEL)!=RUN:raise RuntimeError('CLEANUP_IDENTITY_CHANGED')
            run(['rm','-f',cid])
        # Exact generated synthetic key files only; no recursive workspace removal.
        for name in ('public-key.pem','upstream-key.pem','untrusted-key.pem'):
            target=WORK/name
            if target.parent.resolve()!=WORK.resolve():raise RuntimeError('CLEANUP_PATH_CHANGED')
            target.unlink(missing_ok=True)
