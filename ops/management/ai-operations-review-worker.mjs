/** Isolated one-shot provider worker. Never opens a database or starts an HTTP host.
 * The supervisor must verify the journal reservation and persist dispatch BEFORE
 * invoking this process. Only the two review credentials arrive on private stdin.
 */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const REVIEW = Object.freeze({
  dataId: '201cd4a072739528953e02fdb8f06a20650dc28aff6f0918bc5eb1e81f2672de',
  scopeHash: '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528',
  sha256: '079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847',
  byteLength: 1839859,
  policyVersion: 'ali-green-baseline-none-v1',
});
const fail = () => Error('AI_ACTIVATION_REVIEW_WORKER_REFUSED');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export async function readReviewCredentials(input) {
  const chunks=[];let size=0;
  const timer=setTimeout(()=>input.destroy(fail()),5000);
  try {
    for await(const chunk of input){
      const bytes=Buffer.from(chunk);size+=bytes.length;
      chunks.push(bytes);if(size>2048)throw fail();
    }
    const raw=Buffer.concat(chunks);
    try {
      const value=JSON.parse(raw.toString('utf8'));
      if(!value || Object.keys(value).sort().join(',')!=='accessKeyId,secretAccessKey'
        || typeof value.accessKeyId!=='string' || !/^LTAI[A-Za-z0-9]{4,124}$/u.test(value.accessKeyId)
        || typeof value.secretAccessKey!=='string' || !/^[\x21-\x7e]{16,256}$/u.test(value.secretAccessKey))throw fail();
      return value;
    } finally { raw.fill(0); }
  } finally { clearTimeout(timer);for(const bytes of chunks)bytes.fill(0); }
}

export async function runReviewWorker(input, image, createProvider, loadConfiguration, fetcher=fetch) {
  if(!Buffer.isBuffer(image) || image.length!==REVIEW.byteLength || hash(image)!==REVIEW.sha256)throw fail();
  const secret=await readReviewCredentials(input);
  const environment={AGENT_APP_REVIEW_MODE:'aliyun-green',AGENT_APP_REVIEW_REGION:'cn-shenzhen',
    AGENT_APP_REVIEW_SERVICE:'baselineCheck',AGENT_APP_REVIEW_POLICY_VERSION:REVIEW.policyVersion,
    AGENT_APP_REVIEW_APPROVAL_REF:'user-20260910-green-server-18',AGENT_APP_REVIEW_ACCEPTANCE_ID:REVIEW.dataId,
    AGENT_APP_REVIEW_MAX_CALLS:'1',AGENT_APP_REVIEW_TIMEOUT_MS:'30000',
    AGENT_APP_REVIEW_SECRET_ID:secret.accessKeyId,AGENT_APP_REVIEW_SECRET_KEY:secret.secretAccessKey};
  // The old approvalRef remains part of the provider identity; it does NOT grant
  // permission to run this worker. The new supervisor intent owns authorization.
  let moderationPosts=0,stage=0;
  try {
    const config=loadConfiguration(environment);
    if(config.scopeHash!==REVIEW.scopeHash)throw fail();
    const guardedFetch=async(url,init)=>{
      const target=new URL(url),action=new URLSearchParams(typeof init?.body==='string'?init.body:'').get('Action');
      if(target.protocol!=='https:' || target.username || target.password || target.port || target.hash)throw fail();
      const rpc=init?.method==='POST' && target.href==='https://green-cip.cn-shenzhen.aliyuncs.com/';
      if(stage===0 && rpc && action==='DescribeUploadToken')stage=1;
      else if(stage===1 && init?.method==='PUT' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.oss-cn-shenzhen\.aliyuncs\.com$/u.test(target.hostname)
        && Buffer.isBuffer(init.body) && hash(init.body)===REVIEW.sha256)stage=2;
      else if(stage===2 && rpc && action==='ImageModeration'){stage=3;moderationPosts++;}
      else throw fail();
      return fetcher(url,{...init,redirect:'error'});
    };
    const provider=createProvider(config,guardedFetch);
    if(provider.scopeHash!==REVIEW.scopeHash || provider.policyVersion!==REVIEW.policyVersion)throw fail();
    const result=await provider.review(REVIEW.dataId,image,AbortSignal.timeout(45000));
    if(moderationPosts!==1 || !['allow','review','block'].includes(result.decision)
      || result.sha256!==REVIEW.sha256 || result.policyVersion!==REVIEW.policyVersion
      || typeof result.reviewId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(result.reviewId))throw fail();
    return {dataId:REVIEW.dataId,scopeHash:REVIEW.scopeHash,moderationPosts,
      decision:result.decision,sha256:result.sha256,reviewId:result.reviewId,policyVersion:result.policyVersion};
  } finally {
    secret.accessKeyId='';secret.secretAccessKey='';
    delete environment.AGENT_APP_REVIEW_SECRET_ID;delete environment.AGENT_APP_REVIEW_SECRET_KEY;
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    if(process.argv.length!==2)throw fail();
    const {createAgentSafetyProvider}=await import('/app/server/candidates/agent-safety-provider.ts');
    const {loadAgentSafetyConfiguration}=await import('/app/server/candidates/agent-safety-configuration.ts');
    const image=await readFile('/candidate/ai-digital-model-v1.png');
    console.log(JSON.stringify(await runReviewWorker(process.stdin,image,createAgentSafetyProvider,loadAgentSafetyConfiguration)));
  } catch {
    console.log(JSON.stringify({status:'unconfirmed',retryAllowed:false}));process.exitCode=1;
  } finally { process.stdin.destroy(); }
}
