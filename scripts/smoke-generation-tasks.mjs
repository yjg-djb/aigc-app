import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const testDir = await mkdtemp(path.join(tmpdir(), "zdy-generation-"));
process.env.SKIP_LOCAL_ENV_FILE = "true";
process.env.LOCAL_DB_PATH = path.join(testDir, "local-db.json");
process.env.NODE_ENV = "development";
process.env.SUPABASE_URL = "";
process.env.SUPABASE_SECRET_KEY = "";
process.env.SUPABASE_SERVICE_ROLE_KEY = "";
process.env.DOUBAO_API_KEY = "";
process.env.OPENAI_API_KEY = "";

try {
  const {
    generateAsset,
    getGenerationAssetStatus,
  } = await import("../server/services/generation.mjs");
  const {
    claimFailedGenerationJob,
    completeGenerationJob,
    createQueuedGenerationJob,
    failGenerationJob,
    publicGenerationJob,
    startQueuedGenerationJob,
  } = await import("../server/services/generation-jobs.mjs");
  const { readLocalDb } = await import("../server/repositories/data.mjs");
  const generationId = crypto.randomUUID();
  const input = { generationKind:"product", sourceImageUrl:"/try-on/products/technical-shell-black.png" };
  await createQueuedGenerationJob({
    id:generationId,
    user_id:"local-demo-user",
    project_id:null,
    mode:"live",
    model:"smoke-image-model",
    prompt:"任务状态验证",
    input,
    created_at:new Date().toISOString(),
  });
  await startQueuedGenerationJob(generationId, "local-demo-user");
  const providerError = Object.assign(new Error("provider timeout"), {
    statusCode:503,
  });
  const failedRecord = await failGenerationJob(
    generationId,
    "local-demo-user",
    providerError,
  );
  const failed = publicGenerationJob(failedRecord);
  if (failed.status !== "failed" || !failed.retryable) {
    throw new Error("失败任务没有进入可重试状态");
  }

  await claimFailedGenerationJob(
    generationId,
    "local-demo-user",
  );
  await completeGenerationJob(generationId, "local-demo-user", {
    mode:"demo",
    model:"demo-fallback",
    prompt:"任务状态验证",
    input,
    image_url:"/try-on/products/technical-shell-black.png",
  });
  const asset = { generationId };
  const status = await getGenerationAssetStatus(
    asset.generationId,
    "local-demo-user",
  );
  let unauthorizedGenerationId = "";
  try {
    await generateAsset({
      title:"越权素材验证",
      productType:"外套",
      sourceImageUrl:"storage://ai-assets/other-user/products/private.png",
      attributes:{},
    }, "product", "local-demo-user");
  } catch (error) {
    if (error.statusCode !== 403) throw error;
    unauthorizedGenerationId = error.generationId || "";
  }
  const unauthorized = await getGenerationAssetStatus(
    unauthorizedGenerationId,
    "local-demo-user",
  );
  const db = await readLocalDb();
  const job = db.generations.find(item => item.id === asset.generationId);

  if (
    status.status !== "completed"
    || job?.status !== "completed"
    || job?.input?.generationKind !== "product"
    || unauthorized.status !== "failed"
    || unauthorized.retryable
    || db.generations.length !== 2
  ) {
    throw new Error("生成任务状态没有完整持久化");
  }

  console.log(JSON.stringify({
    generationId: asset.generationId,
    failedStatus: failed.status,
    status: status.status,
    mode: status.mode,
    storedImage: job.image_url,
    unauthorizedStatus: unauthorized.status,
    unauthorizedRetryable: unauthorized.retryable,
    jobCount: db.generations.length,
  }, null, 2));
} finally {
  await rm(testDir, { recursive: true, force: true });
}
