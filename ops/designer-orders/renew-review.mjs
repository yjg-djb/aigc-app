/** One fixed probe using the existing finite scope. No application startup. */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readApiFrame, applyApiFrame, serverReviewBinding } from '/candidate/api-start.mjs';
import { createPostgresDatabase } from '/app/server/storage/postgres/database.ts';
import { loadAgentSafetyConfiguration } from '/app/server/candidates/agent-safety-configuration.ts';
import { createAgentSafetyProvider } from '/app/server/candidates/agent-safety-provider.ts';
import { createPostgresSafetyReviewJournal } from '/app/server/storage/postgres/agent-safety-review-repository.ts';
import { createAgentSafetyReviewService } from '/app/server/orchestration/agent-safety-review-service.ts';

const probeId = '69717a06-9661-4654-84f0-3d023aa994cd';
const hash = value => createHash('sha256').update(value).digest('hex');
let database, moderationPosts = 0;
try {
  const input = await readApiFrame(process.stdin);
  const environment = JSON.parse(await readFile('/candidate/api-environment.json', 'utf8'));
  applyApiFrame(input, environment);
  const prior = serverReviewBinding(input.accessKeyId);
  if (prior.scopeHash !== '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528') throw Error('REVIEW_SCOPE_CHANGED');
  const acceptanceId = hash(JSON.stringify({scopeHash: prior.scopeHash, probeId}));
  if (acceptanceId !== '1cb20060dda1439d3da31f4f45bf3e55fd2f334d287dfc2538f55262e5e947a8') throw Error('REVIEW_BINDING_CHANGED');
  environment.AGENT_APP_REVIEW_ACCEPTANCE_ID = acceptanceId;
  const config = loadAgentSafetyConfiguration(environment);
  if (config.maxCalls !== 18 || config.scopeHash !== prior.scopeHash) throw Error('REVIEW_SCOPE_CHANGED');
  const bytes = await readFile('/candidate/ai-digital-model-v1.png');
  if (bytes.length !== 1839859 || hash(bytes) !== '079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847') throw Error('REVIEW_INPUT_CHANGED');
  database = createPostgresDatabase({connectionString: environment.DATABASE_URL, maxConnections: 1,
    connectionTimeoutMs: 5000, applicationName: 'ido-session-startup-review'});
  const fetcher = async (url, init) => {
    if (init.method === 'POST' && new URL(url).hostname === 'green-cip.cn-shenzhen.aliyuncs.com'
        && new URLSearchParams(init.body).get('Action') === 'ImageModeration') {
      if (++moderationPosts > 1) throw Error('REVIEW_CALL_LIMIT');
    }
    return fetch(url, {...init, redirect: 'error'});
  };
  const service = createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database), createAgentSafetyProvider(config, fetcher), config);
  const result = await service.probe(probeId, bytes, 'image/png', AbortSignal.timeout(90_000));
  if (result.dataId !== acceptanceId || result.decision !== 'allow') throw Error('REVIEW_NOT_ACCEPTED');
  await service.preflight(AbortSignal.timeout(5000));
  console.log(JSON.stringify({status: 'accepted', acceptanceId, scopeHash: config.scopeHash,
    moderationPosts, modelCalls: 0, budgetReset: false}));
} catch {
  console.log(JSON.stringify({status: 'unconfirmed', moderationPosts, modelCalls: 0, retryAllowed: false}));
  process.exitCode = 1;
} finally {
  if (database) await database.close().catch(() => { process.exitCode = 1; });
}
