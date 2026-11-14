"""Local-only extension of the SAME owner backup/migration regression.

Real DB, Keycloak, edge, Agent, API and original health/TLS/mount validators.
Only provider contracts, DNS routing and private credentials are local fixtures.
No published public port, cloud call or production authority is created.
"""
import ast
import hashlib
import json
import os
from pathlib import Path
import time

API='sha256:d4df9fab3e00817359dedaf863ae78c11995a3076e7fbc442c44cdb15f3e69c8'
AGENT='sha256:4068e241aadb547419449b23b1217d6e528d1f880fa6c77bd9c970ab4162f83a'
PG='sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
LABEL='io.ido.launch0149-staged-test'
ORIGINAL='34bcd68236c945dcaa6c181b1d505867'

def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def sha(v):return hashlib.sha256(v).hexdigest()

def sources(root,modules):
    import importlib.util
    spec=importlib.util.spec_from_file_location('policy_admission_sources',modules/'test_policy_admission.py')
    policy=importlib.util.module_from_spec(spec);spec.loader.exec_module(policy)
    result={name:modules/name for name in ('test_real_services.py','real-services-provider.mjs','real-services-dns.cjs')}
    result.update(policy.sources(root,modules))
    result.update({name:root/'ido-ai-engine/backend/migrations'/name for name in (
        '0001_phase5_knowledge.sql','0004_task_queue_index.sql','0006_model_allowance_provisions.sql')})
    result.update({name:root/'.tmp/creation-display-release-20261111-v1/sealed'/name for name in
        ('viewing-history-install.sql','crowdfunding-install.sql','install.sql')})
    result['database-baseline.mjs']=root/'ops/crowdfunding-cover-20261110/fixtures/database.mjs'
    result['mobile-auth-install.sql']=root/'ops/creation-review18-release-20261029/mobile-auth-install.sql'
    result['seed-startup.mjs']=root/'ops/crowdfunding-cover-20261110/fixtures/seed-startup.mjs'
    result['seed-catalog.sql']=root/'ops/crowdfunding-cover-20261110/fixtures/seed-catalog.sql'
    result['local-service-image-receipt.json']=root/'.tmp/service-fixture-images-c1c8056f477a4dd792dc003cb96fda97/receipt.json'
    result['prepare-local-service-fixtures.py']=modules/'prepare-local-service-fixtures.py'
    return result

def provision(docker,modules,image,identifier,created):
    """UUID-owned Linux directories, matching real bind-mount propagation."""
    engine=json.loads(docker(['info','--format','{{json .}}']).stdout)
    assert engine['OperatingSystem']=='Docker Desktop' and engine['ServerVersion']=='29.6.2'
    paths={role:'/opt/ido-services-test-'+identifier+'/'+role for role in ('external','journal')}
    result=docker(['run','--rm','--pull=never','--network','none','--read-only',
        '--mount','type=bind,src=/opt,dst=/host-opt',
        '--mount','type=bind,src='+str(modules)+',dst=/ops,readonly',
        image,'python','-B','/ops/test_real_services.py','--provision',identifier])
    value=json.loads(result.stdout)
    return dict(paths=paths,identifier=identifier,engine='Docker Desktop 29.6.2',**value)

def provision_linux(identifier):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID,ExtendedKeyUsageOID
    from datetime import datetime,timedelta,timezone
    import secrets
    import re
    assert re.fullmatch('[a-f0-9]{32}',identifier)
    root=Path('/host-opt')/('ido-services-test-'+identifier);root.mkdir(mode=0o755,exist_ok=False)
    (root/'.fixture-owner').write_text(identifier);(root/'.fixture-owner').chmod(0o400)
    p=root/'external';p.mkdir(mode=0o755)
    (root/'journal').mkdir(mode=0o755)
    for name in ('public','alipay-public','mobile-native-auth','socket'):(p/name).mkdir(mode=0o755)
    os.chown(p/'socket',1000,1000)
    def write(name,raw,mode=0o444,uid=0):
        path=p/name
        with path.open('xb') as f:f.write(raw)
        path.chmod(mode);os.chown(path,uid,uid)
    key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    leaf_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'0149 isolated test CA')])
    now=datetime.now(timezone.utc)
    base=lambda:x509.CertificateBuilder().serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(days=1)).not_valid_after(now+timedelta(days=30))
    ca=base().subject_name(name).issuer_name(name).public_key(key.public_key()).add_extension(x509.BasicConstraints(ca=True,path_length=0),True).add_extension(x509.KeyUsage(False,False,False,False,False,True,True,False,False),True).add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()),False).sign(key,hashes.SHA256())
    leaf=base().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'staging.fcztcx.com')])).issuer_name(name).public_key(leaf_key.public_key()).add_extension(x509.BasicConstraints(ca=False,path_length=None),True).add_extension(x509.KeyUsage(True,False,True,False,False,False,False,False,False),True).add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),False).add_extension(x509.SubjectAlternativeName([x509.DNSName('staging.fcztcx.com'),x509.DNSName('ido-ai-private-staging-34bcd682.oss-cn-shenzhen-internal.aliyuncs.com')]),False).add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(key.public_key()),False).add_extension(x509.SubjectKeyIdentifier.from_public_key(leaf_key.public_key()),False).sign(key,hashes.SHA256())
    pem=lambda c:c.public_bytes(serialization.Encoding.PEM).decode()
    tls=dict(format='ido-linux-tls-credentials-v1',executionId=identifier,
        keyPem=leaf_key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()).decode(),certificatePem=pem(leaf),authorityPem=pem(ca))
    write('tls.json',canonical(tls),0o400,1000);write('public/ca.pem',pem(ca).encode())
    write('provider-tls.json',canonical(dict(key=tls['keyPem'],cert=tls['certificatePem'])),0o400,1000)
    for source,dest in (('real-services-provider.mjs','provider.mjs'),('real-services-dns.cjs','public/fixture-dns.cjs')):
        write(dest,(Path('/ops')/source).read_bytes())
    app=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    platform=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    public=lambda k:k.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo)
    write('app-key.pem',app.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()),0o400,1000)
    write('alipay-public/app.pem',public(app));write('alipay-public/platform.pem',public(platform))
    policy=dict(appId='2021000000000001',sellerId='2088000000000001',notifyUrl='https://staging.fcztcx.com/mobile-candidate/app-api/api/payments/provider-events/alipay',keyMode='public_key',signerSocketPath='/run/ido-payment-socket/signer.sock',alipayPublicKeyPath='/run/alipay-public/platform.pem',registeredAppPublicKeyPath='/run/alipay-public/app.pem')
    write('alipay-public/merchant.json',canonical(policy))
    private=dict(gatewaySecret=secrets.token_hex(32),accountsSecret=secrets.token_hex(32))
    write('mobile-native-auth/identity.json',canonical(private),0o400,1000)
    write('mobile-native-auth/api.json',canonical(dict(**private,gatewayClientId='ido-native-gateway',mobileClientId='ido-mobile',accountsClientId='ido-native-accounts',quotaSecret=__import__('base64').b64encode(secrets.token_bytes(32)).decode(),policy=dict(version='2026-10-29',termsUrl='https://www.fcztcx.com/terms.html',privacyUrl='https://www.fcztcx.com/privacy.html'),sms=dict(keyId='LTAIsynthetic000000',secret='syntheticSmsSecret0000000000',signName='Synthetic',templateCode='SMS_339107724',pepper=__import__('base64').b64encode(secrets.token_bytes(32)).decode()))),0o400,1000)
    print(json.dumps(dict(authority=sha(ca.public_bytes(serialization.Encoding.DER)),publicPins={name:dict(bytes=len((p/'alipay-public'/name).read_bytes()),sha256=sha((p/'alipay-public'/name).read_bytes())) for name in ('app.pem','platform.pem','merchant.json')})))

def cleanup(docker,modules,image,external):
    docker(['run','--rm','--pull=never','--network','none','--read-only',
        '--mount','type=bind,src=/opt,dst=/host-opt','--mount','type=bind,src='+str(modules)+',dst=/ops,readonly',
        image,'python','-B','/ops/test_real_services.py','--cleanup',external['identifier']])

def cleanup_linux(identifier):
    import re,stat
    assert re.fullmatch('[a-f0-9]{32}',identifier)
    root=Path('/host-opt')/('ido-services-test-'+identifier)
    assert root.resolve()==root and root.is_dir() and root.stat().st_uid==0
    marker=root/'.fixture-owner'
    assert marker.is_file() and not marker.is_symlink() and marker.stat().st_uid==0 and marker.read_text()==identifier
    allowed={'.fixture-owner','journal/key','journal/data/baseline.coverage','journal/withheld-coverage',
        *('external/'+name for name in ('tls.json','provider-tls.json','app-key.pem','provider.mjs','public/ca.pem',
          'public/fixture-dns.cjs','alipay-public/app.pem','alipay-public/platform.pem','alipay-public/merchant.json',
          'mobile-native-auth/api.json','mobile-native-auth/identity.json','socket/signer.sock','runtime-grant.json'))}
    dirs={'.','external','external/public','external/alipay-public','external/mobile-native-auth','external/socket','journal','journal/data'}
    paths=list(root.rglob('*'));assert len(paths)<=40
    for path in paths:
        meta=path.lstat();relative=path.relative_to(root).as_posix()
        assert not stat.S_ISLNK(meta.st_mode) and meta.st_uid in (0,1000)
        if stat.S_ISDIR(meta.st_mode):assert relative in dirs
        else:
            if relative=='external/runtime-grant.json':
                assert stat.S_ISREG(meta.st_mode) and meta.st_uid==meta.st_gid==0 and stat.S_IMODE(meta.st_mode)==0o444
                grant=json.loads(path.read_bytes());assert grant['executionId']==identifier and grant['scope']=='same-process-until-stop'
            assert relative in allowed and meta.st_nlink==1
            assert stat.S_ISREG(meta.st_mode) or (relative=='external/socket/signer.sock' and stat.S_ISSOCK(meta.st_mode))
    for path in sorted(paths,key=lambda p:len(p.parts),reverse=True):
        if path.is_dir():path.rmdir()
        else:path.unlink()
    root.rmdir()

def adapt(data,config,external,case):
    """Explicit UUID/path/DNS fixture mutations; production scripts stay pinned."""
    assert case in ('success','api-failure','admission-success','admission-route-failure','policy-lost-ack','policy-stale','runtime-success','runtime-lost-ack')
    root=config['root'];identifier=config['executionId'];ext=external['paths']['external'];journal=external['paths']['journal']
    template=json.loads(data['runtime/linux-runtime-template.json']);old_sha=sha(data['runtime/linux-runtime-template.json'])
    replacements={
        '/etc/ido-alipay-api/20260910-v1':ext+'/alipay-public',
        '/run/ido-alipay-signer/socket':ext+'/socket',
        '/etc/ido-mobile-native-auth/20261029-v1':ext+'/mobile-native-auth',
        '/var/lib/ido-account-deletion/'+identifier+'/journal':journal+'/data',
        '/etc/ido-account-deletion/'+identifier+'/key':journal+'/key',
    }
    for before,after in replacements.items():
        data={name:raw.replace(before.encode(),after.encode()) for name,raw in data.items()}
    template=json.loads(data['runtime/linux-runtime-template.json'])
    services=template['compose']['services']
    services['api']['image']=API;services['agent']['image']=AGENT;services['app-db']['image']=PG
    # Real image modules intentionally pin the baseline DB name. Preserve that
    # database name while startup frame ID/resources remain the fresh UUID.
    for name in ('api-start.mjs','agent-start.py'):
        path='release/'+identifier+'/'+name;raw=data[path]
        raw=raw.replace(b'"ido_mobile_candidate_" + ID',json.dumps('ido_mobile_candidate_'+ORIGINAL).encode())
        raw=raw.replace(b'"@app-db:5432/ido_mobile_candidate_" + ID',json.dumps('@app-db:5432/ido_mobile_candidate_'+ORIGINAL).encode())
        raw=raw.replace(b'ido_mobile_candidate_${ID}',('ido_mobile_candidate_'+ORIGINAL).encode())
        data[path]=raw
    # TLS/DNS fixture inputs are pinned public mounts, not weakened health checks.
    for name in ('ca.pem','fixture-dns.cjs'):
        services['api']['volumes'].append(dict(type='bind',source=ext+'/public/'+name,target='/local-'+name,read_only=True,bind={'create_host_path':False}))
    services['api']['environment'].update(NODE_EXTRA_CA_CERTS='/local-ca.pem',NODE_OPTIONS='--require=/local-fixture-dns.cjs')
    # Contract is a real root-owned byte-bound release file (not an extra image layer).
    contract='release/'+identifier+'/designer-deployment-contract.json'
    assert next(m for m in services['api']['volumes'] if m['target']=='/designer-deployment-contract.json')==dict(type='bind',source=root+'/'+contract,target='/designer-deployment-contract.json',read_only=True,bind={'create_host_path':False})
    # API/Agent have only internal networks. Keep the original edge bridge: an
    # all-internal edge loses its published loopback port in Docker, correctly
    # rejected by the original effective-port verifier.
    for role,network in template['networks'].items():
        if role!='edge':network['internal']=True
    # Fixed root tuple in the real release verifier must address the random tree.
    path='runtime/linux-release.py';text=data[path].decode();tree=ast.parse(text)
    node=next(n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ROOT_PARTS' for t in n.targets))
    old=ast.get_source_segment(text,node.value);data[path]=text.replace(old,repr(tuple(root.strip('/').split('/'))+('release',)),1).encode()
    # Pin the synthetic signer public keys using the same copy/hash verifier.
    path='runtime/linux-start.py';text=data[path].decode();tree=ast.parse(text)
    loops=[n for n in ast.walk(tree) if isinstance(n,ast.For) and isinstance(n.iter,ast.Call) and isinstance(n.iter.func,ast.Attribute) and n.iter.func.attr=='items' and isinstance(n.iter.func.value,ast.Dict) and {k.value for k in n.iter.func.value.keys if isinstance(k,ast.Constant)}=={'app.pem','platform.pem','merchant.json'}]
    assert len(loops)==1
    old=ast.get_source_segment(text,loops[0].iter.func.value);data[path]=text.replace(old,repr(external['publicPins']),1).encode()
    # The original public-release verifier reads launchers from release/<id>.
    # Add exact copies of the local trust/DNS inputs to that directory too.
    for name,raw in config.pop('_publicFixtureBytes').items():data['release/'+identifier+'/'+name]=raw
    for row in template['launchers']:
        raw=data['release/'+identifier+'/'+row['name']];row.update(bytes=len(raw),sha256=sha(raw))
    for name in ('ca.pem','fixture-dns.cjs','designer-deployment-contract.json'):
        raw=data['release/'+identifier+'/'+name]
        if not any(row['name']==name for row in template['launchers']):template['launchers'].append(dict(name=name,bytes=len(raw),sha256=sha(raw)))
    raw=canonical(template);data['runtime/linux-runtime-template.json']=raw
    for name in data:
        if name.endswith('.py'):data[name]=data[name].replace(old_sha.encode(),sha(raw).encode())
    manifest=dict(destination=root,newTemplateSha256=sha(raw),files={name:dict(bytes=len(value),sha256=sha(value)) for name,value in data.items() if name!='ai-deployment-manifest.json'})
    data['ai-deployment-manifest.json']=canonical(manifest)
    config.update(authority=external['authority'],templateSha256=sha(raw),manifestSha256=sha(data['ai-deployment-manifest.json']),realServicesCase=case,external=external)
    return data,config

def bootstrap(config,credential):
    raw=Path('/external/tls.json').read_bytes()
    (credential/'tls').write_bytes(raw);os.chown(credential/'tls',1000,1000);(credential/'tls').chmod(0o400)

def seed(owner,B,config,helpers):
    """Exact prior sealed SQL, full engine schema, synthetic review acceptance."""
    receipt=json.loads(Path('/backup-inputs/local-service-image-receipt.json').read_bytes())
    assert receipt['status']=='local-metadata-siblings-verified' and receipt['filesystemLayersChanged'] is False
    assert receipt['images']['api']['image']==API and receipt['images']['agent']['image']==AGENT
    assert all(row['rootfsUnchanged'] and row['allOtherConfigValuesUnchanged'] for row in receipt['images'].values())
    name='ido-staged-test-'+config['executionId']+'-seed-services';helpers[name]=(LABEL,config['executionId'])
    baseline=Path('/backup-inputs/database-baseline.mjs').read_text()
    anchor="'postgresql://postgres:'+ '1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'"
    assert baseline.count(anchor)==1
    prelude="import {readFileSync} from 'node:fs';const input=JSON.parse(readFileSync(0,'utf8'));const fixtureRead=async path=>input.files[path.split('/').at(-1)];\n"
    baseline=prelude+baseline.replace(anchor,'input.connection').replace('await readFile(','await fixtureRead(')
    baseline=baseline.replace('/engine-migrations/','/backup-inputs/').replace('/sealed/','/backup-inputs/')
    startup=Path('/backup-inputs/seed-startup.mjs').read_text()
    assert startup.count(anchor)==1
    startup=prelude+startup.replace(anchor,'input.connection').replace('await readFile(','await fixtureRead(').replace('/fixture/','/backup-inputs/')
    credentials=owner.credentials.read_credentials(config['executionId']);frame=credentials.frame('app-db')
    try:
        database=owner.plan['compose']['services']['app-db']['environment']['POSTGRES_DB']
        payload=canonical(dict(connection='postgresql://postgres:'+bytes(frame).decode().strip()+'@127.0.0.1:5432/'+database,
            files={p.name:p.read_text() for p in Path('/backup-inputs').glob('*.sql')}))
        release=config['root']+'/release/'+config['executionId']
        mounts=[]
        for script,target in [('api-start.mjs','/candidate-start.mjs'),('designer-bind-resources.mjs','/designer-bind-resources.mjs')]:
            mounts+=['--mount','type=bind,src='+release+'/'+script+',dst='+target+',readonly']
        for program in (baseline,startup):
            B.command(B.DOCKER+['run','--rm','--pull=never','-i','--name',name,'--label',LABEL+'='+config['executionId'],
                '--network','container:'+owner.report()['databaseIds']['app-db'],'--read-only','--user','1000:1000',
                '--cap-drop','ALL','--security-opt','no-new-privileges','--log-driver','none',
                *mounts,'--entrypoint','node',API,'--input-type=module','-e',program],payload,timeout=180,limit=65536)
        # Match the original acceptance fixture: psql's complete SQL transaction
        # is not interchangeable with the application's single-query adapter.
        import subprocess
        seeded=subprocess.run(B.DOCKER+['exec','-i',owner.report()['databaseIds']['app-db'],'psql','-X','-U','postgres',
            '-d',database,'-qAt','-v','ON_ERROR_STOP=1'],input=Path('/backup-inputs/seed-catalog.sql').read_bytes(),
            capture_output=True,timeout=30)
        assert seeded.returncode==0,'FIXTURE_CATALOG_SEED_FAILED'
    finally:frame[:]=b'\0'*len(frame);credentials.close()

def promote(owner,B,config,migration,helpers,read_journal=None):
    import re
    identifier=config['executionId'];ext=config['external'];name='ido-staged-test-'+identifier+'-provider'
    helpers[name]=(LABEL,identifier)
    record=Path('/var/lib/ido-mobile-candidate-v1')/('launch0149-migration-'+owner.phase.operation)/'verified.json'
    raw=record.read_bytes();assert json.loads(raw)=={k:v for k,v in migration.items() if k!='replayRefusedBeforeDispatch'}
    evidence=sha(raw);ids=dict(migration['databaseIds']);diagnostics=[];requests=[];mismatches=[]
    original_same=owner.D.same
    def same(actual,expected):
        try:return original_same(actual,expected)
        except owner.D.DockerError:
            import inspect
            caller=inspect.currentframe().f_back
            if caller.f_code.co_name=='verify_container' and caller.f_locals.get('field') in ('Source','Propagation','Type','RW','Driver','Name'):
                mismatches.append(dict(field=caller.f_locals['field'],actual=actual,expected=expected))
            raise
    owner.D.same=same
    def authenticate(value):
        return record.read_bytes()==raw and {r:value['containers'][r]['id'] for r in ids}==ids
    original_start=owner._start_service;original_stop=owner._stop
    def stop_with_diagnostics():
        # Capture before the production stop removes owned containers. Keep only
        # bounded constant codes; never collect arbitrary logs/credentials.
        if diagnostics:return original_stop()
        for role,binding in owner.phase.value['containers'].items():
            try:
                info=json.loads(owner.D.bounded_command(['container','inspect',binding['id']]))[0]
                import subprocess
                result=subprocess.run(B.DOCKER+['container','logs','--tail','30',binding['id']],capture_output=True,timeout=5)
                codes=[]
                for line in (result.stdout+result.stderr).decode(errors='replace').splitlines():
                    if re.fullmatch(r'[A-Z][A-Z0-9_]{1,100}(?: [A-Z][A-Z0-9_]{1,80})?',line):codes.append(line)
                diagnostics.append(dict(role=role,status=info['State']['Status'],exitCode=info['State']['ExitCode'],codes=codes))
            except Exception:diagnostics.append(dict(role=role,inspectionFailed=True))
        return original_stop()
    owner._stop=stop_with_diagnostics
    def start(role,*args):
        if role=='api' and config['realServicesCase']=='api-failure':
            # Actual API startup will fail its authenticated-journal requirement.
            # Keep metadata and all bytes except the coverage record unchanged.
            removal="import fs from 'node:fs';const p='/journal/data/baseline.coverage';if(!fs.existsSync(p))throw Error('FIXTURE_COVERAGE_MISSING');fs.renameSync(p,'/journal/withheld-coverage');"
            fault_name='ido-staged-test-'+identifier+'-withhold';helpers[fault_name]=(LABEL,identifier)
            B.command(B.DOCKER+['run','--rm','--pull=never','--name',fault_name,'--label',LABEL+'='+identifier,
                '--network','none','--read-only','--user','0:0','--cap-drop','ALL','--cap-add','DAC_OVERRIDE',
                '--security-opt','no-new-privileges',
                '--mount','type=bind,src='+ext['paths']['journal']+',dst=/journal','--entrypoint','node',API,'-e',removal],timeout=30,limit=8192)
        original_start(role,*args)
        if role=='edge':
            edge=owner.phase.value['containers']['edge']['id']
            owner.D.bounded_command(['run','-d','--pull=never','--name',name,'--label',LABEL+'='+identifier,
                '--network','container:'+edge,'--read-only','--user','1000:1000','--cap-drop','ALL','--cap-add','NET_BIND_SERVICE',
                '--security-opt','no-new-privileges','--memory','192m','--pids-limit','64',
                '--mount','type=bind,src='+ext['paths']['external']+',dst=/external',
                '--entrypoint','node',API,'/external/provider.mjs'])
            for _ in range(50):
                if b'ISOLATED_PROVIDER_READY' in owner.D.bounded_command(['logs',name]):break
                time.sleep(.1)
            else:raise ValueError('FIXTURE_PROVIDER_NOT_READY')
    owner._start_service=start
    try:
        report=owner.promote(evidence,authenticate=authenticate)
        assert config['realServicesCase']!='api-failure'
        assert report['databaseIds']==ids and owner.phase.value['phase']=='services-ready'
        owner.check();owner._check_services()
        for probe in ('edge','identity','agent','health','readiness'):
            status,headers,body=owner.health.request(probe)
            assert status==(404 if probe=='edge' else 200)
            requests.append(dict(path=owner.health.paths[probe],status=status,bodySha256=sha(body)))
        ready=json.loads(owner.health.request('readiness')[2])
        assert ready['schemaCompatible'] is True and ready['databaseSchemaVersion']=='0149_ai_experience_admission'
        owner.health.paths['closed-gate']='/mobile-candidate/app-api/api/crowdfunding?filter=live&limit=1'
        status,_,_=owner.health.request('closed-gate');assert status==503
        requests.append(dict(path=owner.health.paths['closed-gate'],status=status))
        if config['realServicesCase']!='success':
            from test_policy_admission import run
            return run(owner,B,config,migration,helpers,read_journal)
        return dict(status='real-six-services-ready-after-backup-and-migration',databaseIdsUnchanged=True,
            authenticatedMigrationReceiptBound=True,realTlsAndHealth=True,realIdentity=True,
            http=requests,images={role:owner.plan['compose']['services'][role]['image'] for role in owner.plan['compose']['services']},
            localAgentMetadataSibling=True,allImageFilesystemLayersUnchanged=True,labelVerifierUnchanged=True,
            admissionOpened=False,daily30Published=False,wholeReleaseRehearsal=False)
    except Exception as error:
        # Exit can race the original running-container inspection. Retain the
        # actual refusal code; do not turn unrelated inspect failures into pass.
        if config['realServicesCase']=='api-failure' and str(error) in ('STAGED_SERVICE_START_FAILED','DOCKER_INSPECT_INVALID','DOCKER_RESOURCE_MISMATCH'):
            assert owner.phase.value['phase']=='stopped' and record.read_bytes()==raw
            assert any(row['role']=='api' and row.get('exitCode')==64 for row in diagnostics),diagnostics
            assert any(row['role']=='api' and any(c.startswith('AGENT_EXPERIENCE_API_START_FAILED ') for c in row['codes']) for row in diagnostics),diagnostics
            assert all(row['status']=='running' for row in diagnostics if row['role']!='api'),diagnostics
            return dict(status='real-api-startup-failure-stopped',migrationRecordRetained=True,
                databaseMigrationNotRolledBack=True,automaticReplay=False,sourceVolumesRetained=True,
                coverageWithheldBeforeApiStart=True,ownerRefusalCode=str(error),diagnostics=diagnostics,wholeReleaseRehearsal=False)
        import traceback
        frames=[dict(file=Path(frame.filename).name,line=frame.lineno,function=frame.name) for frame in traceback.extract_tb(error.__traceback__)]
        raise AssertionError(dict(code=str(error),frames=frames,diagnostics=diagnostics,mismatches=mismatches)) from None
    finally:
        owner._start_service=original_start
        owner.D.same=original_same

if __name__=='__main__':
    import sys
    assert sys.platform=='linux' and len(sys.argv)==3 and sys.argv[1] in ('--provision','--cleanup')
    (provision_linux if sys.argv[1]=='--provision' else cleanup_linux)(sys.argv[2])
