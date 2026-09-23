"""Real pinned local Keycloak test for the live operator; synthetic accounts only."""
import importlib.util
import json
from pathlib import Path
import secrets
import subprocess


def run(c):
    root=Path(__file__).resolve().parents[1]
    docker,create,kc,pg=c['docker'],c['create'],c['kc'],c['pg']
    docker(['stop','--time=30',kc]);before,restore=c['backup_database']()
    docker(['start',kc]);c['login_probe']('live-command-login-before',kc)
    public=c['folder']/'live-command-public';(public/'ops/mobile-candidate').mkdir(parents=True)
    for name in ['consumer-session-live-command.mjs','consumer-session-admin.mjs','consumer-session-transport.mjs',
        'consumer-session-policy-client.mjs','consumer-session-policy-guard.mjs','consumer-session-baseline.mjs','consumer-session-policy-20260919.json']:
        (public/'ops/mobile-candidate'/name).write_bytes((root/'ops/mobile-candidate'/name).read_bytes())
    node=create('live-command',c['node_image'],['-i','--user','0:0','--network','container:'+kc,'--tmpfs','/session-policy:rw,size=16m,mode=0700'],
        ['node','/candidate/ops/mobile-candidate/consumer-session-live-command.mjs'])
    docker(['cp',str(public),node+':/candidate'])
    payload=dict(mode='apply',runId=c['run'],secret=c['secret'],key=secrets.token_hex(32),
        deadline=__import__('time').time()*1000+240000,
        binding=dict(runtimeSha256='b'*64,manifestSha256='c'*64,identityVolume='fixture-'+c['run']))
    process=subprocess.Popen(['docker','start','-ai',node],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    def query(cid,sql):
        return docker(['exec','-i',cid,'psql','-XAtq','--no-password','-U','keycloak','-d','keycloak','-v','ON_ERROR_STOP=1'],
            raw=sql.encode()).stdout.decode().strip()
    report=None
    try:
        process.stdin.write((json.dumps(payload)+'\n').encode());process.stdin.flush()
        for line in process.stdout:
            message=json.loads(line)
            if message.get('method')=='adminAbsent':
                if message['name']!='session-maintenance-'+c['run']:raise ValueError('FIXTURE_ADMIN_NAME')
                absent=query(pg,"SELECT count(*) FROM client WHERE client_id='"+message['name']+"';")=='0'
                process.stdin.write((json.dumps(dict(absent=absent))+'\n').encode());process.stdin.flush()
            elif message.get('method')=='complete':report=message['report']
            else:raise ValueError('FIXTURE_REPLY')
        code=process.wait(timeout=10)
        print(json.dumps(dict(stage='live-command-result',exitCode=code,report=report)),flush=True)
        if code!=0 or report!=dict(policyState='applied',adminRevoked=True,handoffRequired=False):
            raise ValueError('FIXTURE_LIVE_COMMAND_FAILED')
    finally:
        if process.poll() is None:process.kill();process.wait(timeout=10)
        process.stdin.close();process.stdout.close()
    docker(['stop','--time=30',kc])
    spec=importlib.util.spec_from_file_location('live_audit',root/'ops/mobile-candidate/consumer-session-live-audit.py')
    audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit)
    normalized_before=audit.snapshot(c['audit'],lambda sql:query(restore,sql))
    normalized_after=audit.snapshot(c['audit'],lambda sql:query(pg,sql))
    if audit.verify(c['audit'],normalized_before,normalized_after,lambda sql:query(pg,sql))!='applied':raise ValueError('FIXTURE_LIVE_AUDIT_FAILED')
    runtime=create('live-policy-runtime',c['kc_image'],['--network',c['prefix'],'-e','KC_DB=postgres',
        '-e','KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak','-e','KC_DB_USERNAME=keycloak','-e','KC_DB_PASSWORD=local-synthetic-only'],
        ['start-dev','--http-host=127.0.0.1'])
    docker(['start',runtime])
    if c['login_probe']('live-policy-runtime-login',runtime)!=c['original_login']:raise ValueError('FIXTURE_LOGIN_IDENTITY_CHANGED')
    print(json.dumps(dict(status='real-live-session-command-passed',policy=report,allDurableIdentityRowsPreserved=True,
        isolatedEncryptedRestoreVerified=True,realmsLoginVerified=3)),flush=True)
