/** Run inside the final API image with the public runtime mounted at /fixture.
 * Offline: no provider, database, real credentials, or service startup.
 */
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,chmodSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {applyApiFrame} from '/candidate-start.mjs';
import {validateAgentAppApiEnvironment} from '/app/server/candidates/agent-app-api-configuration.mjs';
import {designerDeploymentEnabled} from '/app/server/candidates/designer-deployment-profile.mjs';
import {loadAgentAppResourceConfiguration} from '/app/server/candidates/agent-app-resource-configuration.ts';
import {loadAgentAppMediaConfiguration} from '/app/server/candidates/agent-app-media-configuration.ts';
import {createAgentMediaService} from '/app/server/orchestration/agent-app-media-service.ts';
const manifest=JSON.parse(readFileSync('/fixture/ai-deployment-manifest.json'));
const template=JSON.parse(readFileSync('/fixture/runtime/linux-runtime-template.json'));
const env=template.compose.services.api.environment;
const bytes=readFileSync('/fixture/release/34bcd68236c945dcaa6c181b1d505867/designer-deployment-contract.json');
const contract=JSON.parse(bytes),sha=createHash('sha256').update(bytes).digest('hex');
assert.equal(contract.sourceCommit,env.APP_RELEASE_SHA);
assert.equal(manifest.apiSourceCommit,env.APP_RELEASE_SHA);
assert.equal(env.DESIGNER_DEPLOYMENT_CONTRACT_SHA256,sha);
assert.deepEqual(template.launchers.find(l=>l.name==='designer-deployment-contract.json'),{name:'designer-deployment-contract.json',bytes:bytes.length,sha256:sha});
writeFileSync(env.DESIGNER_DEPLOYMENT_CONTRACT_PATH,bytes);chmodSync(env.DESIGNER_DEPLOYMENT_CONTRACT_PATH,0o444);
applyApiFrame({databasePassword:'a'.repeat(64),serviceToken:'b'.repeat(64),arkApiKey:'synthetic_1234567890',
  accessKeyId:'LTAIsynthetic12345678',secretAccessKey:'SyntheticSecret12345678'},env);
validateAgentAppApiEnvironment(env);assert.equal(designerDeploymentEnabled(env),true);
assert.throws(()=>designerDeploymentEnabled({...env,APP_RELEASE_SHA:'0'.repeat(40)}));
const config=loadAgentAppResourceConfiguration(env);
const ports={listModels(){throw Error('unexpected fixture IO');}};
assert.throws(()=>createAgentMediaService(ports,{},loadAgentAppMediaConfiguration(env)));
createAgentMediaService(ports,{}, {...loadAgentAppMediaConfiguration(env),timeoutMs:config.timeoutMs});
console.log(JSON.stringify({configuration:'passed',sourceContractManifestMatch:true,oldMismatchRejected:true,
  mediaTimeoutValidated:true,paidCalls:0,source:env.APP_RELEASE_SHA}));
