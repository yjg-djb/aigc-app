// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const launcher = path.join(repository, "scripts/eas-android-candidate-build.cjs");
const temporaryRoot = path.join(repository, ".tmp/eas-candidate-build-fixtures");
const directories: string[] = [];
function run(mode: string) {
  mkdirSync(temporaryRoot, { recursive: true });
  const directory = mkdtempSync(path.join(temporaryRoot, "case-")); directories.push(directory);
  const env = Object.fromEntries(["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR"].flatMap(key =>
    process.env[key] === undefined ? [] : [[key, process.env[key]!]]));
  const result = spawnSync(process.execPath, ["-e", harness, mode, launcher], { cwd: directory,
    env: { ...env, HOME: directory, USERPROFILE: directory, TEMP: directory, TMP: directory },
    encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024, windowsHide: true });
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stdout + result.stderr).not.toContain("synthetic-private-canary");
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const report = JSON.parse(result.stdout.trim().split("\n").at(-1)!);
  expect(report.networkCalls).toBe(0); expect(report.processCalls).toBe(0);
  expect(report.cloudBuildExecuted).toBe(false);
  return report;
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    if (path.dirname(path.resolve(directory)) !== temporaryRoot || !path.basename(directory).startsWith("case-")) throw new Error("Unowned cleanup target");
    rmSync(directory, { recursive: true, force: true }); expect(existsSync(directory)).toBe(false);
  }
});

// Actual installed CLI NoVcs, repository tarball/metadata and tar parser run on
// disposable synthetic trees. HTTP/process entry points are tripwires; the CLI
// bin, login context, cloud build and signing operations are never invoked.
const harness = String.raw`
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const { createHash } = require('node:crypto'), mode = process.argv[1], launcher = process.argv[2];
let networkCalls = 0, processCalls = 0, uploads = 0, checks = 0, deniedWrites = 0, authReads = 0, commandCalls = 0, loadedModules = 0;
const denyNetwork = () => { networkCalls++; throw new Error('NETWORK_TEST_TRIPWIRE'); };
for (const module of ['node:http', 'node:https']) for (const key of ['request', 'get']) require(module)[key] = denyNetwork;
for (const key of ['connect', 'createConnection']) require('node:net')[key] = denyNetwork;
require('node:net').Socket.prototype.connect=denyNetwork;
for(const module of ['node:tls','node:http2'])require(module).connect=denyNetwork;
require('node:dgram').createSocket=denyNetwork;
globalThis.fetch = denyNetwork;
globalThis.WebSocket=denyNetwork;
for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) require('node:child_process')[key] = () => {
  processCalls++; throw new Error('PROCESS_TEST_TRIPWIRE');
};
const api = require(launcher), digest = value => createHash('sha256').update(value).digest('hex');
const pins = JSON.parse(fs.readFileSync(launcher.replace('candidate-build.cjs', 'existing-credentials.pins.json')));
const root = fs.realpathSync(pins.cliRoot), source = path.join(process.cwd(), 'source'); fs.mkdirSync(source);
fs.writeFileSync(path.join(source, '.easignore'), 'node_modules\n'); fs.writeFileSync(path.join(source, 'App.tsx'), 'export default 17;\n');
function manifestFor(directory) {
  const files = fs.readdirSync(directory).sort().map(name => { const bytes = fs.readFileSync(path.join(directory, name));
    return { path: name, bytes: bytes.length, sha256: digest(bytes) }; });
  return { schemaVersion: 1, scope: 'main-app-eas-upload-files', cliVersion: '21.5.0', projectId: pins.expected.projectId,
    uploaded: false, sourceAndEasCopyMatchSealedInput: true, profiles: ['development', 'internal-release'], sourceDirectory: directory,
    files, fileCount: files.length, totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    fileListSha256: digest(JSON.stringify(files.map(f => ({bytes:f.bytes,path:f.path,sha256:f.sha256})))) };
}
const manifest = manifestFor(source);
function refuses(operation, code) { assert.throws(operation, error => error.code === code); checks++; }
async function rejects(operation, code) { await assert.rejects(operation, error => error.code === code); checks++; }
const originalLoad = Module._load;
if (['upload-boundary','archive-injection-cleanup'].includes(mode)) Module._load = function(request, parent, main) {
  const resolved = Module._resolveFilename(request, parent, main), exported = originalLoad.apply(this, arguments);
  if (mode === 'upload-boundary' && resolved === path.join(root, 'build/uploads.js')) exported.uploadFileAtPathToGCSAsync = async () => { uploads++; return 'synthetic-upload-result'; };
  if (mode === 'archive-injection-cleanup' && request === 'tar' && parent?.filename === path.join(root,'build/build/utils/repository.js'))
    return new Proxy(exported,{get(target,key,receiver) {
      if(key!=='create')return Reflect.get(target,key,receiver);
      return async (options,...rest)=>{fs.writeFileSync(path.join(options.cwd,'injected-after-copy'),'synthetic-private-canary');return target.create(options,...rest);};
    }});
  return exported;
};
(async () => {
  if (mode === 'steps-mapping' || mode === 'steps-source-drift') {
    const mapping=api.verifyStepFastGlobCompatibility(root), fromSteps=Module.createRequire(mapping.parentFile);
    const fromCli=Module.createRequire(path.join(root,'package.json'));
    if(mode==='steps-source-drift') {
      const originalOpen=fs.openSync,originalRead=fs.readFileSync,originalClose=fs.closeSync,descriptors=new Set(); let corruptPath=mapping.parentFile;
      fs.openSync=function(file,...rest){const fd=originalOpen.call(this,file,...rest);if(path.resolve(String(file))===path.resolve(corruptPath))descriptors.add(fd);return fd;};
      fs.readFileSync=function(file,...rest){const value=originalRead.call(this,file,...rest);if(descriptors.has(file)){const copy=Buffer.from(value);copy[copy.length-1]^=1;return copy;}return value;};
      fs.closeSync=function(fd){descriptors.delete(fd);return originalClose.call(this,fd);};
      for(const file of [mapping.parentFile,path.resolve(path.dirname(mapping.parentFile),'../package.json'),fromCli.resolve('fast-glob/package.json')]) {
        corruptPath=file; refuses(()=>api.verifyStepFastGlobCompatibility(root),'EAS_CANDIDATE_STEPS_DEPENDENCY_MISMATCH');
      }
      corruptPath=''; api.installStepFastGlobCompatibility(root); corruptPath=mapping.parentFile;
      refuses(()=>fromSteps('fast-glob'),'EAS_CANDIDATE_STEPS_DEPENDENCY_MISMATCH');
    } else {
      refuses(()=>fromSteps('fast-glob'),'MODULE_NOT_FOUND');
      api.installStepFastGlobCompatibility(root);
      assert.equal(fromSteps('fast-glob'),fromCli('fast-glob')); checks++;
      refuses(()=>Module.createRequire(path.join(path.dirname(mapping.parentFile),'AnotherContext.js'))('fast-glob'),'MODULE_NOT_FOUND');
      refuses(()=>fromSteps('fast-glob/out/index.js'),'MODULE_NOT_FOUND');
      assert.equal(fromSteps('node:path'),path); checks++;
      assert.equal(fromSteps(mapping.entry),fromCli('fast-glob')); checks++;
    }
  } else if(mode.startsWith('full-build-command-load')) {
    const platform=mode.endsWith('-ios')?'ios':'android';
    const credentials=require(launcher.replace('android-candidate-build.cjs',platform+'-existing-credentials.cjs'));
    credentials[platform==='ios'?'installExistingIosCredentialsGuard':'installExistingAndroidCredentialsGuard']();
    api.installBuildChecks(root,manifest,platform==='ios'?'internal-release':'development',source,null,platform);
    api.installStepFastGlobCompatibility(root);
    const mutation=()=>{deniedWrites++;throw new Error('OFFLINE_WRITE_DENIED');};
    for(const key of ['mkdirSync','mkdir','mkdtempSync','mkdtemp','writeFileSync','writeFile','appendFileSync','appendFile','unlinkSync','unlink','renameSync','rename','rmSync','rm','rmdirSync','rmdir','createWriteStream','copyFile','copyFileSync','symlink','symlinkSync','link','linkSync'])fs[key]=mutation;
    for(const key of ['mkdir','mkdtemp','writeFile','appendFile','unlink','rename','rm','rmdir','copyFile','symlink','link'])require('node:fs/promises')[key]=mutation;
    const readonlyOpen=fs.openSync;fs.openSync=function(file,flags,...rest){if(flags!=='r'&&flags!==0)return mutation();return readonlyOpen.call(this,file,flags,...rest);};
    for(const key of ['readFileSync','readFile','openSync','open','createReadStream']) {
      const original=fs[key];fs[key]=function(file,...args){if(typeof file==='string'&&/[\\/]\.expo(?:-staging|-local)?[\\/]|credentials\.json$|\.keystore$/i.test(file)){
        authReads++;throw new Error('OFFLINE_AUTH_READ_DENIED');}return original.call(this,file,...args);};
    }
    const denyAuth=()=>{authReads++;throw new Error('OFFLINE_AUTH_DENIED');}, denyCommand=()=>{commandCalls++;throw new Error('OFFLINE_COMMAND_DENIED');};
    const protectedLoad=Module._load,observed=new Set();
    Module._load=function(request,parent,main){const value=protectedLoad.apply(this,arguments);let file;
      try{file=Module._resolveFilename(request,parent,main);}catch{return value;}
      if(observed.has(file))return value;observed.add(file);
      if(file===path.join(root,'build/user/SessionManager.js')) for(const [key,d]of Object.entries(Object.getOwnPropertyDescriptors(value.default.prototype)))
        if(key!=='constructor'&&typeof d.value==='function')value.default.prototype[key]=denyAuth;
      if(file.startsWith(path.join(root,'build/user/fetch'))) for(const [key,d]of Object.entries(Object.getOwnPropertyDescriptors(value)))
        if(typeof d.value==='function'&&d.writable)value[key]=denyAuth;
      if(file.includes('commandUtils')&&file.endsWith('LoggedInContextField.js'))for(const item of Object.values(value))if(typeof item==='function')
        for(const [key,d]of Object.entries(Object.getOwnPropertyDescriptors(item.prototype)))if(key!=='constructor'&&typeof d.value==='function')item.prototype[key]=denyAuth;
      const command=Object.getOwnPropertyDescriptor(value,'Command')?.value;
      if(command?.prototype&&file.replaceAll('\\','/').includes('/@oclif/core/')){
        if(typeof command.run==='function')command.run=denyCommand;if(typeof command.prototype.run==='function')command.prototype.run=denyCommand;}
      return value;
    };
    const command=require(path.join(root,'build/commands/build/index.js'));
    assert.equal(typeof command.default,'function');assert.equal(typeof command.default.prototype.runAsync,'function'); checks+=2;
    loadedModules=Object.keys(require.cache).length;assert.ok(loadedModules>1700);checks++;
    assert.equal(authReads,0);assert.equal(commandCalls,0);assert.equal(deniedWrites,1);checks+=3;
  } else if (mode === 'process-arguments') {
    assert.deepEqual(api.checkInvocation([], [], {}), {profile:'development',platform:'android',execute:false}); checks++;
    assert.deepEqual(api.checkInvocation(['--execute','internal-release'], [], {}), {profile:'internal-release',platform:'android',execute:true}); checks++;
    assert.deepEqual(api.checkInvocation(['--check','internal-release','ios'], [], {}), {profile:'internal-release',platform:'ios',execute:false}); checks++;
    for (const args of [['--execute'], ['--execute','production'], ['--execute','development','--local'], ['build'], ['--manifest','elsewhere'], ['--check','ios'], ['--execute','development','ios'], ['--execute','internal-release','all']])
      refuses(() => api.checkInvocation(args, [], {}), 'EAS_CANDIDATE_ARGUMENTS_INVALID');
    for (const key of ['NODE_OPTIONS','NODE_PATH','EXPO_TOKEN','EXPO_PUBLIC_API_BASE_URL','EAS_PROJECT_ROOT','MOBILE_ENV','npm_config_node_options','DEBUG'])
      refuses(() => api.checkInvocation([], [], {[key]:'synthetic-private-canary'}), 'EAS_CANDIDATE_PROCESS_OVERRIDE');
    refuses(() => api.checkInvocation([], ['--require','preload.cjs'], {}), 'EAS_CANDIDATE_PROCESS_OVERRIDE');
    refuses(() => api.checkInvocation([], ['--inspect'], {}), 'EAS_CANDIDATE_PROCESS_OVERRIDE');
  } else if (mode === 'manifest-boundaries') {
    api.checkManifest(manifest); checks++;
    for (const mutate of [m=>m.projectId='other', m=>m.cliVersion='future', m=>m.fileCount++, m=>m.totalBytes++, m=>m.fileListSha256='0'.repeat(64),
      m=>m.files[0].path='../escape', m=>m.files[0].path='/absolute', m=>m.files[0].path='nested/../escape', m=>m.files[0].path='nested\\escape',
      m=>m.files[0].path='node_modules/hidden', m=>m.files[0].path='App.tsx:stream', m=>m.files[0].path='APP.TSX']) {
      const changed = structuredClone(manifest); mutate(changed); refuses(() => api.checkManifest(changed), 'EAS_CANDIDATE_MISMATCH');
    }
  } else if (mode === 'tree-boundaries') {
    api.verifyTree(source, manifest); checks++;
    for (const name of ['credentials.json','.env','.env.local','release.keystore']) {
      fs.writeFileSync(path.join(source,name), 'synthetic-private-canary');
      refuses(() => api.verifyTree(source, manifest), 'EAS_CANDIDATE_EXTRA_PATH'); fs.unlinkSync(path.join(source,name));
    }
    fs.mkdirSync(path.join(source,'empty-extra')); refuses(() => api.verifyTree(source,manifest), 'EAS_CANDIDATE_EXTRA_PATH'); fs.rmdirSync(path.join(source,'empty-extra'));
    fs.writeFileSync(path.join(source,'App.tsx'), 'export default 18;\n'); refuses(() => api.verifyTree(source,manifest), 'EAS_CANDIDATE_FILE_MISMATCH');
    fs.unlinkSync(path.join(source,'App.tsx')); refuses(() => api.verifyTree(source,manifest), 'EAS_CANDIDATE_FILE_MISSING');
  } else if (mode === 'junction-boundaries') {
    const dependency = path.join(process.cwd(),'dependencies'); fs.mkdirSync(dependency); fs.writeFileSync(path.join(dependency,'private'), 'synthetic-private-canary');
    fs.symlinkSync(dependency,path.join(source,'node_modules'),'junction');
    api.verifyTree(source,manifest,dependency); checks++;
    refuses(() => api.verifyTree(source,manifest), 'EAS_CANDIDATE_TREE_LINK');
    refuses(() => api.verifyTree(source,manifest,source), 'EAS_CANDIDATE_DEPENDENCY_LINK');
    fs.symlinkSync(dependency,path.join(source,'linked-source'),'junction');
    refuses(() => api.verifyTree(source,manifest,dependency), 'EAS_CANDIDATE_TREE_LINK'); fs.unlinkSync(path.join(source,'linked-source'));
    const linkedRoot = path.join(process.cwd(),'linked-root'); fs.symlinkSync(source,linkedRoot,'junction');
    refuses(() => api.verifyTree(linkedRoot,manifest,dependency), 'EAS_CANDIDATE_TREE_LINK');
  } else if (mode === 'binding-context') {
    for (const profile of ['development','internal-release']) {
      const exp = {owner:'ido_pp',slug:'ai-personalization-mobile',extra:{eas:{projectId:pins.expected.projectId},publicRuntime:{environment:'staging',developmentClientEnabled:profile==='development'}},
        android:{package:pins.expected.androidApplicationIdentifier},ios:{bundleIdentifier:pins.expected.androidApplicationIdentifier},scheme:'fcztcx',newArchEnabled:true,updates:{enabled:false}};
      const ctx = {exp,env:api.publicEnvironment(profile),platform:'android',projectId:pins.expected.projectId,accountName:'ido_pp',projectName:exp.slug,
        buildProfileName:profile,nonInteractive:true,workflow:'managed',localBuildOptions:{},projectDir:source,easJsonCliConfig:{appVersionSource:'remote'},
        buildProfile:{distribution:'internal',autoIncrement:true,developmentClient:profile==='development',credentialsSource:'remote',env:api.publicEnvironment(profile)}};
      api.checkContext(ctx,profile,source); checks++;
      for (const mutate of [c=>c.platform='ios',c=>c.projectId='other',c=>c.nonInteractive=false,c=>c.buildProfileName='other',c=>c.buildProfile.credentialsSource='local',
        c=>c.buildProfile.withoutCredentials=true,c=>c.buildProfile.keystoreName='other',c=>c.localBuildOptions.localBuildMode='local-build-plugin',c=>c.isVerboseLoggingEnabled=true]) {
        const bad=structuredClone(ctx); mutate(bad); refuses(()=>api.checkContext(bad,profile,source),'EAS_CANDIDATE_CONTEXT_MISMATCH');
      }
      for (const mutate of [c=>c.env.EXPO_PUBLIC_API_BASE_URL='https://staging.fcztcx.com/app-api',c=>c.env.EXPO_PUBLIC_OIDC_ISSUER='https://staging.fcztcx.com/auth/realms/ido-staging',
        c=>c.env.EXTRA='synthetic-private-canary',c=>c.exp.extra.eas.projectId='other',c=>c.exp.android.package='com.fcztcx.spike',c=>c.buildProfile.env.MOBILE_ENV='production']) {
        const bad=structuredClone(ctx); mutate(bad); refuses(()=>api.checkContext(bad,profile,source),'EAS_CANDIDATE_BINDING_MISMATCH');
      }
    }
  } else if (mode.startsWith('actual-config-')) {
    const platform=mode.endsWith('-ios')?'ios':'android', profile=mode.slice('actual-config-'.length).replace(/-ios$/,''), fromCli=Module.createRequire(path.join(root,'package.json'));
    const candidateManifest=api.checkManifest(JSON.parse(fs.readFileSync(path.resolve(path.dirname(launcher),'../docs/parallel/2026-09-08/B8-mobile-upload-manifest.json'))));
    api.verifyTree(candidateManifest.sourceDirectory,candidateManifest,candidateManifest.sourceNodeModulesJunction.realTarget); checks++;
    const {EasJsonAccessor,EasJsonUtils}=fromCli('@expo/eas-json');
    const resolved=await EasJsonUtils.getBuildProfileAsync(EasJsonAccessor.fromProjectPath(candidateManifest.sourceDirectory),platform,profile);
    Object.assign(process.env,api.publicEnvironment(profile),{EXPO_NO_DOTENV:'1'});
    const fromSource=Module.createRequire(path.join(candidateManifest.sourceDirectory,'package.json'));
    const fromExpo=Module.createRequire(fromSource.resolve('expo/package.json'));
    const {exp}=fromExpo('@expo/config').getConfig(candidateManifest.sourceDirectory,{skipSDKVersionRequirement:true});
    assert.equal(fromCli('@expo/config').getConfigFilePaths(candidateManifest.sourceDirectory).dynamicConfigPath,path.join(candidateManifest.sourceDirectory,'app.config.mjs')); checks++;
    const ctx={platform,projectId:exp.extra.eas.projectId,accountName:exp.owner,projectName:exp.slug,buildProfileName:profile,
      nonInteractive:true,workflow:'managed',localBuildOptions:{},projectDir:candidateManifest.sourceDirectory,easJsonCliConfig:{appVersionSource:'remote'},
      credentialsCtx:{freezeCredentials:true,refreshAdHocProvisioningProfile:false,appStore:{}},buildProfile:resolved,exp,env:resolved.env};
    api.checkContext(ctx,profile,candidateManifest.sourceDirectory,platform); checks++;
    if(platform==='ios')for(const mutate of [c=>c.buildProfile.simulator=true,c=>c.credentialsCtx.freezeCredentials=false,
      c=>c.credentialsCtx.refreshAdHocProvisioningProfile=true,c=>c.credentialsCtx.appStore.authCtx={},c=>c.buildProfile.enterpriseProvisioning='universal',
      c=>c.buildProfile.scheme='other',c=>c.exp.extra.eas.build={experimental:{ios:{appExtensions:[{}]}}}]){
      const bad=structuredClone(ctx);mutate(bad);refuses(()=>api.checkContext(bad,profile,candidateManifest.sourceDirectory,platform),'EAS_CANDIDATE_CONTEXT_MISMATCH');
    }
    api.verifyTree(candidateManifest.sourceDirectory,candidateManifest,candidateManifest.sourceNodeModulesJunction.realTarget); checks++;
  } else {
    assert.equal(api.verifyCliSources(),root); checks++;
    process.env.EAS_PROJECT_ROOT=source; process.env.EAS_NO_VCS='1';
    api.installBuildChecks(root,manifest,'development',source,null);
    const NoVcs = require(path.join(root,'build/vcs/clients/noVcs.js')).default;
    const client = new NoVcs({cwdOverride:source}), copied=path.join(process.cwd(),'copy');
    await client.makeShallowCopyAsync(copied); api.verifyTree(copied,manifest); checks++;
    const tar = Module.createRequire(path.join(root,'package.json'))('tar');
    const archive=path.join(process.cwd(),'source.tar.gz');
    await tar.create({cwd:copied,file:archive,prefix:'project',gzip:true,portable:true},['.']);
    await api.verifyArchive(archive,manifest,tar); checks++;
    if (mode === 'actual-cli-copy') {
      fs.writeFileSync(path.join(source,'unexpected.env'),'synthetic-private-canary');
      await rejects(()=>client.makeShallowCopyAsync(path.join(process.cwd(),'refused-copy')),'EAS_CANDIDATE_EXTRA_PATH');
      assert.equal(fs.existsSync(path.join(process.cwd(),'refused-copy')),false); checks++;
    } else if (mode === 'archive-directory-format') {
      const withoutTrailingSlash = { list: options => tar.list({ ...options, onentry(entry) {
        if (entry.type === 'Directory') entry.path = entry.path.replace(/\/$/, '');
        options.onentry(entry);
      } }) };
      await api.verifyArchive(archive,manifest,withoutTrailingSlash); checks++;
      const unknownDirectory = { list: options => tar.list({ ...options, onentry(entry) {
        if (entry.type === 'Directory') entry.path = 'project/unexpected';
        options.onentry(entry);
      } }) };
      await rejects(()=>api.verifyArchive(archive,manifest,unknownDirectory),'EAS_CANDIDATE_ARCHIVE_MISMATCH');
    } else if (mode === 'archive-content') {
      fs.writeFileSync(path.join(copied,'injected'),'synthetic-private-canary');
      await tar.create({cwd:copied,file:archive,prefix:'project',gzip:true,portable:true},['.']);
      await rejects(()=>api.verifyArchive(archive,manifest,tar),'EAS_CANDIDATE_ARCHIVE_MISMATCH');
      fs.unlinkSync(path.join(copied,'injected')); fs.writeFileSync(path.join(copied,'App.tsx'),'export default 18;\n');
      await tar.create({cwd:copied,file:archive,prefix:'project',gzip:true,portable:true},['.']);
      await rejects(()=>api.verifyArchive(archive,manifest,tar),'EAS_CANDIDATE_ARCHIVE_MISMATCH');
    } else if (mode === 'copy-injection') {
      // Inject through the real fs.cp implementation between its copy and return.
      const promises=require('node:fs/promises'), cp=promises.cp;
      promises.cp=async function(...args) { await cp.apply(this,args); fs.writeFileSync(path.join(args[1],'injected'),'synthetic-private-canary'); };
      await rejects(()=>client.makeShallowCopyAsync(path.join(process.cwd(),'injected-copy')),'EAS_CANDIDATE_EXTRA_PATH');
    } else if (mode === 'archive-injection-cleanup') {
      const repo=require(path.join(root,'build/build/utils/repository.js'));
      await rejects(()=>repo.makeProjectTarballAsync(client),'EAS_CANDIDATE_ARCHIVE_MISMATCH');
      const temp=require(path.join(root,'build/utils/paths.js')).getTmpDirectory();
      assert.equal(fs.readdirSync(temp).filter(name=>name.endsWith('.tar.gz')||name.endsWith('-shallow-clone')).length,0); checks++;
    } else if (mode === 'upload-boundary') {
      const repo=require(path.join(root,'build/build/utils/repository.js'));
      const result=await repo.makeProjectTarballAsync(client), meta=await repo.makeProjectMetadataFileAsync(result.path);
      const upload=require(path.join(root,'build/uploads.js')).uploadFileAtPathToGCSAsync;
      assert.equal(await upload({},'EAS_BUILD_GCS_PROJECT_SOURCES',result.path),'synthetic-upload-result'); checks++;
      assert.equal(await upload({},'EAS_BUILD_GCS_PROJECT_METADATA',meta.path),'synthetic-upload-result'); checks++;
      fs.appendFileSync(result.path,'drift'); await rejects(()=>upload({},'EAS_BUILD_GCS_PROJECT_SOURCES',result.path),'EAS_CANDIDATE_UPLOAD_MISMATCH');
      await rejects(()=>upload({},'EAS_BUILD_GCS_PROJECT_SOURCES',archive),'EAS_CANDIDATE_UPLOAD_MISMATCH');
      fs.writeFileSync(meta.path,JSON.stringify({archiveContent:['project/injected']}));
      await rejects(()=>upload({},'EAS_BUILD_GCS_PROJECT_METADATA',meta.path),'EAS_CANDIDATE_UPLOAD_MISMATCH');
      fs.writeFileSync(meta.path,'synthetic-private-canary');
      await rejects(()=>upload({},'EAS_BUILD_GCS_PROJECT_METADATA',meta.path),'EAS_CANDIDATE_UPLOAD_MISMATCH');
      await rejects(()=>upload({},'UNREVIEWED_TYPE',archive),'EAS_CANDIDATE_UPLOAD_TYPE_DENIED');
      assert.equal(uploads,2); checks++;
    } else throw new Error('UNKNOWN_MODE');
  }
  console.log(JSON.stringify({mode,checks,networkCalls,processCalls,cloudBuildExecuted:false,uploads,deniedWrites,authReads,commandCalls,loadedModules}));
})().catch(error=>{console.error(error);process.exitCode=1;});
`;

// The actual-config cases verify the historical B8 upload manifest (2026-09-08), whose sourceDirectory is an absolute
// staging folder on the machine that made it. They run where that staged tree and its recorded dependency folder
// exist (both lived in Codex worktrees; a31e is gone) and skip visibly elsewhere, like every suite whose external
// resource is absent.
const b8StagedSource = (() => { try { const m = JSON.parse(readFileSync(path.join(repository, "docs/parallel/2026-09-08/B8-mobile-upload-manifest.json"), "utf8")); return existsSync(m.sourceDirectory) && existsSync(m.sourceNodeModulesJunction.realTarget); } catch { return false; } })();
describe("reviewed Android candidate launcher", () => {
  it("defaults to check and permits only explicit release iOS with no CLI/process overrides", () => { expect(run("process-arguments").checks).toBe(21); });
  it("rejects incomplete, changed and escaping source manifests", () => { expect(run("manifest-boundaries").checks).toBe(13); });
  it("rejects extra secrets, empty paths, changed bytes and missing source files", () => { expect(run("tree-boundaries").checks).toBe(8); });
  it("allows only the exact excluded node_modules junction and rejects source links", () => { expect(run("junction-boundaries").checks).toBe(5); });
  it("fixes both main profiles, project, package, candidate API and issuer before Android context", () => { expect(run("binding-context").checks).toBe(32); });
  it("uses actual fixed CLI shallow copy with pre-copy rejection", () => { expect(run("actual-cli-copy").checks).toBe(5); });
  it("checks actual tar file contents against every manifest byte digest", () => { expect(run("archive-content").checks).toBe(5); });
  it("accepts tar directories without trailing slashes but rejects unknown directories", () => { expect(run("archive-directory-format").checks).toBe(5); });
  it("rejects files injected by the actual copy before the CLI can archive them", () => { expect(run("copy-injection").checks).toBe(4); });
  it("removes the owned original CLI tar and clone when tar creation injects an extra file", () => { expect(run("archive-injection-cleanup").checks).toBe(5); });
  it("checks actual CLI tar and metadata at the upload boundary without invoking uploads", () => { expect(run("upload-boundary").checks).toBe(11); });
  it.skipIf(!b8StagedSource).each(["development", "internal-release"])("accepts the actual B8 %s EAS profile and Expo config in a fresh process", profile => { expect(run(`actual-config-${profile}`).checks).toBe(4); });
  it.skipIf(!b8StagedSource)("accepts the actual iOS release profile and rejects simulator, extension, refresh and Apple-session changes", () => { expect(run("actual-config-internal-release-ios").checks).toBe(11); });
  it("maps only the fixed steps parent and bare request to the existing CLI dependency", () => { expect(run("steps-mapping").checks).toBe(6); });
  it("rejects observed steps source/package and fast-glob package byte drift", () => { expect(run("steps-source-drift").checks).toBe(4); });
  it.each(["full-build-command-load", "full-build-command-load-ios"])("loads %s with all guards and zero cloud/auth/child calls", mode => {
    const result=run(mode);expect(result.checks).toBe(6);expect(result.deniedWrites).toBe(1);expect(result.authReads).toBe(0);expect(result.commandCalls).toBe(0);
  }, 60_000);
});
