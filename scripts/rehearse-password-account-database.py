"""Local synthetic PostgreSQL backup/restore and actual private account command.

No host ports, remote daemon, production data or provider calls. Row contents
remain in isolated databases; output contains only change counts and evidence.
"""
import importlib.util
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
PG = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
KC = 'sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a'
NODE = 'sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97'
LABEL = 'io.ido.password-account-database-test'
REALM = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'


def main():
    if sys.argv[1:] not in (['--local-synthetic'], ['--local-synthetic','--interrupt-consumer-reply'], ['--local-synthetic','--abort-before-create']) or os.environ.get('DOCKER_HOST') or os.environ.get('DOCKER_CONTEXT'):
        raise ValueError('LOCAL_SYNTHETIC_REQUIRED')
    interrupted = '--interrupt-consumer-reply' in sys.argv[1:]
    aborted = '--abort-before-create' in sys.argv[1:]
    def docker(args, raw=None, timeout=90, check=True):
        result = subprocess.run(['docker', *args], input=raw, capture_output=True, timeout=timeout)
        if check and result.returncode:
            raise ValueError('LOCAL_DOCKER_' + args[0])
        return result
    context = json.loads(docker(['context','inspect']).stdout)[0]
    if not context['Endpoints']['docker']['Host'].startswith(('npipe://','unix://')):
        raise ValueError('LOCAL_DAEMON_REQUIRED')
    run = secrets.token_hex(12)
    folder = ROOT / '.tmp' / ('password-db-' + run)
    imports = folder / 'imports'; imports.mkdir(parents=True)
    for realm in (REALM,'ido-store','ido-platform'):
        salt=secrets.token_bytes(16)
        old_user={'username':'historical-synthetic','enabled':True,'credentials':[{'type':'password',
            'credentialData':json.dumps({'algorithm':'pbkdf2-sha256','hashIterations':27500}),
            'secretData':json.dumps({'salt':base64.b64encode(salt).decode(),'value':base64.b64encode(hashlib.pbkdf2_hmac('sha256',secrets.token_bytes(32),salt,27500)).decode()})}]}
        (imports / (realm + '.json')).write_text(json.dumps({'realm':realm,'enabled':True,'sslRequired':'none',
            'registrationAllowed':False,'accessTokenLifespan':60,'users':[old_user]}))
    spec=importlib.util.spec_from_file_location('identity_audit',ROOT/'ops/mobile-candidate/identity-database-audit.py')
    audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit)
    owned=[]; network=None; journal=None
    def create(role,image,args,command):
        cid=docker(['create','--pull=never','--name','ido-password-'+run+'-'+role,'--label',LABEL+'='+run,
            '--log-driver=none','--memory=1g','--pids-limit=256',*args,image,*command]).stdout.decode().strip()
        owned.append(cid);return cid
    def database(role, private_network):
        cid=create(role,PG,['--network',private_network,'--tmpfs','/var/lib/postgresql/data:rw,size=512m',
            '-e','POSTGRES_DB=keycloak','-e','POSTGRES_USER=keycloak','-e','POSTGRES_PASSWORD=local-synthetic-only'],[])
        docker(['start',cid])
        for _ in range(120):
            if docker(['exec',cid,'pg_isready','-U','keycloak'],check=False).returncode==0:return cid
            time.sleep(.5)
        raise ValueError('POSTGRES_START_TIMEOUT')
    def query(cid,sql):
        return docker(['exec','-i',cid,'psql','-XAtq','-U','keycloak','-d','keycloak','-v','ON_ERROR_STOP=1'],
            raw=("BEGIN READ ONLY; SET LOCAL statement_timeout='8s'; "+sql+' ROLLBACK;').encode()).stdout.decode()
    def snapshot(cid):return audit.snapshot(lambda sql:query(cid,sql))
    try:
        network=docker(['network','create','--internal','--label',LABEL+'='+run,'ido-password-'+run]).stdout.decode().strip()
        pg=database('primary',network)
        # Share the database namespace, so no host/network-address discovery is needed.
        env=['--network','container:'+pg,'--entrypoint','/bin/bash','-e','KC_DB=postgres',
             '-e','KC_DB_URL=jdbc:postgresql://127.0.0.1:5432/keycloak','-e','KC_DB_USERNAME=keycloak','-e','KC_DB_PASSWORD=local-synthetic-only']
        initial=create('initial',KC,env,['-c','exec /opt/keycloak/bin/kc.sh start-dev --import-realm'])
        docker(['cp',str(imports),initial+':/opt/keycloak/data/import']);docker(['start',initial])
        for _ in range(120):
            ready=docker(['exec',pg,'psql','-XAtq','-U','keycloak','-d','keycloak','-c',"SELECT count(*) FROM realm WHERE name IN ('"+REALM+"','ido-store','ido-platform');"],check=False)
            if ready.returncode==0 and ready.stdout.strip()==b'3':break
            time.sleep(1)
        else:raise ValueError('REALMS_NOT_IMPORTED')
        docker(['stop','--time=30',initial])
        before=snapshot(pg)
        cipher=create('cipher',NODE,['--network','none'],['node','-e','setInterval(()=>{},1000)'])
        docker(['cp',str(ROOT/'ops/mobile-candidate/identity-backup-cipher.mjs'),cipher+':/cipher.mjs']);docker(['start',cipher])
        key=secrets.token_hex(32).encode()
        dump=docker(['exec',pg,'pg_dump','-U','keycloak','-Fc','keycloak']).stdout
        sealed=docker(['exec','-i',cipher,'node','/cipher.mjs','--encrypt'],raw=key+b'\n'+dump).stdout
        del dump
        restore=database('restore','none')
        plain=docker(['exec','-i',cipher,'node','/cipher.mjs','--decrypt'],raw=key+b'\n'+sealed).stdout
        docker(['exec','-i',restore,'pg_restore','--exit-on-error','--single-transaction','-U','keycloak','-d','keycloak'],raw=plain)
        del plain,key
        if snapshot(restore)!=before or snapshot(pg)!=before:raise ValueError('RESTORE_MISMATCH')
        print(json.dumps({'stage':'encrypted-backup-isolated-restore-matched','tables':len(before['tables'])}),flush=True)
        secret=secrets.token_hex(32);admin='alipay-recovery-'+run
        current=create('maintenance',KC,[*env,'-e','IDO_ADMIN='+admin,'-e','IDO_SECRET='+secret],
            ['-c','/opt/keycloak/bin/kc.sh bootstrap-admin service --client-id "$IDO_ADMIN" --client-secret:env=IDO_SECRET --no-prompt && exec /opt/keycloak/bin/kc.sh start-dev'])
        docker(['start',current])
        probe=create('probe',NODE,['--network','container:'+pg],['node','--input-type=module','-e',
            "const end=Date.now()+120000;while(true){try{if((await fetch('http://127.0.0.1:8080/realms/master/.well-known/openid-configuration')).status===200)break}catch{}if(Date.now()>end)process.exit(1);await new Promise(r=>setTimeout(r,500))}"])
        docker(['start','-a',probe],timeout=135)
        journal=docker(['volume','create','--label',LABEL+'='+run,'ido-password-'+run+'-journal']).stdout.decode().strip()
        manager_args=['--network','container:'+pg,'--user','0:0','--cap-drop=ALL',
            '--security-opt=no-new-privileges','-i','--mount','type=volume,source='+journal+',target=/account-maintenance']
        command='interrupt-fixture.mjs' if interrupted else 'password-account-command.mjs '+('--private-account-abort-before-create' if aborted else '--private-account-provision')
        manager=create('manager',NODE,manager_args,
            ['sh','-c','chmod 700 /account-maintenance && exec node /candidate/'+command])
        public=folder/'public';public.mkdir()
        for name in ('password-account-plan.mjs','private-password-accounts.mjs','password-account-io.mjs','password-account-command.mjs'):
            (public/name).write_bytes((ROOT/'ops/management'/name).read_bytes())
        if interrupted:
            # Real POST is committed; only its response is lost at the caller.
            # The production command contains no fault-injection switch.
            (public/'interrupt-fixture.mjs').write_text("""
import {readAccountFrame,privateAccountJournal,accountTransport} from './password-account-io.mjs';
import {provisionPrivateAccounts} from './private-password-accounts.mjs';
const frame=await readAccountFrame(process.stdin);
const journal=await privateAccountJournal('/account-maintenance',frame.input,frame.adminName);
const transport=accountTransport();let lost=false;
try {
 const result=await provisionPrivateAccounts({...frame,claim:journal.claim,request:async(...args)=>{
  const response=await transport(...args);
  if(args[1]==='POST' && args[0].endsWith('/users') && response.status===201 && !lost){lost=true;throw Error('SYNTHETIC_LOST_REPLY');}
  return response;
 }});
 await journal.receipt(result);
 if(!lost || result.failedStage!=='create-consumer' || !result.adminRevoked || result.accounts.length!==0)throw Error('FAULT_NOT_REACHED');
 process.stdout.write(JSON.stringify({status:'synthetic-consumer-reply-lost',adminRevoked:true})+'\\n');
}finally{await journal.close();}
""")
        docker(['cp',str(public),manager+':/candidate'])
        password='Aa1!'+secrets.token_hex(28)
        frame={'input':{'consumer':'13800000001','store':'13800000002','platform':'owner@example.test','platformDisplayName':'Owner'},
            'passwords':dict.fromkeys(('consumer','store','platform'),password),'adminName':admin,'secret':secret}
        if aborted: del frame['passwords']
        outcome=docker(['start','-a','-i',manager],raw=json.dumps(frame).encode(),timeout=180,check=False)
        if not outcome.stdout.strip():
            diagnostic=outcome.stderr.decode(errors='replace')
            for sensitive in (password,secret): diagnostic=diagnostic.replace(sensitive,'[redacted]')
            print(json.dumps({'stage':'private-command-no-report','diagnostic':diagnostic[:2000]}),flush=True)
            raise ValueError('PRIVATE_COMMAND_NO_REPORT')
        report=json.loads(outcome.stdout)
        docker(['cp',manager+':/account-maintenance',str(folder/'evidence')])
        expected_status='synthetic-consumer-reply-lost' if interrupted else 'private-accounts-observed-admin-revoked' if aborted else 'private-accounts-created-admin-revoked'
        if outcome.returncode or report['status']!=expected_status:
            receipt=folder/'evidence'/'receipt.json'
            detail=json.loads(receipt.read_text()) if receipt.exists() else {}
            print(json.dumps({'stage':'private-command-failed','status':report.get('status'),
                'failedStage':detail.get('failedStage'),'adminRevoked':detail.get('adminRevoked')}),flush=True)
            raise ValueError('PRIVATE_COMMAND_FAILED')
        docker(['stop','--time=30',current])
        if interrupted:
            docker(['start',current])  # Same offline admin bootstrap, no user writes.
            docker(['start','-a',probe],timeout=135)
            recovery=create('recovery',NODE,manager_args,['node','/candidate/password-account-command.mjs','--private-account-reconcile'])
            docker(['cp',str(public),recovery+':/candidate'])
            recover_frame={k:v for k,v in frame.items() if k!='passwords'}
            reconciled=json.loads(docker(['start','-a','-i',recovery],raw=json.dumps(recover_frame).encode(),timeout=180).stdout)
            if reconciled['status']!='private-accounts-observed-admin-revoked' or reconciled['accountsCreated']!=0:
                raise ValueError('RECONCILIATION_FAILED')
            docker(['cp',recovery+':/account-maintenance',str(folder/'recovery-evidence')])
            docker(['stop','--time=30',current])
        after=snapshot(pg)
        profile=json.loads(query(pg,"SELECT coalesce(json_agg(json_build_object('name',c.name,'provider',c.provider_id,'type',c.provider_type,'parent',c.parent_id,'realm',c.realm_id,'key',v.name,'value',v.value)),'[]') FROM component c JOIN component_config v ON v.component_id=c.id WHERE c.provider_type LIKE '%UserProfile%';"))
        (folder/'profile-storage.json').write_text(json.dumps(profile))
        import collections
        changes={}
        for table, rows in before['tables'].items():
            if table not in audit.VOLATILE and rows!=after['tables'][table]:
                changes[table]={'removed':sum((collections.Counter(rows)-collections.Counter(after['tables'][table])).values()),
                    'added':sum((collections.Counter(after['tables'][table])-collections.Counter(rows)).values())}
        print(json.dumps({'stage':'account-change-observed','metadataUnchanged':before['metadata']==after['metadata'],'changes':changes}),flush=True)
        (folder/'before.json').write_text(json.dumps(before));(folder/'after.json').write_text(json.dumps(after))
        spec=importlib.util.spec_from_file_location('account_audit',ROOT/'ops/management/password-account-database-audit.py')
        account_audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(account_audit)
        evidence=folder/'evidence'
        targets=json.loads((evidence/'run.json').read_text())['targets']
        receipt=json.loads((evidence/'receipt.json').read_text())
        claims=None
        if interrupted:
            evidence=folder/'recovery-evidence'
            receipts=list(evidence.glob('recovery-*-receipt.json'))
            if len(receipts)!=1:raise ValueError('RECOVERY_RECEIPT_AMBIGUOUS')
            receipt=json.loads(receipts[0].read_text())
            claims={t['domain']:json.loads((evidence/(t['domain']+'-create-intent.json')).read_text())
                if (evidence/(t['domain']+'-create-intent.json')).exists() else None for t in targets}
        if aborted: claims=dict.fromkeys(('consumer','store','platform'))
        intent=json.loads((evidence/'consumer-profile-intent.json').read_text()) if (evidence/'consumer-profile-intent.json').exists() else None
        result=account_audit.verify(lambda sql:query(pg,sql),before,after,targets,receipt,intent,audit.VOLATILE,claims=claims)
        if result['accounts']!=(1 if interrupted else 0 if aborted else 3):raise ValueError('WRONG_ACCOUNT_COUNT')
        print(json.dumps(result),flush=True)
        def mutate(sql):
            docker(['exec','-i',pg,'psql','-XAtq','-U','keycloak','-d','keycloak','-v','ON_ERROR_STOP=1'],raw=sql.encode())
        faults=[
            ('historical-password-change',
             "UPDATE credential SET priority=priority+1 WHERE user_id IN (SELECT id FROM user_entity WHERE username='historical-synthetic');",
             "UPDATE credential SET priority=priority-1 WHERE user_id IN (SELECT id FROM user_entity WHERE username='historical-synthetic');"),
            ('unapproved-extra-account',
             "INSERT INTO user_entity(id,realm_id,username,email_constraint,enabled,email_verified,not_before) SELECT 'unapproved-synthetic-id',id,'unapproved-synthetic','unapproved-synthetic',true,false,0 FROM realm WHERE name='"+REALM+"';",
             "DELETE FROM user_entity WHERE id='unapproved-synthetic-id';"),
            ('unapproved-profile-setting',
             "UPDATE component_config SET name='unexpected-profile-setting' WHERE component_id IN (SELECT c.id FROM component c JOIN realm r ON c.realm_id=r.id WHERE r.name='"+REALM+"' AND c.provider_type='org.keycloak.userprofile.UserProfileProvider');",
             "UPDATE component_config SET name='kc.user.profile.config' WHERE component_id IN (SELECT c.id FROM component c JOIN realm r ON c.realm_id=r.id WHERE r.name='"+REALM+"' AND c.provider_type='org.keycloak.userprofile.UserProfileProvider');")]
        for label,change,undo in (faults[:2] if aborted else faults):
            mutate(change)
            try:
                account_audit.verify(lambda sql:query(pg,sql),before,snapshot(pg),targets,receipt,intent,audit.VOLATILE,claims=claims)
            except ValueError as error:
                if str(error)!='ACCOUNT_DATABASE_AUDIT_REFUSED':raise
            else:raise ValueError('UNAPPROVED_DATABASE_CHANGE_ACCEPTED')
            finally:mutate(undo)
            if snapshot(pg)!=after:raise ValueError('LOCAL_FAULT_CLEANUP_MISMATCH')
            print(json.dumps({'stage':'unapproved-change-rejected','case':label}),flush=True)
    finally:
        for cid in reversed(owned):
            item=json.loads(docker(['inspect',cid]).stdout)[0]
            if item['Id']!=cid or item['Config']['Labels'].get(LABEL)!=run:raise ValueError('CONTAINER_OWNERSHIP_CHANGED')
            docker(['rm','--force',cid])
        if network:
            item=json.loads(docker(['network','inspect',network]).stdout)[0]
            if item['Id']!=network or item['Labels'].get(LABEL)!=run:raise ValueError('NETWORK_OWNERSHIP_CHANGED')
            docker(['network','rm',network])
        if journal:
            item=json.loads(docker(['volume','inspect',journal]).stdout)[0]
            if item['Name']!=journal or item['Labels'].get(LABEL)!=run:raise ValueError('JOURNAL_OWNERSHIP_CHANGED')
            docker(['volume','rm',journal])


if __name__=='__main__':
    main()
