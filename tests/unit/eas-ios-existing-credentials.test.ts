// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const guard = path.join(repository, "scripts/eas-ios-existing-credentials.cjs");
const temporaryRoot = path.join(repository, ".tmp/eas-ios-credential-fixtures");
const directories: string[] = [];
function run(mode: string) {
  mkdirSync(temporaryRoot, { recursive: true });
  const directory = mkdtempSync(path.join(temporaryRoot, "case-")); directories.push(directory);
  const env = Object.fromEntries(["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR"].flatMap(key =>
    process.env[key] === undefined ? [] : [[key, process.env[key]!]]));
  const result = spawnSync(process.execPath, ["-e", harness, mode, guard], { cwd: directory,
    env: { ...env, HOME: directory, USERPROFILE: directory, TEMP: directory, TMP: directory },
    encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024, windowsHide: true });
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stdout + result.stderr).not.toContain("synthetic-private-canary");
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const report = JSON.parse(result.stdout.trim().split("\n").at(-1)!);
  expect(report.networkCalls).toBe(0); expect(report.processCalls).toBe(0); expect(report.mutations).toBe(0);
  return report;
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    if (path.dirname(path.resolve(directory)) !== temporaryRoot || !path.basename(directory).startsWith("case-")) throw new Error("Unowned cleanup");
    rmSync(directory, { recursive: true, force: true });
  }
});

// The actual pinned CLI setup, query parser, non-interactive branch and private
// return-frame assembly execute. Only GraphQL responses and cryptographic profile
// validation are synthetic: these tests do not claim real Apple signing acceptance.
const harness = String.raw`
const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const mode=process.argv[1],guard=process.argv[2],pins=JSON.parse(fs.readFileSync(guard.replace('.cjs','.pins.json'))), e=pins.expected,root=fs.realpathSync(pins.cliRoot);
let networkCalls=0,processCalls=0,mutations=0,queries=0,validationCalls=0,checks=0;
const denyNetwork=()=>{networkCalls++;throw new Error('NETWORK_TEST_TRIPWIRE');};
for(const name of ['node:http','node:https'])for(const key of ['request','get'])require(name)[key]=denyNetwork;
require('node:net').Socket.prototype.connect=denyNetwork;require('node:tls').connect=denyNetwork;globalThis.fetch=denyNetwork;
for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])require('node:child_process')[key]=()=>{processCalls++;throw new Error('PROCESS_TEST_TRIPWIRE');};
const prefix='build/credentials/ios/',originalLoad=Module._load;
Module._load=function(request,parent,main){const file=Module._resolveFilename(request,parent,main), value=originalLoad.apply(this,arguments);
  if(file===path.join(root,prefix+'validators/validateProvisioningProfile.js')) value.validateProvisioningProfileAsync=async()=>{validationCalls++;return mode!=='invalid-profile';};
  return value;
};
const api=require(guard);api.installExistingIosCredentialsGuard();
const team={id:e.appleTeamId,appleTeamIdentifier:e.appleTeamIdentifier};
const certificate={id:e.certificateId,serialNumber:e.certificateSerial,developerPortalIdentifier:e.certificatePortalId,appleTeam:team,
  validityNotBefore:'2026-08-18T03:18:11Z',validityNotAfter:'2027-08-18T03:18:10Z',certificateP12:'synthetic-private-canary-p12',certificatePassword:'synthetic-private-canary-password'};
// EAS stored metadata uses lowercase "active"; Apple portal enums are a separate contract.
const profile={id:e.profileId,developerPortalIdentifier:e.profilePortalId,status:'active',expiration:'2027-08-18T03:18:10Z',appleTeam:team,
  appleDevices:[{id:'synthetic-device',identifier:'synthetic-private-canary-udid',name:'synthetic-private-canary-device'}],provisioningProfile:'synthetic-private-canary-profile'};
const build={id:e.buildCredentialId,iosDistributionType:'AD_HOC',distributionCertificate:certificate,provisioningProfile:profile};
const appIdentifier={id:e.appIdentifierId,bundleIdentifier:e.bundleIdentifier};
const appCredential={id:e.appCredentialId,app:{id:e.projectId},appleTeam:team,appleAppIdentifier:appIdentifier,iosAppBuildCredentialsList:[build]};
const client={query(document,variables){queries++;const op=document.definitions.find(d=>d.kind==='OperationDefinition');assert.equal(op.operation,'query');
  return {toPromise:async()=>{
    if(mode==='query-error')throw new Error('synthetic-private-canary-query');
    if(op.name.value==='AppleAppIdentifierByBundleIdQuery')return{data:{account:{byName:{id:'synthetic-account',appleAppIdentifiers:mode==='identifier-disappears'&&queries>2?[]:[appIdentifier]}}}};
    assert.ok(['IosAppCredentialsWithBuildCredentialsByAppIdentifierIdQuery','AppleDistributionCertificateByAppQuery'].includes(op.name.value));
    assert.equal(variables.projectFullName,e.projectFullName);assert.equal(variables.appleAppIdentifierId,e.appIdentifierId);
    if(mode==='certificate-read-metadata'&&op.name.value==='AppleDistributionCertificateByAppQuery')certificate.serialNumber='other';
    return{data:{app:{byFullName:{id:e.projectId,iosAppCredentials:[appCredential]}}}};
  }};
},mutation(){mutations++;throw new Error('MUTATION_TEST_TRIPWIRE');}};
const target={targetName:'AI',bundleIdentifier:e.bundleIdentifier,entitlements:{}};
const app={account:{id:'synthetic-account',name:'ido_pp'},projectName:'ai-personalization-mobile'};
const Context=require(path.join(root,'build/credentials/Context.js')).CredentialsContext;
const ctx=new Context({projectDir:process.cwd(),nonInteractive:true,freezeCredentials:true,graphqlClient:client,
  projectInfo:{exp:{ios:{}},projectId:e.projectId}});
const options={app,targets:[target],distribution:'internal'};
const Setup=require(path.join(root,prefix+'actions/SetUpBuildCredentials.js')).SetUpBuildCredentials;
async function rejected(operation,code='EAS_IOS_CREDENTIAL_IDENTITY_MISMATCH'){await assert.rejects(operation,error=>error.code===code&&!String(error).includes('synthetic-private-canary'));checks++;}
(async()=>{
  if(mode==='reuse'){
    const result=await new Setup(options).runAsync(ctx);
    assert.equal(result.AI.distributionCertificate.certificateP12,certificate.certificateP12);
    assert.equal(result.AI.distributionCertificate.certificatePassword,certificate.certificatePassword);
    assert.equal(result.AI.provisioningProfile,profile.provisioningProfile);
    assert.equal(validationCalls,1);assert.equal(ctx.appStore.authCtx,undefined);checks+=5;
  } else if(mode==='blockers'){
    for(const file of Object.keys(pins.files).filter(name=>name.startsWith(prefix+'api/graphql/mutations/'))){
      const mutation=require(path.join(root,file))[path.basename(file,'.js')];
      for(const method of Object.values(mutation)){assert.throws(()=>method(client,{}),error=>error.code==='EAS_IOS_CREDENTIAL_MUTATION_BLOCKED');checks++;}
    }
    for(const name of Object.getOwnPropertyNames(Object.getPrototypeOf(ctx.appStore)).filter(name=>name!=='constructor')){
      assert.throws(()=>ctx.appStore[name](),error=>error.code==='EAS_IOS_CREDENTIAL_MUTATION_BLOCKED');checks++;
    }
    assert.equal(queries,0);checks++;
  } else if(mode==='context'){
    for(const change of [()=>ctx.nonInteractive=false,()=>ctx.freezeCredentials=false,()=>ctx.refreshAdHocProvisioningProfile=true,
      ()=>ctx.appStore.authCtx={},()=>options.targets.push({...target}),()=>target.parentBundleIdentifier=e.bundleIdentifier,
      ()=>target.entitlements={'aps-environment':'production'},()=>options.distribution='store',()=>options.enterpriseProvisioning='universal']){
      const old={nonInteractive:ctx.nonInteractive,freezeCredentials:ctx.freezeCredentials,refresh:ctx.refreshAdHocProvisioningProfile,
        targets:options.targets.slice(),entitlements:target.entitlements};change();await rejected(()=>new Setup(options).runAsync(ctx));
      ctx.nonInteractive=old.nonInteractive;ctx.freezeCredentials=old.freezeCredentials;ctx.refreshAdHocProvisioningProfile=old.refresh;
      ctx.appStore.authCtx=undefined;options.targets=old.targets;delete target.parentBundleIdentifier;target.entitlements=old.entitlements;
      options.distribution='internal';delete options.enterpriseProvisioning;
    }
    assert.equal(queries,0);checks++;
  } else if(mode==='metadata'){
    for(const change of [()=>appCredential.id='other',()=>appCredential.app.id='other',()=>appIdentifier.id='other',()=>team.appleTeamIdentifier='other',
      ()=>build.id='other',()=>build.iosDistributionType='APP_STORE',()=>certificate.id='other',()=>certificate.serialNumber='other',
      ()=>profile.id='other',()=>profile.status='INVALID',()=>profile.status='ACTIVE',()=>profile.expiration='2000-01-01',()=>profile.appleDevices=[],
      ()=>appCredential.iosAppBuildCredentialsList.push(build)]){
      change();
      // A changed lookup ID is rejected by this synthetic query transport before
      // a credential result exists; other fields fail the returned-metadata check.
      await rejected(()=>new Setup(options).runAsync(ctx),appIdentifier.id===e.appIdentifierId?'EAS_IOS_APP_METADATA_MISMATCH':'EAS_IOS_APP_METADATA_READ_FAILED');
      appCredential.id=e.appCredentialId;appCredential.app.id=e.projectId;appIdentifier.id=e.appIdentifierId;team.appleTeamIdentifier=e.appleTeamIdentifier;
      build.id=e.buildCredentialId;build.iosDistributionType='AD_HOC';certificate.id=e.certificateId;certificate.serialNumber=e.certificateSerial;
      profile.id=e.profileId;profile.status='active';profile.expiration='2027-08-18T03:18:10Z';profile.appleDevices=[{id:'synthetic-device'}];
      appCredential.iosAppBuildCredentialsList=[build];
    }
    assert.equal(validationCalls,0);checks++;
  } else if(mode==='identifier-disappears') await rejected(()=>new Setup(options).runAsync(ctx),'EAS_IOS_CREDENTIAL_MUTATION_BLOCKED');
  else if(['invalid-profile','query-error','certificate-read-metadata'].includes(mode))await rejected(()=>new Setup(options).runAsync(ctx),
    mode==='query-error'?'EAS_IOS_APP_METADATA_READ_FAILED':mode==='certificate-read-metadata'?'EAS_IOS_CERTIFICATE_METADATA_MISMATCH':'EAS_IOS_ORIGINAL_SETUP_FAILED');
  else throw new Error('UNKNOWN_MODE');
  console.log(JSON.stringify({mode,checks,queries,validationCalls,networkCalls,processCalls,mutations,cloudBuildExecuted:false}));
})().catch(error=>{console.error(error.code||'OFFLINE_TEST_FAILED');process.exitCode=1;});
`;

describe("existing main App iOS AD_HOC credentials", () => {
  it("runs the actual non-interactive setup with synthetic responses and retains the original private values without logging them", () => { expect(run("reuse").checks).toBe(5); }, 60_000);
  it("blocks every pinned iOS credential mutation and Apple API method before side effects", () => { expect(run("blockers").checks).toBeGreaterThan(35); }, 60_000);
  it("rejects interactive, mutable, refreshed, multi-target and alternate distribution contexts before queries", () => { expect(run("context").checks).toBe(10); }, 60_000);
  it("rejects changed identities and statuses, including the wrong uppercase Apple-portal status, before cryptographic validation", () => { expect(run("metadata").checks).toBe(15); }, 60_000);
  it("blocks the original get-or-create App Identifier race instead of creating a replacement", () => { expect(run("identifier-disappears").checks).toBe(1); }, 60_000);
  it.each(["invalid-profile", "query-error", "certificate-read-metadata"])("distinguishes the fixed failure stage for %s without private output", mode => { expect(run(mode).checks).toBe(1); }, 60_000);
});
