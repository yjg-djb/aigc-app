"use strict";
// One latest-code Android test build and installation explicitly authorized on 2026-09-27.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const base=require('./eas-android-candidate-build.cjs');
const ios=require('./eas-ios-existing-credentials.cjs'),android=require('./eas-android-existing-credentials.cjs');
const {installSingleBuildGuard}=require('./eas-ios-single-build.cjs');
const repository=path.resolve(__dirname,'..');
const fixed={projectId:'e7b675bc-a14b-4ff1-9f91-4cfaf08562d3',
  manifest:'docs/optimizations/2026-09-27/android-creation-display-v1-upload-manifest.json',manifestSha256:'317b85c978bda8664aa03cb9ada1270bed72473d5bb389dcf959769b682e4109',
  node:'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'};
const check=(ok,code)=>{if(!ok)throw Error(code);};
const canonical=value=>JSON.stringify(value,Object.keys(value).sort());
try{
  const [mode,platform]=process.argv.slice(2);
  check(process.argv.length===4&&['--check','--execute'].includes(mode)&&platform==='android','DEVICE_BUILD_ARGUMENTS');
  check(process.execArgv.length===0&&!Object.keys(process.env).some(key=>/^(NODE_|EXPO_|EAS_|MOBILE_|IDO_|APPLE_|ASC_|FASTLANE_|SPACESHIP_|npm_|pnpm_|DEBUG$)/i.test(key)),'DEVICE_BUILD_PROCESS_OVERRIDE');
  check(path.resolve(fs.realpathSync(process.execPath)).toLowerCase()===path.resolve(fixed.node).toLowerCase()&&process.version==='v24.19.0','DEVICE_BUILD_NODE_CHANGED');
  const bytes=fs.readFileSync(path.join(repository,fixed.manifest));
  check(createHash('sha256').update(bytes).digest('hex')===fixed.manifestSha256,'DEVICE_BUILD_MANIFEST_CHANGED');
  const manifest=base.checkManifest(JSON.parse(bytes));
  const source=path.resolve(manifest.sourceDirectory),deps=fs.realpathSync(path.join(repository,'apps/mobile/node_modules'));
  check(source===path.join(repository,'.tmp/android-creation-display-20260927-v1/source')&&manifest.projectId===fixed.projectId,'DEVICE_BUILD_SOURCE_CHANGED');
  const verifySource=()=>base.verifyTree(source,manifest,deps);verifySource();
  const cliRoot=base.verifyCliSources();ios.verifyInstalledIosCli();base.verifyStepFastGlobCompatibility(cliRoot);
  const env=base.publicEnvironment('internal-release'),eas=JSON.parse(fs.readFileSync(path.join(source,'eas.json')));
  check(canonical(eas.build['internal-release'].env)===canonical(env),'DEVICE_BUILD_ENV_CHANGED');
  check(require(path.join(source,'config/alipay-main-candidate.cjs')).candidateForBuild(env)===null,'DEVICE_BUILD_EXPIRED_CANDIDATE');
  const pkg=JSON.parse(fs.readFileSync(path.join(source,'package.json')));
  check(pkg.expo.autolinking.exclude.includes('@fcztcx/alipay-internal-candidate')&&!fs.existsSync(path.join(source,'modules/alipay')),'DEVICE_BUILD_NATIVE_CANDIDATE_PRESENT');
  if(mode==='--check')console.log(JSON.stringify({status:'offline-source-verified',platform,sourceCommit:manifest.sourceCommit,files:manifest.fileCount,bytes:manifest.totalBytes,uploaded:false}));
  else{
    const receipts=path.join(repository,'.tmp/android-creation-display-20260927-v1');
    installSingleBuildGuard(cliRoot,{projectId:fixed.projectId,platform,manifestSha256:fixed.manifestSha256,
      attemptFile:path.join(receipts,platform+'-attempt.json'),receiptFile:path.join(receipts,platform+'-receipt.json'),verifySource});
    const guard=platform==='ios'?ios.installExistingIosCredentialsGuard():android.installExistingAndroidCredentialsGuard();
    base.installBuildChecks(cliRoot,manifest,'internal-release',source,deps,platform);
    base.installStepFastGlobCompatibility(cliRoot);
    Object.assign(process.env,env,{EAS_NO_VCS:'1',EAS_PROJECT_ROOT:source,EXPO_NO_DOTENV:'1',CI:'1'});
    process.chdir(source);
    process.argv=[process.execPath,guard.cliEntry,'build','--platform',platform,'--profile','internal-release','--non-interactive','--freeze-credentials','--no-wait'];
    require(guard.cliEntry);
  }
}catch(error){console.error(JSON.stringify({status:'refused',code:error?.code||error?.message||'DEVICE_BUILD_FAILED'}));process.exitCode=1;}
