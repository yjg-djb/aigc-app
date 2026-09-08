// @vitest-environment node
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const guard = path.join(repository, "scripts/eas-android-existing-credentials.cjs");
const pinsFile = path.join(repository, "scripts/eas-android-existing-credentials.pins.json");
const temporaryRoot = path.join(repository, ".tmp/eas-existing-credentials-fixtures");
const directories: string[] = [];
function temporaryDirectory() {
  mkdirSync(temporaryRoot, { recursive: true });
  const directory = mkdtempSync(path.join(temporaryRoot, "case-"));
  directories.push(directory);
  return directory;
}
function execute(args: string[], directory = temporaryDirectory()) {
  const env = Object.fromEntries(["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR"].flatMap(key =>
    process.env[key] === undefined ? [] : [[key, process.env[key]!]]));
  const result = spawnSync(process.execPath, args, { cwd: directory, encoding: "utf8", timeout: 20_000,
    maxBuffer: 1024 * 1024, windowsHide: true, env: { ...env, HOME: directory, USERPROFILE: directory, TEMP: directory, TMP: directory } });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  const output = result.stdout + result.stderr;
  expect(output).not.toContain("synthetic-private-canary");
  return { code: result.status, output };
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    const resolved = path.resolve(directory);
    if (path.dirname(resolved) !== temporaryRoot || !path.basename(resolved).startsWith("case-")) throw new Error("Unowned cleanup target");
    rmSync(resolved, { recursive: true, force: true });
    expect(existsSync(resolved)).toBe(false);
  }
});

// The child loads actual installed CJS source through Node's normal loader. Only
// unrelated dependencies are replaced with I/O-denying doubles; no CLI entry,
// login/session module, credentials file, network client or build is executed.
const harness = String.raw`
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const mode = process.argv[1], guardFile = process.argv[2];
const pins = JSON.parse(fs.readFileSync(guardFile.replace(/\.cjs$/, '.pins.json'), 'utf8'));
const root = fs.realpathSync(pins.cliRoot), expected = pins.expected, android = 'build/credentials/android/';
let ioCalls = 0, queryCalls = 0, promiseCalls = 0, mutationCalls = 0;
const unexpectedIO = () => { ioCalls++; throw new Error('SYNTHETIC_IO_DENIED'); };
const unused = new Proxy(unexpectedIO, { get: (_target, property) => property === '__esModule' ? false : unexpectedIO });
const actualFiles = new Set(Object.keys(pins.files).filter(file => file.endsWith('.js') && !file.includes('/types/')));
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const resolved = Module._resolveFilename(request, parent, isMain);
  const relative = path.relative(root, resolved).replaceAll('\\', '/');
  if (actualFiles.has(relative)) {
    const exported = realLoad.apply(this, arguments);
    if (mode === 'shape-mismatch' && relative.endsWith('/AndroidKeystoreMutation.js')) delete exported.AndroidKeystoreMutation.createAndroidKeystoreAsync;
    return exported;
  }
  if (parent && path.relative(root, parent.filename).replaceAll('\\', '/').startsWith('build/')) {
    if (request === 'tslib') return { __importDefault: value => value && value.__esModule ? value : { default: value }, __importStar: value => value };
    if (request === 'nullthrows') return value => { if (value == null) throw new Error('NULL_FIXTURE'); return value; };
    if (request === 'assert') return require('node:assert');
    if (request === 'graphql') return { print: () => '' };
    if (request === 'graphql-tag') return (strings) => {
      const match = strings.join('').match(/query\s+(\w+)/);
      return { kind: 'Document', definitions: match ? [{ kind: 'OperationDefinition', operation: 'query', name: { value: mode === 'wrong-operation' ? 'DifferentQuery' : match[1] } }] : [] };
    };
    if (request.endsWith('/ora')) return { ora: () => ({ succeed() {}, fail() {}, start() { return this; } }) };
    if (request.endsWith('/log')) return { log() {}, succeed() {}, warn() {}, error() {} };
    return unused;
  }
  return realLoad.apply(this, arguments);
};
const load = file => require(path.join(root, file));
const codeOf = error => typeof error?.code === 'string' ? error.code : 'UNEXPECTED_TEST_ERROR';
(async () => {
  const guard = require(guardFile);
  if (mode === 'too-late') load(android + 'actions/CreateKeystore.js');
  try { guard.installExistingAndroidCredentialsGuard(); }
  catch (error) { console.log(JSON.stringify({ code: codeOf(error), ioCalls })); return; }
  if (mode === 'install-twice') {
    try { guard.installExistingAndroidCredentialsGuard(); } catch (error) { console.log(JSON.stringify({ code: codeOf(error), ioCalls })); }
    return;
  }
  if (mode.startsWith('deny:')) {
    const [, file, selector, method] = mode.split(':');
    const exported = load(file), target = selector ? selector.split('.').reduce((value, key) => value[key], exported) : exported;
    try { await target[method](); console.log(JSON.stringify({ code: 'UNEXPECTED_SUCCESS', ioCalls })); }
    catch (error) { console.log(JSON.stringify({ code: codeOf(error), ioCalls, locked: Object.getOwnPropertyDescriptor(target, method).writable === false })); }
    return;
  }
  if (mode === 'shape-mismatch') {
    try { load(android + 'api/graphql/mutations/AndroidKeystoreMutation.js'); }
    catch (error) { console.log(JSON.stringify({ code: codeOf(error), ioCalls })); }
    return;
  }
  const secret = 'synthetic-private-canary';
  const build = { id: expected.buildCredentialId, isDefault: true, isLegacy: false, name: 'synthetic-default', androidKeystore: {
    id: expected.keystoreId, sha256CertificateFingerprint: expected.sha256CertificateFingerprint,
    keystore: secret, keystorePassword: secret, keyAlias: secret, keyPassword: secret } };
  const app = { id: expected.appCredentialId, applicationIdentifier: expected.androidApplicationIdentifier,
    isLegacy: false, app: { id: expected.projectId }, androidAppBuildCredentialsList: [build] };
  const response = { data: { app: { byFullName: { id: expected.projectId, androidAppCredentials: [app] } } } };
  if (mode === 'missing-app') response.data.app.byFullName.androidAppCredentials = [];
  if (mode === 'multiple-apps') response.data.app.byFullName.androidAppCredentials.push({ ...app });
  if (mode === 'multiple-defaults') app.androidAppBuildCredentialsList.push({ ...build });
  if (mode === 'extra-build') app.androidAppBuildCredentialsList.push({ ...build, isDefault: false });
  if (mode === 'missing-build') app.androidAppBuildCredentialsList = [];
  if (mode === 'not-default') build.isDefault = false;
  if (mode === 'legacy-app') app.isLegacy = true;
  if (mode === 'legacy-build') build.isLegacy = true;
  if (mode === 'wrong-app-id') app.id = 'wrong-app';
  if (mode === 'wrong-build-id') build.id = 'wrong-build';
  if (mode === 'wrong-keystore-id') build.androidKeystore.id = 'wrong-keystore';
  if (mode === 'wrong-sha') build.androidKeystore.sha256CertificateFingerprint = 'f'.repeat(64);
  if (mode === 'missing-sha') delete build.androidKeystore.sha256CertificateFingerprint;
  if (mode === 'missing-keystore') delete build.androidKeystore;
  if (mode === 'wrong-project') response.data.app.byFullName.id = 'wrong-project';
  if (mode === 'wrong-app-project') app.app.id = 'wrong-project';
  if (mode === 'wrong-package') app.applicationIdentifier = 'wrong.package';
  if (mode === 'query-error') response.error = { message: secret, graphQLErrors: [] };
  if (mode === 'null-data') response.data = null;
  if (mode === 'colon-sha') build.androidKeystore.sha256CertificateFingerprint = expected.sha256CertificateFingerprint.toUpperCase().match(/../g).join(':');
  const client = { query() {
    queryCalls++;
    if (mode === 'query-throws') throw new Error(secret);
    if (mode === 'missing-toPromise') return {};
    return { async toPromise() { promiseCalls++; if (mode === 'query-rejects') throw new Error(secret); return response; } };
  }, mutation: () => { mutationCalls++; throw new Error(secret); } };
  if (mode === 'readonly-query') Object.defineProperty(client, 'query', { writable: false });
  const queryDescriptor = Object.getOwnPropertyDescriptor(client, 'query');
  const api = load(android + 'api/GraphqlClient.js');
  const ctx = { graphqlClient: client, android: api, nonInteractive: mode !== 'interactive' };
  const options = { app: { account: { name: 'ido_pp' }, projectName: 'ai-personalization-mobile', androidApplicationIdentifier: expected.androidApplicationIdentifier } };
  if (mode === 'wrong-lookup-project') options.app.projectName = 'different-project';
  if (mode === 'wrong-lookup-package') options.app.androidApplicationIdentifier = 'different.package';
  if (mode === 'named-keystore') options.name = 'other';
  if (mode === 'changed-after-query') ctx.android = { ...api, getDefaultAndroidAppBuildCredentialsAsync: async (...args) => ({ ...await api.getDefaultAndroidAppBuildCredentialsAsync(...args), id: 'different-return' }) };
  if (mode === 'cross-query-project' || mode === 'cross-query-package') ctx.android = { ...api, getDefaultAndroidAppBuildCredentialsAsync: (client, lookup) =>
    api.getDefaultAndroidAppBuildCredentialsAsync(client, { ...lookup, ...(mode === 'cross-query-project' ? { projectName: 'other' } : { androidApplicationIdentifier: 'other.package' }) }) };
  let code = 'passed', identity = false, providerUnchanged = false;
  try {
    if (mode === 'unscoped-query') {
      const value = await load(android + 'api/graphql/queries/AndroidAppCredentialsQuery.js').AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync(client, '@other/project', { androidApplicationIdentifier: 'other.package', legacyOnly: true });
      identity = value === app;
    } else if (mode === 'provider') {
      const Provider = load(android + 'AndroidCredentialsProvider.js').default;
      const credentials = await new Provider(ctx, options).getRemoteAsync();
      providerUnchanged = credentials.keystore.keystore === secret && credentials.keystore.keystorePassword === secret && credentials.keystore.keyAlias === secret && credentials.keystore.keyPassword === secret;
    } else {
      const Setup = load(android + 'actions/SetUpBuildCredentials.js').SetUpBuildCredentials;
      identity = await new Setup(options).runAsync(ctx) === build;
      if (mode === 'repeat-setup') identity = await new Setup(options).runAsync(ctx) === build && identity;
    }
  } catch (error) { code = codeOf(error); }
  const restored = Object.getOwnPropertyDescriptor(client, 'query');
  console.log(JSON.stringify({ code, identity, providerUnchanged, queryCalls, promiseCalls, mutationCalls, ioCalls,
    queryRestored: restored.value === queryDescriptor.value && restored.writable === queryDescriptor.writable && restored.configurable === queryDescriptor.configurable && restored.enumerable === queryDescriptor.enumerable }));
})().catch(() => { console.log(JSON.stringify({ code: 'HARNESS_FAILED', ioCalls })); process.exitCode = 1; });
`;

function scenario(mode: string) {
  const result = execute(["-e", harness, mode, guard]);
  expect(result.code, result.output).toBe(0);
  const report = JSON.parse(result.output) as { code: string; ioCalls: number; queryCalls?: number; promiseCalls?: number;
    mutationCalls?: number; queryRestored?: boolean; identity?: boolean; providerUnchanged?: boolean; locked?: boolean };
  expect(report.ioCalls).toBe(0);
  return report;
}

describe("fixed EAS source entry", () => {
  it("verifies installed source without installing a guard or invoking CLI/credentials", () => {
    const result = execute([guard]);
    expect(result.code, result.output).toBe(0);
    expect(JSON.parse(result.output)).toEqual({ status: "source-verified", version: "21.5.0", cliExecuted: false, credentialsRead: false });
  });
  it("does not forward build arguments", () => {
    const result = execute([guard, "build", "--platform", "android"]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.output).code).toBe("EAS_ANDROID_CREDENTIAL_GUARD_ARGUMENTS_INVALID");
  });
  it("rejects changed pinned bytes in a disposable CLI copy", () => {
    const directory = temporaryDirectory(), localCli = path.join(directory, "cli");
    const pins = JSON.parse(readFileSync(pinsFile, "utf8")) as { cliRoot: string; files: Record<string, string> };
    for (const file of Object.keys(pins.files)) {
      const destination = path.join(localCli, file);
      mkdirSync(path.dirname(destination), { recursive: true });
      copyFileSync(path.join(pins.cliRoot, file), destination);
    }
    writeFileSync(path.join(localCli, "build/credentials/android/actions/CreateKeystore.js"), "throw new Error('must never execute');\n");
    const localGuard = path.join(directory, "eas-android-existing-credentials.cjs");
    copyFileSync(guard, localGuard);
    writeFileSync(localGuard.replace(/\.cjs$/, ".pins.json"), JSON.stringify({ ...pins, cliRoot: localCli }));
    const result = execute([localGuard], directory);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.output).code).toBe("EAS_ANDROID_CREDENTIAL_SOURCE_MISMATCH");
  });
});

describe("actual installed CJS mutation entry points", () => {
  it.each([
    ["build/credentials/android/actions/CreateKeystore.js", "CreateKeystore.prototype", "runAsync"],
    ["build/credentials/android/actions/CreateKeystore.js", "CreateKeystore.prototype", "provideOrGenerateAsync"],
    ["build/credentials/android/utils/keystore.js", "", "generateRandomKeystoreAsync"],
    ["build/graphql/mutations/KeystoreGenerationUrlMutation.js", "KeystoreGenerationUrlMutation", "createKeystoreGenerationUrlAsync"],
    ["build/credentials/android/api/graphql/mutations/AndroidKeystoreMutation.js", "AndroidKeystoreMutation", "createAndroidKeystoreAsync"],
    ["build/credentials/android/api/graphql/mutations/AndroidKeystoreMutation.js", "AndroidKeystoreMutation", "deleteAndroidKeystoreAsync"],
    ["build/credentials/android/api/graphql/mutations/AndroidAppBuildCredentialsMutation.js", "AndroidAppBuildCredentialsMutation", "createAndroidAppBuildCredentialsAsync"],
    ["build/credentials/android/api/graphql/mutations/AndroidAppBuildCredentialsMutation.js", "AndroidAppBuildCredentialsMutation", "setDefaultAndroidAppBuildCredentialsAsync"],
    ["build/credentials/android/api/graphql/mutations/AndroidAppBuildCredentialsMutation.js", "AndroidAppBuildCredentialsMutation", "setKeystoreAsync"],
    ["build/credentials/android/api/graphql/mutations/AndroidAppCredentialsMutation.js", "AndroidAppCredentialsMutation", "createAndroidAppCredentialsAsync"],
  ])("refuses %s %s.%s before any implementation I/O", (file, selector, method) => {
    expect(scenario(`deny:${file}:${selector}:${method}`)).toMatchObject({ code: "EAS_ANDROID_CREDENTIAL_MUTATION_BLOCKED", locked: true });
  });
  it.each([["too-late", "EAS_ANDROID_CREDENTIAL_GUARD_TOO_LATE"], ["install-twice", "EAS_ANDROID_CREDENTIAL_GUARD_ALREADY_INSTALLED"],
    ["shape-mismatch", "EAS_ANDROID_CREDENTIAL_GUARD_SHAPE_MISMATCH"]])("rejects invalid installation state %s", (mode, code) => {
    expect(scenario(mode).code).toBe(code);
  });
});

describe("actual SetUp/query chain with synthetic responses only", () => {
  it.each(["correct", "colon-sha"])("returns the original existing build object unchanged (%s)", mode => {
    expect(scenario(mode)).toMatchObject({ code: "passed", identity: true, queryCalls: 1, promiseCalls: 1, mutationCalls: 0, queryRestored: true });
  });
  it("leaves the original remote provider credential conversion intact", () => {
    expect(scenario("provider")).toMatchObject({ code: "passed", providerUnchanged: true, queryCalls: 1, promiseCalls: 1, mutationCalls: 0, queryRestored: true });
  });
  it("clears the metadata scope before a subsequent SetUp on the same client", () => {
    expect(scenario("repeat-setup")).toMatchObject({ code: "passed", identity: true, queryCalls: 2, promiseCalls: 2, mutationCalls: 0, queryRestored: true });
  });
  it.each(["missing-app", "multiple-apps", "multiple-defaults", "extra-build", "missing-build", "not-default", "legacy-app", "legacy-build",
    "wrong-app-id", "wrong-build-id", "wrong-keystore-id", "wrong-sha", "missing-sha", "missing-keystore", "wrong-project", "wrong-app-project",
    "wrong-package", "query-error", "null-data", "query-rejects", "changed-after-query"])("rejects %s without new queries or mutation", mode => {
    expect(scenario(mode)).toMatchObject({ code: "EAS_ANDROID_CREDENTIAL_IDENTITY_MISMATCH", queryCalls: 1, promiseCalls: 1, mutationCalls: 0, queryRestored: true });
  });
  it.each(["interactive", "wrong-lookup-project", "wrong-lookup-package", "cross-query-project", "cross-query-package", "named-keystore", "readonly-query", "wrong-operation"])("rejects %s before the query", mode => {
    expect(scenario(mode)).toMatchObject({ code: "EAS_ANDROID_CREDENTIAL_IDENTITY_MISMATCH", queryCalls: 0, promiseCalls: 0, mutationCalls: 0, queryRestored: true });
  });
  it.each(["query-throws", "missing-toPromise"])("restores client.query after %s", mode => {
    expect(scenario(mode)).toMatchObject({ code: "EAS_ANDROID_CREDENTIAL_IDENTITY_MISMATCH", queryCalls: 1, promiseCalls: 0, mutationCalls: 0, queryRestored: true });
  });
  it("does not filter or duplicate queries outside the protected SetUp scope", () => {
    expect(scenario("unscoped-query")).toMatchObject({ code: "passed", identity: true, queryCalls: 1, promiseCalls: 1, mutationCalls: 0, queryRestored: true });
  });
});
