"use strict";
const { readFileSync, realpathSync } = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
const Module = require("node:module");
const pins = JSON.parse(readFileSync(path.join(__dirname, "eas-android-existing-credentials.pins.json"), "utf8"));
const expected = Object.freeze(pins.expected);
const android = "build/credentials/android/";
const queryFile = `${android}api/graphql/queries/AndroidAppCredentialsQuery.js`;
const setupFile = `${android}actions/SetUpBuildCredentials.js`;
const queryName = "CommonAndroidAppCredentialsWithBuildCredentialsByApplicationIdentifierQuery";
const scopes = new WeakMap();
let installed = false;
function failure(code) { return Object.assign(new Error(code), { code }); }
function requireThat(condition, code = "EAS_ANDROID_CREDENTIAL_IDENTITY_MISMATCH") { if (!condition) throw failure(code); }
function deny() { throw failure("EAS_ANDROID_CREDENTIAL_MUTATION_BLOCKED"); }
const deniedMethods = [
  [`${android}actions/CreateKeystore.js`, "CreateKeystore.prototype", ["runAsync", "provideOrGenerateAsync"]],
  [`${android}utils/keystore.js`, "", ["generateRandomKeystoreAsync"]],
  ["build/graphql/mutations/KeystoreGenerationUrlMutation.js", "KeystoreGenerationUrlMutation", ["createKeystoreGenerationUrlAsync"]],
  [`${android}api/graphql/mutations/AndroidKeystoreMutation.js`, "AndroidKeystoreMutation", ["createAndroidKeystoreAsync", "deleteAndroidKeystoreAsync"]],
  [`${android}api/graphql/mutations/AndroidAppBuildCredentialsMutation.js`, "AndroidAppBuildCredentialsMutation", ["createAndroidAppBuildCredentialsAsync", "setDefaultAndroidAppBuildCredentialsAsync", "setKeystoreAsync"]],
  [`${android}api/graphql/mutations/AndroidAppCredentialsMutation.js`, "AndroidAppCredentialsMutation", ["createAndroidAppCredentialsAsync"]],
];
function verifyInstalledCli() {
  try {
    const root = realpathSync(pins.cliRoot);
    for (const [file, digest] of Object.entries(pins.files)) {
      requireThat(createHash("sha256").update(readFileSync(path.join(root, file))).digest("hex") === digest);
    }
    requireThat(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version === pins.version);
    return root;
  } catch { throw failure("EAS_ANDROID_CREDENTIAL_SOURCE_MISMATCH"); }
}
function fingerprint(value) { return typeof value === "string" ? value.replaceAll(":", "").toLowerCase() : null; }
function checkBuild(build) {
  requireThat(build?.id === expected.buildCredentialId && build.isDefault === true && build.isLegacy === false);
  requireThat(build.androidKeystore?.id === expected.keystoreId
    && fingerprint(build.androidKeystore.sha256CertificateFingerprint) === expected.sha256CertificateFingerprint);
}
function metadata(result) {
  requireThat(!result?.error);
  const project = result?.data?.app?.byFullName, apps = project?.androidAppCredentials;
  requireThat(project?.id === expected.projectId && Array.isArray(apps) && apps.length === 1);
  const app = apps[0], builds = app?.androidAppBuildCredentialsList;
  requireThat(app?.id === expected.appCredentialId && app.isLegacy === false && app.app?.id === expected.projectId
    && app.applicationIdentifier === expected.androidApplicationIdentifier && Array.isArray(builds) && builds.length === 1);
  checkBuild(builds[0]);
  // The scope retains public metadata only, never keystore/password/alias fields.
  return { appCredentialId: app.id, buildCredentialId: builds[0].id, keystoreId: builds[0].androidKeystore.id,
    fingerprint: fingerprint(builds[0].androidKeystore.sha256CertificateFingerprint) };
}
function replace(target, name, implementation) {
  requireThat(typeof target?.[name] === "function", "EAS_ANDROID_CREDENTIAL_GUARD_SHAPE_MISMATCH");
  requireThat(Object.getOwnPropertyDescriptor(target, name)?.configurable === true, "EAS_ANDROID_CREDENTIAL_GUARD_SHAPE_MISMATCH");
  Object.defineProperty(target, name, { value: implementation, writable: false, configurable: false });
}
function protectQuery(target) {
  const original = target?.withCommonFieldsByApplicationIdentifierAsync;
  replace(target, "withCommonFieldsByApplicationIdentifierAsync", async function (client, project, params) {
    const scope = scopes.get(client);
    if (!scope) return original.apply(this, arguments);
    requireThat(project === expected.projectFullName && params?.androidApplicationIdentifier === expected.androidApplicationIdentifier
      && params.legacyOnly === false);
    const descriptor = Object.getOwnPropertyDescriptor(client, "query");
    requireThat(descriptor?.writable && typeof descriptor.value === "function", "EAS_ANDROID_CREDENTIAL_GUARD_SHAPE_MISMATCH");
    let pending;
    try {
      client.query = function (document, variables, ...rest) {
        const operations = document?.definitions?.filter(item => item.kind === "OperationDefinition");
        requireThat(operations?.length === 1 && operations[0].operation === "query" && operations[0].name?.value === queryName
          && variables?.projectFullName === project && variables.applicationIdentifier === params.androidApplicationIdentifier
          && variables.legacyOnly === false && Object.keys(variables).sort().join(",") === "applicationIdentifier,legacyOnly,projectFullName"
          && ++scope.queries === 1);
        const source = descriptor.value.call(this, document, variables, ...rest);
        requireThat(typeof source?.toPromise === "function", "EAS_ANDROID_CREDENTIAL_GUARD_SHAPE_MISMATCH");
        return new Proxy(source, { get(object, property, receiver) {
          if (property !== "toPromise") return Reflect.get(object, property, receiver);
          return async () => {
            requireThat(++scope.results === 1);
            const result = await object.toPromise();
            scope.metadata = metadata(result);
            return result;
          };
        } });
      };
      // The pinned original starts its one query synchronously before its await.
      pending = original.apply(this, arguments);
    } finally { Object.defineProperty(client, "query", descriptor); }
    return pending;
  });
}
function protectSetup(target) {
  const original = target?.runAsync;
  replace(target, "runAsync", async function (ctx) {
    const client = ctx?.graphqlClient, app = this.options?.app;
    requireThat(client && typeof client === "object" && ctx.nonInteractive === true && !scopes.has(client)
      && this.options.name == null && `@${app?.account?.name}/${app?.projectName}` === expected.projectFullName
      && app.androidApplicationIdentifier === expected.androidApplicationIdentifier);
    const scope = { queries: 0, results: 0, metadata: null };
    scopes.set(client, scope);
    try {
      const result = await original.call(this, ctx);
      requireThat(scope.queries === 1 && scope.results === 1 && scope.metadata?.appCredentialId === expected.appCredentialId);
      checkBuild(result);
      return result;
    } catch (error) {
      // Never propagate an arbitrary query error, response body or attached cause.
      if (error?.code === "EAS_ANDROID_CREDENTIAL_MUTATION_BLOCKED") throw failure(error.code);
      throw failure("EAS_ANDROID_CREDENTIAL_IDENTITY_MISMATCH");
    } finally { scopes.delete(client); }
  });
}
function installExistingAndroidCredentialsGuard() {
  requireThat(!installed, "EAS_ANDROID_CREDENTIAL_GUARD_ALREADY_INSTALLED");
  const root = verifyInstalledCli();
  const files = new Map(Object.keys(pins.files).map(file => [path.join(root, file), file]));
  requireThat([...files.keys()].every(file => !require.cache[file]), "EAS_ANDROID_CREDENTIAL_GUARD_TOO_LATE");
  const originalLoad = Module._load, patched = new Set();
  Module._load = function (request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain), file = files.get(resolved);
    const exported = originalLoad.apply(this, arguments);
    if (!file || patched.has(file)) return exported;
    for (const [candidate, selector, methods] of deniedMethods) {
      if (candidate !== file) continue;
      const target = selector ? selector.split(".").reduce((value, key) => value?.[key], exported) : exported;
      for (const method of methods) replace(target, method, deny);
    }
    if (file === queryFile) protectQuery(exported.AndroidAppCredentialsQuery);
    if (file === setupFile) protectSetup(exported.SetUpBuildCredentials?.prototype);
    patched.add(file);
    return exported;
  };
  installed = true;
  return Object.freeze({ version: pins.version, installed: true, cliEntry: path.join(root, "bin/run"), cliExecuted: false });
}
module.exports = { installExistingAndroidCredentialsGuard, verifyInstalledCli };
// Deliberately no build/credential command forwarding. The caller must install in
// a fresh process before requiring the returned cliEntry; this local entry only verifies.
if (require.main === module) {
  try {
    requireThat(process.argv.length === 2, "EAS_ANDROID_CREDENTIAL_GUARD_ARGUMENTS_INVALID");
    verifyInstalledCli();
    console.log(JSON.stringify({ status: "source-verified", version: pins.version, cliExecuted: false, credentialsRead: false }));
  } catch (error) {
    console.error(JSON.stringify({ status: "refused", code: error.code }));
    process.exitCode = 1;
  }
}
