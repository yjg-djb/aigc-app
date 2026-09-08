"use strict";
// One pinned CLI process, using the existing main App AD_HOC association.
// This is an execution constraint, not a sandbox for arbitrary code/preloads.
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { createHash } = require("node:crypto");
const pins = JSON.parse(fs.readFileSync(path.join(__dirname, "eas-ios-existing-credentials.pins.json"), "utf8"));
const expected = Object.freeze(pins.expected), prefix = "build/credentials/ios/";
const scopes = new WeakMap();
let installed = false;
function fail(code = "EAS_IOS_CREDENTIAL_IDENTITY_MISMATCH") { return Object.assign(new Error(code), { code }); }
function requireThat(value, code) { if (!value) throw fail(code); }
function deny() { throw fail("EAS_IOS_CREDENTIAL_MUTATION_BLOCKED"); }
function replace(target, name, value) {
  requireThat(typeof target?.[name] === "function" && Object.getOwnPropertyDescriptor(target, name)?.configurable,
    "EAS_IOS_CREDENTIAL_GUARD_SHAPE_MISMATCH");
  Object.defineProperty(target, name, { value, configurable: false, writable: false });
}
function verifyInstalledIosCli() {
  try {
    const root = fs.realpathSync(pins.cliRoot);
    for (const [file, digest] of Object.entries(pins.files)) {
      requireThat(createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex") === digest);
    }
    requireThat(JSON.parse(fs.readFileSync(path.join(root, "package.json"))).version === "21.5.0");
    return root;
  } catch { throw fail("EAS_IOS_CREDENTIAL_SOURCE_MISMATCH"); }
}
function checkTeam(team) {
  requireThat(team?.id === expected.appleTeamId && team.appleTeamIdentifier === expected.appleTeamIdentifier);
}
function checkCertificate(certificate) {
  requireThat(certificate?.id === expected.certificateId && certificate.serialNumber === expected.certificateSerial
    && certificate.developerPortalIdentifier === expected.certificatePortalId
    && Date.parse(certificate.validityNotBefore) <= Date.now() && Date.parse(certificate.validityNotAfter) > Date.now());
  checkTeam(certificate.appleTeam);
}
function checkBuild(build) {
  requireThat(build?.id === expected.buildCredentialId && build.iosDistributionType === "AD_HOC");
  checkCertificate(build.distributionCertificate);
  const profile = build.provisioningProfile;
  requireThat(profile?.id === expected.profileId && profile.developerPortalIdentifier === expected.profilePortalId
    && profile.status === "active" && Date.parse(profile.expiration) > Date.now()
    && Array.isArray(profile.appleDevices) && profile.appleDevices.length === expected.deviceCount);
  checkTeam(profile.appleTeam);
}
function checkApp(app) {
  requireThat(`@${app?.account?.name}/${app?.projectName}` === expected.projectFullName
    && app.bundleIdentifier === expected.bundleIdentifier && app.parentBundleIdentifier == null);
}
function checkAppCredentials(app) {
  requireThat(app?.id === expected.appCredentialId && app.app?.id === expected.projectId
    && app.appleAppIdentifier?.id === expected.appIdentifierId
    && app.appleAppIdentifier.bundleIdentifier === expected.bundleIdentifier
    && Array.isArray(app.iosAppBuildCredentialsList) && app.iosAppBuildCredentialsList.length === 1);
  checkTeam(app.appleTeam);
  checkBuild(app.iosAppBuildCredentialsList[0]);
}
function checkTargets(targets) {
  requireThat(Array.isArray(targets) && targets.length === 1 && typeof targets[0].targetName === "string"
    && targets[0].targetName.length > 0 && targets[0].bundleIdentifier === expected.bundleIdentifier
    && targets[0].parentBundleIdentifier == null && targets[0].buildConfiguration == null
    && targets[0].buildSettings == null && targets[0].entitlements && Object.keys(targets[0].entitlements).length === 0);
}
function protectSetup(target) {
  const original = target.runAsync;
  replace(target, "runAsync", async function (ctx) {
    const options = this.options, client = ctx?.graphqlClient;
    requireThat(ctx?.nonInteractive === true && ctx.freezeCredentials === true && !ctx.refreshAdHocProvisioningProfile
      && !ctx.appStore?.authCtx && !ctx.usesBroadcastPushNotifications && client && !scopes.has(client)
      && options.distribution === "internal" && options.enterpriseProvisioning == null
      && `@${options.app?.account?.name}/${options.app?.projectName}` === expected.projectFullName);
    checkTargets(options.targets);
    const scope = { appReads: 0, certificateReads: 0, failureCode: "EAS_IOS_ORIGINAL_SETUP_FAILED" };
    scopes.set(client, scope);
    try {
      const result = await original.call(this, ctx);
      requireThat(scope.appReads >= 1 && scope.certificateReads === 1 && !ctx.appStore.authCtx);
      return result; // Original private credential frame: never serialize or duplicate it.
    } catch (error) {
      throw fail(error?.code === "EAS_IOS_CREDENTIAL_MUTATION_BLOCKED" ? error.code : scope.failureCode);
    } finally { scopes.delete(client); }
  });
}
function protectApi(api) {
  const appRead = api.getIosAppCredentialsWithBuildCredentialsAsync;
  replace(api, "getIosAppCredentialsWithBuildCredentialsAsync", async function (client, app, options) {
    const scope = scopes.get(client);
    requireThat(scope && (options?.iosDistributionType == null || options.iosDistributionType === "AD_HOC"));
    checkApp(app);
    scope.failureCode = "EAS_IOS_APP_METADATA_READ_FAILED";
    const result = await appRead.apply(this, arguments);
    scope.failureCode = "EAS_IOS_APP_METADATA_MISMATCH";
    checkAppCredentials(result); scope.appReads++;
    scope.failureCode = "EAS_IOS_ORIGINAL_SETUP_FAILED";
    return result;
  });
  const certificateRead = api.getDistributionCertificateForAppAsync;
  replace(api, "getDistributionCertificateForAppAsync", async function (client, app, distribution, options) {
    const scope = scopes.get(client);
    requireThat(scope && distribution === "AD_HOC" && options?.appleTeam == null);
    checkApp(app);
    scope.failureCode = "EAS_IOS_CERTIFICATE_READ_FAILED";
    const result = await certificateRead.apply(this, arguments);
    scope.failureCode = "EAS_IOS_CERTIFICATE_METADATA_MISMATCH";
    checkCertificate(result); scope.certificateReads++;
    scope.failureCode = "EAS_IOS_ORIGINAL_SETUP_FAILED";
    return result;
  });
}
function installExistingIosCredentialsGuard() {
  requireThat(!installed, "EAS_IOS_CREDENTIAL_GUARD_ALREADY_INSTALLED");
  const root = verifyInstalledIosCli(), files = new Map(Object.keys(pins.files).map(file => [path.join(root, file), file]));
  requireThat([...files.keys()].every(file => !require.cache[file]), "EAS_IOS_CREDENTIAL_GUARD_TOO_LATE");
  const originalLoad = Module._load, patched = new Set();
  Module._load = function (request, parent, isMain) {
    const file = files.get(Module._resolveFilename(request, parent, isMain)), value = originalLoad.apply(this, arguments);
    if (!file || patched.has(file)) return value;
    if (file.startsWith(`${prefix}api/graphql/mutations/`)) {
      const mutation = value[path.basename(file, ".js")];
      requireThat(mutation && Object.keys(mutation).length > 0, "EAS_IOS_CREDENTIAL_GUARD_SHAPE_MISMATCH");
      for (const name of Object.keys(mutation)) replace(mutation, name, deny);
    }
    if (file === `${prefix}appstore/AppStoreApi.js`) {
      for (const name of Object.getOwnPropertyNames(value.default.prototype).filter(name => name !== "constructor"))
        replace(value.default.prototype, name, deny);
    }
    if (file === `${prefix}api/GraphqlClient.js`) protectApi(value);
    if (file === `${prefix}actions/SetUpBuildCredentials.js`) protectSetup(value.SetUpBuildCredentials.prototype);
    if (file === `${prefix}utils/printCredentials.js`) replace(value, "displayProjectCredentials", () => {
      // The original printer includes device names/UDIDs. Print only a fixed outcome.
      console.log("Existing main App AD_HOC credentials verified; registered device count: 1.");
    });
    patched.add(file);
    return value;
  };
  installed = true;
  return Object.freeze({ installed: true, cliEntry: path.join(root, "bin/run"), cliExecuted: false });
}
module.exports = { verifyInstalledIosCli, installExistingIosCredentialsGuard, checkTargets };
