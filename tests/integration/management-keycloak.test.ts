// @vitest-environment node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CANDIDATE_IMAGES, createMobileCandidatePackage } from '../../scripts/mobile-candidate-package.ts';
import { candidateOidcClient } from '../../scripts/mobile-candidate-oidc.ts';
import { createManagementIdentityProvider } from '../../server/engines/management-identity.ts';
import { createJwtIdentityProvider } from '../../server/engines/identity-provider.ts';
import { managementKeycloakLogin } from '../fixtures/management-keycloak-login.ts';


const enabled = process.env.MANAGEMENT_KEYCLOAK_TEST === 'local-disposable-only';
const execute = promisify(execFile);
describe.skipIf(!enabled).sequential('independent management realms with real Keycloak', () => {
  const owner = randomUUID(), name = `ido-management-identity-${owner}`;
  // Fixed realm name matches the account plan; container/data remain disposable and uniquely owned.
  const executionId = '34bcd68236c945dcaa6c181b1d505867';
  const consumerRealm = `ido-candidate-${executionId}`;
  const adminName = `alipay-recovery-${randomBytes(12).toString('hex')}`, adminSecret = randomBytes(32).toString('hex');
  const password = `Aa1!${randomBytes(28).toString('hex')}`;
  let directory: string, container: string|undefined, manager: string|undefined, volume: string|undefined, origin: string;
  const sessions: Record<string, { secret:string; token:string; refresh:string }> = {};
  const environment: NodeJS.ProcessEnv = {};
  const docker = async (args:string[]) => (await execute('docker',args,{timeout:30000,maxBuffer:1048576})).stdout.trim();
  // Real Keycloak rejects a previously consumed TOTP. Wait for a fresh interval instead of relaxing replay protection.
  const nextOtp = () => new Promise(resolve=>setTimeout(resolve,30000-Date.now()%30000+1200));
  const providers = () => ({ consumer:createJwtIdentityProvider({issuer:`${origin}/realms/${consumerRealm}`,audience:'ido-app-api',
    jwksUrl:`${origin}/realms/${consumerRealm}/protocol/openid-connect/certs`}),
    store:createManagementIdentityProvider(environment,'store')!, platform:createManagementIdentityProvider(environment,'platform')! });
  beforeAll(async () => {
    if(process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT)throw Error('LOCAL_DOCKER_CONTEXT_REQUIRED');
    const [context]=JSON.parse(await docker(['context','inspect']));
    if(!/^(?:npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/u.test(context.Endpoints?.docker?.Host ?? ''))throw Error('LOCAL_DOCKER_CONTEXT_REQUIRED');
    await mkdir(resolve('.tmp/management-check'),{recursive:true});
    directory = await mkdtemp(join(resolve('.tmp/management-check'),'identity-'));
    const user = () => {
      const salt = randomBytes(16);
      return { id: randomUUID(), username:'management-verifier', enabled:true, emailVerified:true, email:'verifier@staging.invalid', firstName:'Synthetic', lastName:'Verifier',
        credentials:[{ type:'password', credentialData:JSON.stringify({algorithm:'pbkdf2-sha256',hashIterations:27500}),
          secretData:JSON.stringify({salt:salt.toString('base64'),value:pbkdf2Sync(password,salt,27500,32,'sha256').toString('base64')}) }] };
    };
    for (const domain of ['store','platform']) {
      const realm=JSON.parse(await readFile(new URL(`../../ops/local/keycloak/ido-${domain}-realm.json`,import.meta.url),'utf8'));
      // Test-only transport override; original production/local policy and all login flows remain intact.
      realm.sslRequired='none'; realm.users=[user()]; delete realm.smtpServer;
      await writeFile(join(directory,`${realm.realm}-realm.json`),JSON.stringify(realm),{flag:'wx'});
    }
    const consumer={...createMobileCandidatePackage(executionId).realm,users:[{...user(),requiredActions:[]}]};
    await writeFile(join(directory,`${consumer.realm}-realm.json`),JSON.stringify(consumer),{flag:'wx'});
    container=await docker(['run','--detach','--pull=never','--name',name,'--label',`io.ido.management-identity-test=${owner}`,
      '--memory','1g','--publish','127.0.0.1::8080','--mount',`type=bind,source=${directory},target=/opt/keycloak/data/import,readonly`,
      '--env',`IDO_FIXTURE_ADMIN=${adminName}`,'--env',`IDO_FIXTURE_SECRET=${adminSecret}`,'--entrypoint','/bin/bash',
      CANDIDATE_IMAGES.keycloak,'-c', 'export IDO_TEMP_ADMIN_SECRET="$IDO_FIXTURE_SECRET"; /opt/keycloak/bin/kc.sh bootstrap-admin service --client-id "$IDO_FIXTURE_ADMIN" --client-secret:env=IDO_TEMP_ADMIN_SECRET --no-prompt && exec /opt/keycloak/bin/kc.sh start-dev --import-realm --hostname-strict=false']);
    const port=await docker(['port',container,'8080/tcp']);
    if(!/^127\.0\.0\.1:[0-9]+$/u.test(port))throw Error('LOOPBACK_REQUIRED');
    origin=`http://${port}`;
    const until=Date.now()+90000;
    while(true){
      const [state]=JSON.parse(await docker(['inspect','--format','{{json .State}}',container]).then(value=>`[${value}]`));
      if(!state.Running){
        await writeFile(resolve('.tmp/management-check/identity-startup.log'),await docker(['logs','--tail','100',container]));
        throw Error('KEYCLOAK_EXITED_DURING_STARTUP');
      }
      try{const r=await fetch(`${origin}/realms/ido-platform/.well-known/openid-configuration`,{signal:AbortSignal.timeout(3000)});await r.body?.cancel();if(r.status===200)break;}catch{/* owned service starting */}
      if(Date.now()>until){
        await writeFile(resolve('.tmp/management-check/identity-startup.log'),await docker(['logs','--tail','100',container]));
        throw Error('KEYCLOAK_START_TIMEOUT');
      }
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    const publicCode = join(directory, 'account-code');
    await mkdir(publicCode);
    for (const file of ['password-account-plan.mjs','private-password-accounts.mjs','password-account-io.mjs','password-account-command.mjs']) {
      await writeFile(join(publicCode,file),await readFile(new URL(`../../ops/management/${file}`,import.meta.url)),{flag:'wx'});
    }
    volume=await docker(['volume','create','--label',`io.ido.management-identity-test=${owner}`,`${name}-journal`]);
    manager=await docker(['create','--pull=never','--name',`${name}-manager`,'--label',`io.ido.management-identity-test=${owner}`,
      '--network',`container:${container}`,'--user','0:0','--cap-drop=ALL','--security-opt=no-new-privileges','--read-only','--log-driver=none',
      '--memory=256m','--pids-limit=128','-i','--mount',`type=bind,source=${publicCode},target=/candidate,readonly`,
      '--mount',`type=volume,source=${volume},target=/account-maintenance`,
      'sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97',
      'sh','-c','chmod 700 /account-maintenance && exec node /candidate/password-account-command.mjs --private-account-provision']);
    const raw = await new Promise<string>((done,failed)=>{
      const child=execFile('docker',['start','-a','-i',manager!],{timeout:180000,maxBuffer:16384},(error,stdout)=>{
        if(error)failed(Error('LOCAL_PRIVATE_ACCOUNT_COMMAND_FAILED')); else done(stdout);
      });
      child.stdin!.end(JSON.stringify({ input:{consumer:'13800000001',store:'13800000002',platform:'owner@example.test',platformDisplayName:'Owner'},
        passwords:{consumer:password,store:password,platform:password},adminName,secret:adminSecret}));
    });
    const report=JSON.parse(raw);
    expect(report.status).toBe('private-accounts-created-admin-revoked');
    expect(report.accountsCreated).toBe(3); expect(report.adminRevoked).toBe(true);
    expect(report.businessRolesGranted).toBe(false);
    for (const sensitive of [password,adminSecret,'owner@example.test']) expect(raw).not.toContain(sensitive);
    const evidence=join(directory,'account-evidence');
    await mkdir(evidence);
    await docker(['cp',`${manager}:/account-maintenance/receipt.json`,join(evidence,'receipt.json')]);
    const receipt=JSON.parse(await readFile(join(evidence,'receipt.json'),'utf8'));
    expect(receipt.accounts).toHaveLength(3); expect(receipt.consumerEmailOptional).toBe(true);
    // Exercise the actual recovery CLI after a fresh temporary-admin bootstrap.
    // The owned Keycloak process is stopped before its offline bootstrap command.
    const [finishedManager]=JSON.parse(await docker(['inspect',manager]));
    if(finishedManager.Id!==manager || finishedManager.Config.Labels['io.ido.management-identity-test']!==owner
      || finishedManager.State.Running)throw Error('MANAGER_NOT_OWNED_AND_STOPPED');
    await docker(['rm',manager]);manager=undefined;
    await docker(['stop','--time=20',container]);
    await docker(['start',container]);
    // Docker can allocate a different host port when a :0 binding restarts.
    const restartedPort=await docker(['port',container,'8080/tcp']);
    if(!/^127\.0\.0\.1:[0-9]+$/u.test(restartedPort))throw Error('RECOVERY_LOOPBACK_REQUIRED');
    origin=`http://${restartedPort}`;
    const restartEnd=Date.now()+90000;
    while(true){
      const [state]=JSON.parse(await docker(['inspect','--format','{{json .State}}',container]).then(value=>`[${value}]`));
      if(!state.Running){
        await writeFile(resolve('.tmp/management-check/recovery-bootstrap.log'),await docker(['logs','--tail','60',container]));
        throw Error('LOCAL_RECOVERY_BOOTSTRAP_FAILED');
      }
      try{const r=await fetch(`${origin}/realms/master/.well-known/openid-configuration`,{signal:AbortSignal.timeout(2000)});
        await r.body?.cancel();if(r.status===200)break;}catch{/* owned local restart */}
      if(Date.now()>restartEnd)throw Error('LOCAL_RECOVERY_BOOTSTRAP_TIMEOUT');
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    manager=await docker(['create','--pull=never','--name',`${name}-recovery`,'--label',`io.ido.management-identity-test=${owner}`,
      '--network',`container:${container}`,'--user','0:0','--cap-drop=ALL','--security-opt=no-new-privileges','--read-only','--log-driver=none',
      '--memory=256m','--pids-limit=128','-i','--mount',`type=bind,source=${publicCode},target=/candidate,readonly`,
      '--mount',`type=volume,source=${volume},target=/account-maintenance`,
      'sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97',
      'node','/candidate/password-account-command.mjs','--private-account-reconcile']);
    const recoveryRaw=await new Promise<string>((done,failed)=>{
      const child=execFile('docker',['start','-a','-i',manager!],{timeout:180000,maxBuffer:16384},(error,stdout)=>{
        if(error)failed(Error('LOCAL_ACCOUNT_RECONCILIATION_FAILED'));else done(stdout);
      });
      child.stdin!.end(JSON.stringify({input:{consumer:'13800000001',store:'13800000002',platform:'owner@example.test',platformDisplayName:'Owner'},adminName,secret:adminSecret}));
    });
    const recovered=JSON.parse(recoveryRaw);
    expect(recovered.status).toBe('private-accounts-observed-admin-revoked');
    expect(recovered.accountsCreated).toBe(0);expect(recovered.adminRevoked).toBe(true);
    expect(recovered.reconciliationComplete).toBe(true);expect(recovered.hostAuditRequired).toBe(true);
    Object.assign(environment,{OIDC_ISSUER_URL:`${origin}/realms/${consumer.realm}`,OIDC_AUDIENCE:'ido-app-api',OIDC_CLIENT_ID:'ido-mobile'});
    for(const domain of ['store','platform']) Object.assign(environment,{[`${domain.toUpperCase()}_OIDC_ISSUER_URL`]:`${origin}/realms/ido-${domain}`,
      [`${domain.toUpperCase()}_OIDC_AUDIENCE`]:`ido-${domain}-api`,[`${domain.toUpperCase()}_OIDC_CLIENT_ID`]:`ido-${domain}`,
      [`${domain.toUpperCase()}_OIDC_JWKS_URL`]:`${origin}/realms/ido-${domain}/protocol/openid-connect/certs`});
  },240000);
  afterAll(async()=>{
    if(manager){
      const [item]=JSON.parse(await docker(['inspect',manager]));
      if(item.Id!==manager || item.Config.Labels['io.ido.management-identity-test']!==owner)throw Error('MANAGER_OWNERSHIP_UNVERIFIED');
      await docker(['rm','--force',manager]);
    }
    if(volume){
      const [item]=JSON.parse(await docker(['volume','inspect',volume]));
      if(item.Name!==volume || item.Labels['io.ido.management-identity-test']!==owner)throw Error('VOLUME_OWNERSHIP_UNVERIFIED');
      await docker(['volume','rm',volume]);
    }
    if(container){
      const [item]=JSON.parse(await docker(['inspect',container]));
      if(item.Id!==container || item.Config.Labels['io.ido.management-identity-test']!==owner)throw Error('CONTAINER_OWNERSHIP_UNVERIFIED');
      await docker(['rm','--force',container]);
    }
    if(directory && directory.startsWith(resolve('.tmp/management-check')+sep))await rm(directory,{recursive:true});
  },30000);
  for(const domain of ['store','platform'] as const){
    it(`${domain}: enroll OTP, issue a signed independent token, reject password-only and incorrect OTP`,async()=>{
      const login=managementKeycloakLogin(`${origin}/realms/ido-${domain}`,domain,password);
      const enrolled=await login();
      expect(enrolled.authorized).toBe(true);
      expect(enrolled.tokens).toBeDefined();
      const principal=await providers()[domain].authenticate(`Bearer ${enrolled.tokens!.access_token}`);
      expect(principal.assuranceLevel).toBe('aal2');
      sessions[domain]={secret:enrolled.secret!,token:enrolled.tokens!.access_token,refresh:enrolled.tokens!.refresh_token};
      expect((await login(enrolled.secret,'missing')).authorized).toBe(false);
      expect((await login(enrolled.secret,'incorrect')).authorized).toBe(false);
      await nextOtp();
      const result=await login(enrolled.secret);
      expect(result.authorized).toBe(true);
      expect((await providers()[domain].authenticate(`Bearer ${result.tokens!.access_token}`)).assuranceLevel).toBe('aal2');
      await nextOtp();
      expect((await login(enrolled.secret,'valid',true)).authorized).toBe(false);
    },90000);
  }
  for (const domain of ['store', 'platform'] as const) it(`${domain}: username/password login and mandatory first password change without email service`, async () => {
    const login = managementKeycloakLogin(`${origin}/realms/ido-${domain}`, domain, password,
      domain === 'platform' ? 'owner@example.test' : '+8613800000002', `Bb2!${randomBytes(28).toString('hex')}`);
    const result = await login();
    expect(result.authorized).toBe(true);
    const principal = await providers()[domain].authenticate(`Bearer ${result.tokens!.access_token}`);
    expect(principal.assuranceLevel).toBe('aal2');
    expect(principal.email).toBeNull();
  },30000);
  it('new consumer phone account changes temporary password before signed login', async()=>{
    const client=candidateOidcClient(`${origin}/realms/${consumerRealm}`);
    const changed=`Cc3!${randomBytes(28).toString('hex')}`;
    const result=await client.login('+8613800000001',password,changed);
    expect((await providers().consumer.authenticate(`Bearer ${result.access_token}`)).accountId).toBeTruthy();
    await expect(client.login('+8613800000001',password)).rejects.toThrow('CANDIDATE_LOGIN_NOT_COMPLETED');
    expect((await client.login('+8613800000001',changed)).access_token).toBeTruthy();
  },30000);
  it('rejects real tokens in every other verifier and cross-client refresh',async()=>{
    const all=providers();
    const consumer=await candidateOidcClient(`${origin}/realms/${consumerRealm}`).login('management-verifier',password);
    sessions.consumer={secret:'',token:consumer.access_token,refresh:consumer.refresh_token};
    const ids=new Set<string>();
    for(const domain of ['consumer','store','platform'] as const){
      ids.add((await all[domain].authenticate(`Bearer ${sessions[domain].token}`)).accountId);
      for(const other of ['consumer','store','platform'] as const)if(domain!==other)
        await expect(all[other].authenticate(`Bearer ${sessions[domain].token}`)).rejects.toMatchObject({statusCode:401});
      if(domain==='consumer')continue;
      const response=await fetch(`${origin}/realms/ido-${domain}/protocol/openid-connect/token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({grant_type:'refresh_token',client_id:`ido-${domain==='store'?'platform':'store'}`,refresh_token:sessions[domain].refresh})});
      expect([400,401]).toContain(response.status);await response.body?.cancel();
    }
    expect(ids.size).toBe(3);
  });
  it('rejects direct password grant and callbacks into APP or the other management system',async()=>{
    for(const domain of ['store','platform']){
      const endpoint=`${origin}/realms/ido-${domain}/protocol/openid-connect`;
      const direct=await fetch(`${endpoint}/token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({grant_type:'password',client_id:`ido-${domain}`,username:'management-verifier',password})});
      expect(direct.status).toBe(400);await direct.body?.cancel();
      for(const path of ['/','/manage',`/manage/${domain==='store'?'platform':'store'}`]){
        const response=await fetch(`${endpoint}/auth?${new URLSearchParams({client_id:`ido-${domain}`,redirect_uri:`http://127.0.0.1:5186${path}`,response_type:'code',scope:'openid',code_challenge_method:'S256',code_challenge:'a'.repeat(43)})}`,{redirect:'manual'});
        expect(response.status).toBe(400);await response.body?.cancel();
      }
    }
  });
});
