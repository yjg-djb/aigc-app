// @vitest-environment node
import { expect, it } from 'vitest';
import { createManagementIdentityPackage, probeManagementIdentityPackage } from '../../scripts/management-identity-package.mjs';

const options={identityBaseUrl:'https://identity.example.test/auth',managementOrigin:'https://manage.example.test',consumerIssuer:'https://identity.example.test/auth/realms/consumer'};
it('produces two isolated HTTPS realms and matching API/browser bindings without users or activation',async()=>{
  const pack=await createManagementIdentityPackage(options);
  expect(pack.deploymentReady).toBe(false);
  expect(pack.apiEnvironment).not.toHaveProperty('OIDC_ISSUER_URL');
  expect(pack.apiEnvironment).not.toHaveProperty('MANAGEMENT_ACCOUNTS_ENABLED');
  for(const domain of ['store','platform']){
    const realm=pack.realms.find((item:{realm:string})=>item.realm===`ido-${domain}`)!;
    expect(realm.users).toBeUndefined();expect(realm.smtpServer).toBeUndefined();
    expect(realm.sslRequired).toBe('all');expect(realm.registrationAllowed).toBe(false);
    expect(realm.clients[0].directAccessGrantsEnabled).toBe(false);
    expect(realm.clients[0].attributes['minimum.acr.value']).toBe('2');
    expect(realm.clients[0].redirectUris).toEqual([`${options.managementOrigin}/manage/${domain}`,`${options.managementOrigin}/manage/${domain}/*`]);
    const audienceMapper=realm.clients[0].protocolMappers.find(m=>m.protocolMapper==='oidc-audience-mapper');
    if(!audienceMapper)throw Error('Expected management audience mapper');
    expect(audienceMapper.config['included.custom.audience']).toBe(`ido-${domain}-api`);
    expect(pack.apiEnvironment[`${domain.toUpperCase()}_OIDC_ISSUER_URL`]).toBe(`${options.identityBaseUrl}/realms/ido-${domain}`);
  }
});
it('rejects insecure or ambiguous origins and shared consumer directories',async()=>{
  for(const managementOrigin of ['http://manage.example.test','https://manage.example.test/','https://user:secret@manage.example.test','https://manage.example.test/path','https://manage.example.test?x=1'])
    await expect(createManagementIdentityPackage({...options,managementOrigin})).rejects.toThrow();
  await expect(createManagementIdentityPackage({...options,consumerIssuer:`${options.identityBaseUrl}/realms/ido-store`})).rejects.toThrow('SEPARATE');
});
it('does not mistake missing, redirected or cross-origin discovery for login readiness',async()=>{
  const pack=await createManagementIdentityPackage(options);
  const absent=await probeManagementIdentityPackage(pack,async()=>new Response('private error',{status:404}));
  expect(absent.ready).toBe(false);expect(JSON.stringify(absent)).not.toContain('private error');
  const mismatch=await probeManagementIdentityPackage(pack,async()=>Response.json({issuer:'https://foreign.test'}));
  expect(mismatch.ready).toBe(false);
  const valid=await probeManagementIdentityPackage(pack,async(url:string,init:RequestInit)=>{
    expect(init.redirect).toBe('error');expect(init.method).toBeUndefined();
    const issuer=url.replace('/.well-known/openid-configuration','');
    return Response.json({issuer,code_challenge_methods_supported:['S256'],authorization_endpoint:`${issuer}/protocol/openid-connect/auth`,
      token_endpoint:`${issuer}/protocol/openid-connect/token`,jwks_uri:`${issuer}/protocol/openid-connect/certs`,end_session_endpoint:`${issuer}/protocol/openid-connect/logout`});
  });
  expect(valid.ready).toBe(true);expect(valid.authenticatedAcceptance).toBe(false);
});
