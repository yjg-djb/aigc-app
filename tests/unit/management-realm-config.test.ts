import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
it("management imports use separate user directories without APP account mapping or password grants",()=>{
 const realms=["ido","ido-store","ido-platform"].map(name=>JSON.parse(readFileSync(`ops/local/keycloak/${name}-realm.json`,"utf8")));
 expect(new Set(realms.map(r=>r.realm)).size).toBe(3);
 for(const [index,domain] of ["store","platform"].entries()){
  const realm=realms[index+1],client=realm.clients[0];
  expect(realm.registrationAllowed).toBe(false);expect(realm.users).toBeUndefined();expect(realm.identityProviders).toBeUndefined();expect(realm.userFederationProviders).toBeUndefined();expect(realm.clients).toHaveLength(1);
  expect(client).toMatchObject({clientId:`ido-${domain}`,publicClient:true,directAccessGrantsEnabled:false,serviceAccountsEnabled:false,implicitFlowEnabled:false});expect(client.attributes["pkce.code.challenge.method"]).toBe("S256");
  expect(client.redirectUris.every((url:string)=>new URL(url).pathname===`/manage/${domain}`||new URL(url).pathname===`/manage/${domain}/*`)).toBe(true);
  expect(client.protocolMappers.some((m:{name:string})=>m.name==="legacy account id")).toBe(false);
  expect(client.protocolMappers.find((m:{protocolMapper:string})=>m.protocolMapper==="oidc-audience-mapper").config["included.custom.audience"]).toBe(`ido-${domain}-api`);
  expect(client.attributes).toMatchObject({"minimum.acr.value":"2","default.acr.values":"2","acr.loa.map":"{\"1\":1,\"2\":2}"});
  expect(realm.requiredActions.find((a:{alias:string})=>a.alias==="CONFIGURE_TOTP")).toMatchObject({enabled:true,defaultAction:true});
 }
});
