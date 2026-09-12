'use strict';
// One reviewed isolated identity. No build API, private-certificate fields, or deletion.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const target = Object.freeze({
  account: 'ido_pp', fullName: '@ido_pp/ido-alipay-spike-release',
  projectName: 'ido-alipay-spike-release', bundle: 'com.fcztcx.spike.alipay.release',
  team: 'MGYGWUY59K', teamId: '98b46bfb-08c4-4e5d-a8bd-bedb810abfc9',
  certificateId: '0eb37d46-bb00-423e-8741-1f2dd7d811ad', certificatePortalId: 'ST9A6B7KK5',
  serial: '5124298A73CDDE2819C98B3490FCE67',
  profileUuid: 'cccb3773-c097-4fea-963b-fc1ad74a229c',
  profileSha256: 'b481dc838e74fba167d84cbe54709eff568a15e52f05672a0c88b16d0b3e51b5',
  mainProjectId: 'e7b675bc-a14b-4ff1-9f91-4cfaf08562d3',
});
const mode = process.argv[2] || 'read';
assert(['read', 'project', 'identifier', 'profile', 'credentials', 'associate', 'verify'].includes(mode));
assert.equal(process.argv.length, mode === 'profile' ? 4 : (process.argv[2] ? 3 : 2));
const pins = JSON.parse(fs.readFileSync(path.join(root, 'scripts/eas-ios-existing-credentials.pins.json')));
const req = createRequire(path.join(pins.cliRoot, 'package.json'));
assert.equal(req('./package.json').version, '21.5.0');
const gql = req('graphql-tag');
const SessionManager = req('./build/user/SessionManager').default;
const { createGraphqlClient } = req('./build/commandUtils/context/contextUtils/createGraphqlClient');
const session = new SessionManager({ setActor() {} });
const auth = { accessToken: session.getAccessToken(), sessionSecret: session.getSessionSecret() };
assert(auth.accessToken || auth.sessionSecret, 'EXISTING_EAS_SESSION_REQUIRED');
const client = createGraphqlClient(auth);
const sha = value => createHash('sha256').update(value).digest('hex');
const directory = path.join(root, '.tmp/alipay-eas-association');
fs.mkdirSync(directory, { recursive: true });
const report = { runId: randomUUID(), checkedAt: new Date().toISOString(), mode, target, mutations: [],
  privateSigningMaterialRead: false, sourceUploads: 0, buildsStarted: 0 };
function checkpoint() {
  const publicJson = JSON.stringify(report, null, 2) + '\n';
  fs.writeFileSync(path.join(directory, `run-${report.runId}.json`), publicJson);
  fs.writeFileSync(path.join(directory, `${mode}.json`), publicJson);
}
const deadline = setTimeout(() => {
  report.status = 'timeout-requery-before-resuming'; checkpoint();
  console.error('EAS_ASSOCIATION_TIMEOUT'); process.exit(1);
}, 55000);
const teamFields = 'id appleTeamIdentifier';
const identifierFields = `id bundleIdentifier account { id name } appleTeam { ${teamFields} }`;
const profileFields = `id appleUUID expiration status appleTeam { ${teamFields} }
  account { id name } appleAppIdentifier { id bundleIdentifier }`;
async function query(document, variables, allowMissingProject = false) {
  report.stage = document.match(/query\s+(\w+)/u)?.[1];
  const result = await client.query(gql(document), variables,
    { requestPolicy: 'network-only', noRetry: true }).toPromise();
  if (result.error) {
    const errors = result.error.graphQLErrors;
    if (allowMissingProject && !result.error.networkError && errors.length === 1
      && errors[0].extensions?.errorCode === 'EXPERIENCE_NOT_FOUND') return null;
    report.queryErrorCodes = errors.map(e => String(e.extensions?.errorCode || e.extensions?.code || 'GRAPHQL_ERROR'))
      .filter(code => /^[A-Z_]{1,80}$/u.test(code));
    report.networkError = Boolean(result.error.networkError);
    throw Error('EAS_QUERY_FAILED');
  }
  assert(result.data, 'EMPTY_QUERY'); return result.data;
}
async function mutation(name, document, variables) {
  assert.notEqual(mode, 'read'); assert.notEqual(mode, 'verify');
  report.mutations.push({ name, status: 'requested' }); checkpoint();
  report.stage = name;
  const result = await client.mutation(gql(document), variables, { noRetry: true }).toPromise();
  // Never log server error messages or variables: profile upload variables contain device data.
  if (result.error || !result.data) throw Error('EAS_MUTATION_UNCERTAIN_REQUERY_REQUIRED');
  report.mutations.at(-1).status = 'response-received'; checkpoint(); return result.data;
}
async function accountRead() {
  const d = await query(`query AlipayAccount($name:String!,$bundle:String!,$team:String!) {
    account { byName(accountName:$name) { id name
      appleTeams(appleTeamIdentifier:$team) { ${teamFields} }
      appleAppIdentifiers(bundleIdentifier:$bundle) { ${identifierFields} }
    } } }`, { name: target.account, bundle: target.bundle, team: target.team });
  const a = d.account.byName; assert.equal(a.name, target.account);
  assert.equal(a.appleTeams.length, 1); assert.equal(a.appleTeams[0].id, target.teamId);
  assert.equal(a.appleTeams[0].appleTeamIdentifier, target.team);
  assert(a.appleAppIdentifiers.length <= 1, 'AMBIGUOUS_IDENTIFIER');
  for (const identifier of a.appleAppIdentifiers) {
    assert.equal(identifier.bundleIdentifier, target.bundle);
    assert.equal(identifier.account.id, a.id); assert.equal(identifier.appleTeam?.id, target.teamId);
  }
  return a;
}
async function projectRead(accountId) {
  const d = await query(`query AlipayProject($name:String!) { app { byFullName(fullName:$name) {
    id fullName ownerAccount { id name }
  } } }`, { name: target.fullName }, true);
  if (!d) return null;
  const p = d.app.byFullName; assert.equal(p.fullName, target.fullName);
  assert.equal(p.ownerAccount.id, accountId); assert.notEqual(p.id, target.mainProjectId); return p;
}
async function certificateRead(accountId) {
  const d = await query(`query AlipayCertificate($id:ID!) { appleDistributionCertificate { byId(id:$id) {
    id serialNumber developerPortalIdentifier validityNotBefore validityNotAfter
    account { id name } appleTeam { ${teamFields} }
  } } }`, { id: target.certificateId });
  const c = d.appleDistributionCertificate.byId;
  assert.equal(c.id, target.certificateId); assert.equal(c.account.id, accountId);
  assert.equal(c.appleTeam?.id, target.teamId); assert.equal(c.appleTeam?.appleTeamIdentifier, target.team);
  assert.equal(c.serialNumber.replace(/^0+/u, '').toUpperCase(), target.serial);
  assert.equal(c.developerPortalIdentifier, target.certificatePortalId);
  assert(Date.parse(c.validityNotBefore) <= Date.now() && Date.parse(c.validityNotAfter) > Date.now());
  return { id: c.id, serial: c.serialNumber, expiresAt: c.validityNotAfter, team: c.appleTeam.appleTeamIdentifier };
}
async function profilesRead(accountId, identifierId) {
  const d = await query(`query AlipayProfiles($account:ID!,$team:String!,$identifier:ID!) {
    appleTeam { byAppleTeamIdentifier(accountId:$account,identifier:$team) {
      id appleProvisioningProfiles(appleAppIdentifierId:$identifier) { ${profileFields} }
    } } }`, { account: accountId, team: target.team, identifier: identifierId });
  assert.equal(d.appleTeam.byAppleTeamIdentifier.id, target.teamId);
  const profiles = d.appleTeam.byAppleTeamIdentifier.appleProvisioningProfiles;
  report.profileMetadata = profiles;
  checkpoint();
  return profiles;
}
function checkProfile(p, accountId, identifierId) {
  assert.equal(p.appleUUID.toLowerCase(), target.profileUuid);
  assert.equal(p.account.id, accountId); assert.equal(p.appleTeam?.id, target.teamId);
  assert.equal(p.appleAppIdentifier.id, identifierId); assert.equal(p.appleAppIdentifier.bundleIdentifier, target.bundle);
  assert(Date.parse(p.expiration) > Date.now());
  // EAS GraphQL returns lowercase; Apple's separate Developer Portal API uses ACTIVE.
  assert.equal(p.status, 'active');
}
async function credentialsRead(projectId, identifierId) {
  const d = await query(`query AlipayCredentials($name:String!,$identifier:String!) {
    app { byFullName(fullName:$name) { id
      iosAppCredentials(filter:{appleAppIdentifierId:$identifier}) {
        id appleTeam { ${teamFields} } appleAppIdentifier { id bundleIdentifier }
        pushKey { id } appStoreConnectApiKeyForBuilds { id } appStoreConnectApiKeyForSubmissions { id }
        iosAppBuildCredentialsList { id iosDistributionType distributionCertificate { id serialNumber }
          provisioningProfile { ${profileFields} } }
      }
    } } }`, { name: target.fullName, identifier: identifierId });
  assert.equal(d.app.byFullName.id, projectId);
  const list = d.app.byFullName.iosAppCredentials; assert(list.length <= 1, 'AMBIGUOUS_CREDENTIALS');
  for (const c of list) {
    assert.equal(c.appleTeam?.id, target.teamId); assert.equal(c.appleAppIdentifier.id, identifierId);
    assert.equal(c.appleAppIdentifier.bundleIdentifier, target.bundle);
    assert(!c.pushKey && !c.appStoreConnectApiKeyForBuilds && !c.appStoreConnectApiKeyForSubmissions);
  }
  return list[0] || null;
}
async function run() {
  let a = await accountRead(); report.accountId = a.id;
  report.certificate = await certificateRead(a.id);
  let p = await projectRead(a.id);
  if (mode === 'project' && !p) {
    await mutation('create-isolated-project', `mutation AlipayProjectCreate($input:AppInput!) {
      app { createApp(appInput:$input) { id } } }`, { input: { accountId: a.id, projectName: target.projectName } });
    p = await projectRead(a.id); assert(p);
  }
  report.projectId = p?.id || null;
  if (mode === 'identifier' && !a.appleAppIdentifiers.length) {
    assert(p, 'PROJECT_REQUIRED');
    await mutation('register-isolated-eas-identifier', `mutation AlipayIdentifierCreate($input:AppleAppIdentifierInput!,$account:ID!) {
      appleAppIdentifier { createAppleAppIdentifier(appleAppIdentifierInput:$input,accountId:$account) { id } }
    }`, { account: a.id, input: { bundleIdentifier: target.bundle, appleTeamId: target.teamId } });
    a = await accountRead(); assert.equal(a.appleAppIdentifiers.length, 1);
  }
  const identifier = a.appleAppIdentifiers[0]; report.identifierId = identifier?.id || null;
  if (!p || !identifier) {
    assert(['read', 'project', 'identifier'].includes(mode), 'PROJECT_AND_IDENTIFIER_REQUIRED');
    report.status = 'partial'; return;
  }
  let profiles = await profilesRead(a.id, identifier.id);
  let matching = profiles.filter(x => x.appleUUID.toLowerCase() === target.profileUuid);
  assert(matching.length <= 1, 'AMBIGUOUS_PROFILE');
  if (mode === 'profile' && !matching.length) {
    assert.equal(profiles.length, 0, 'UNEXPECTED_EXISTING_PROFILE_REVIEW_REQUIRED');
    const file = path.resolve(process.argv[3]); assert.equal(path.basename(file), 'IDO_Alipay_Release_AdHoc.mobileprovision');
    const bytes = fs.readFileSync(file); assert.equal(sha(bytes), target.profileSha256);
    await mutation('upload-reviewed-ad-hoc-profile', `mutation AlipayProfileCreate($input:AppleProvisioningProfileInput!,$account:ID!,$identifier:ID!) {
      appleProvisioningProfile { createAppleProvisioningProfile(appleProvisioningProfileInput:$input,accountId:$account,appleAppIdentifierId:$identifier) { id } }
    }`, { account: a.id, identifier: identifier.id, input: { appleProvisioningProfile: bytes.toString('base64') } });
    profiles = await profilesRead(a.id, identifier.id);
    matching = profiles.filter(x => x.appleUUID.toLowerCase() === target.profileUuid); assert.equal(matching.length, 1);
  }
  const profile = matching[0]; if (profile) checkProfile(profile, a.id, identifier.id);
  report.profileId = profile?.id || null;
  let credentials = await credentialsRead(p.id, identifier.id);
  if (mode === 'credentials' && !credentials) {
    assert(profile, 'PROFILE_REQUIRED');
    await mutation('create-isolated-ios-credentials', `mutation AlipayCredentialsCreate($input:IosAppCredentialsInput!,$app:ID!,$identifier:ID!) {
      iosAppCredentials { createIosAppCredentials(iosAppCredentialsInput:$input,appId:$app,appleAppIdentifierId:$identifier) { id } }
    }`, { input: { appleTeamId: target.teamId }, app: p.id, identifier: identifier.id });
    credentials = await credentialsRead(p.id, identifier.id); assert(credentials);
  }
  report.credentialsId = credentials?.id || null;
  if (mode === 'associate' && !credentials?.iosAppBuildCredentialsList.length) {
    assert(credentials && profile, 'PROFILE_AND_CREDENTIALS_REQUIRED');
    await mutation('associate-existing-certificate-and-profile', `mutation AlipayBuildCredentialsCreate($input:IosAppBuildCredentialsInput!,$credentials:ID!) {
      iosAppBuildCredentials { createIosAppBuildCredentials(iosAppBuildCredentialsInput:$input,iosAppCredentialsId:$credentials) { id } }
    }`, { credentials: credentials.id, input: { distributionCertificateId: target.certificateId,
      provisioningProfileId: profile.id, iosDistributionType: 'AD_HOC' } });
    credentials = await credentialsRead(p.id, identifier.id); assert(credentials);
  }
  const builds = credentials?.iosAppBuildCredentialsList || [];
  assert(builds.length <= 1, 'UNEXPECTED_BUILD_CREDENTIALS');
  for (const b of builds) {
    assert.equal(b.iosDistributionType, 'AD_HOC'); assert.equal(b.distributionCertificate?.id, target.certificateId);
    assert.equal(b.provisioningProfile?.id, profile?.id); checkProfile(b.provisioningProfile, a.id, identifier.id);
  }
  report.buildCredentialsId = builds[0]?.id || null;
  if (mode === 'verify') {
    assert(profile && builds.length === 1, 'ASSOCIATION_INCOMPLETE');
    const d = await query(`query AlipayProfileContent($id:ID!) { appleProvisioningProfile { byId(id:$id) {
      id appleUUID provisioningProfile
    } } }`, { id: profile.id });
    const remote = d.appleProvisioningProfile.byId; assert.equal(remote.id, profile.id);
    assert.equal(remote.appleUUID.toLowerCase(), target.profileUuid);
    assert.equal(sha(Buffer.from(remote.provisioningProfile, 'base64')), target.profileSha256);
    report.profileBytesMatch = true; report.associationVerified = true;
  }
  report.status = 'checked';
}
run().then(() => { checkpoint(); console.log(JSON.stringify(report)); }).catch(() => {
  report.status = 'failed-requery-before-resuming'; checkpoint();
  console.error('EAS_ASSOCIATION_CHECK_FAILED'); process.exitCode = 1;
}).finally(() => clearTimeout(deadline));
