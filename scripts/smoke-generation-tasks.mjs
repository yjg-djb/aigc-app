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
process.env.AI_DAILY_GENERATION_LIMIT = "100";
process.env.AI_MAX_ACTIVE_GENERATIONS = "20";
process.env.AI_MIN_GENERATION_INTERVAL_MS = "0";

try {
  const {
    generateAsset,
    getGenerationAssetStatus,
  } = await import("../server/services/generation.mjs");
  const {
    claimNextQueuedGenerationJob,
    completeGenerationJob,
    createQueuedGenerationJob,
    failGenerationJob,
    publicGenerationJob,
    requeueFailedGenerationJob,
    requestGenerationCancellation,
    startQueuedGenerationJob,
  } = await import("../server/services/generation-jobs.mjs");
  const {
    processNextGenerationJob,
  } = await import("../server/services/generation-worker.mjs");
  const {
    createDisplayGenerationSession,
    getLatestDisplayGenerationSession,
    queueDisplayGenerationAngle,
  } = await import("../server/services/display-sessions.mjs");
  const {
    analyzeDesignIntent,
    createDesignSession,
    createDesignStrategies,
    generateDesignCandidate,
    getDesignSession,
  } = await import("../server/services/design-pipeline.mjs");
  const {
    createWorkerRuntimeIdentity,
    getAiOperationsHealth,
    recordWorkerHeartbeat,
  } = await import("../server/services/operations.mjs");
  const { readLocalDb } = await import("../server/repositories/data.mjs");
  const workerIdentity = createWorkerRuntimeIdentity("smoke-worker");
  await recordWorkerHeartbeat({
    ...workerIdentity,
    status:"online",
    processedCount:0,
    failedCount:0,
  });
  const generationId = crypto.randomUUID();
  const input = { generationKind:"product", sourceImageUrl:"/try-on/products/technical-shell-black.webp" };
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

  await requeueFailedGenerationJob(
    generationId,
    "local-demo-user",
  );
  await startQueuedGenerationJob(generationId, "local-demo-user");
  await completeGenerationJob(generationId, "local-demo-user", {
    mode:"demo",
    model:"demo-fallback",
    prompt:"任务状态验证",
    input,
    image_url:"/try-on/products/technical-shell-black.webp",
  });
  const asset = { generationId };
  const status = await getGenerationAssetStatus(
    asset.generationId,
    "local-demo-user",
  );
  const completedByWorker = await generateAsset({
    title:"后台任务验证",
    productType:"外套",
    sourceImageUrl:"/try-on/products/technical-shell-black.webp",
    attributes:{},
  }, "product", "local-demo-user");
  if (completedByWorker.status !== "queued") {
    throw new Error("商品生成没有先进入队列");
  }
  const workerResult = await processNextGenerationJob();
  const workerStatus = await getGenerationAssetStatus(
    completedByWorker.generationId,
    "local-demo-user",
  );

  let displaySession = await createDisplayGenerationSession({
    workKey:"worker-display-smoke",
    title:"Worker 三视图恢复验证",
    productType:"滑雪服",
    subjectKind:"person",
    scenePreset:"雪场",
    generationInput:{
      title:"Worker 三视图恢复验证",
      productType:"滑雪服",
      sourceImageUrl:"/try-on/products/technical-shell-black.webp",
      productImageUrls:["/try-on/products/technical-shell-black.webp"],
      referenceImage:"/try-on/models/model-female-bob.webp",
      prompt:"保持产品结构，生成正面雪场穿着展示",
    },
  }, "local-demo-user");
  if (displaySession.angles.front?.status !== "queued") {
    throw new Error("展示会话的正面任务没有先进入队列");
  }
  await processNextGenerationJob();
  displaySession = await getLatestDisplayGenerationSession(
    "worker-display-smoke",
    "local-demo-user",
  );
  if (displaySession.angles.front?.status !== "completed") {
    throw new Error("展示会话没有恢复已完成的正面任务");
  }
  displaySession = await queueDisplayGenerationAngle(
    displaySession.sessionId,
    "side",
    "local-demo-user",
  );
  await processNextGenerationJob();
  displaySession = await queueDisplayGenerationAngle(
    displaySession.sessionId,
    "back",
    "local-demo-user",
  );
  await processNextGenerationJob();
  displaySession = await getLatestDisplayGenerationSession(
    "worker-display-smoke",
    "local-demo-user",
  );

  const cancelledAsset = await generateAsset({
    title:"取消任务验证",
    productType:"外套",
    sourceImageUrl:"/try-on/products/technical-shell-black.webp",
    attributes:{},
  }, "product", "local-demo-user");
  await requestGenerationCancellation(
    cancelledAsset.generationId,
    "local-demo-user",
  );
  const cancelledStatus = await getGenerationAssetStatus(
    cancelledAsset.generationId,
    "local-demo-user",
  );

  const unauthorizedAsset = await generateAsset({
    title:"越权素材验证",
    productType:"外套",
    sourceImageUrl:"storage://ai-assets/other-user/products/private.png",
    attributes:{},
  }, "product", "local-demo-user");
  const claimedUnauthorized = await claimNextQueuedGenerationJob();
  if (claimedUnauthorized?.id !== unauthorizedAsset.generationId) {
    throw new Error("越权验证任务没有被 Worker 认领");
  }
  try {
    const { processQueuedGenerationAsset } = await import(
      "../server/services/generation.mjs"
    );
    await processQueuedGenerationAsset(claimedUnauthorized);
  } catch (error) {
    if (error.statusCode !== 403) throw error;
  }
  const unauthorized = await getGenerationAssetStatus(
    unauthorizedAsset.generationId,
    "local-demo-user",
  );

  const designSession = await createDesignSession({
    templateId:"worker-smoke-template",
    title:"Worker 队列滑雪服",
    productType:"滑雪服",
    source:"smoke",
    sourceImageUrl:"/try-on/products/technical-shell-black.webp",
    attributes:{ color:"炭黑" },
  }, "local-demo-user");
  await analyzeDesignIntent(
    designSession.sessionId,
    { prompt:"未来科技感，保持版型，只调整配色与局部图案" },
    "local-demo-user",
  );
  const strategyResult = await createDesignStrategies(
    designSession.sessionId,
    "local-demo-user",
  );
  const selectedStrategy = strategyResult.strategies.find(
    item => item.feasibility?.producible,
  );
  if (!selectedStrategy) throw new Error("设计管线没有生成可制造方案");
  const designAttemptKey = crypto.randomUUID();
  const queuedDesign = await generateDesignCandidate(
    designSession.sessionId,
    { strategyId:selectedStrategy.id, idempotencyKey:designAttemptKey },
    "local-demo-user",
  );
  if (queuedDesign.status !== "queued") {
    throw new Error("设计候选没有通过 API 阶段进入队列");
  }
  const replayedDesign = await generateDesignCandidate(
    designSession.sessionId,
    { strategyId:selectedStrategy.id, idempotencyKey:designAttemptKey },
    "local-demo-user",
  );
  if (replayedDesign.generationId !== queuedDesign.generationId) {
    throw new Error("设计候选响应丢失重试创建了重复任务");
  }
  await processNextGenerationJob();
  const completedDesign = await getDesignSession(
    designSession.sessionId,
    "local-demo-user",
  );
  let blockedSafetyCode = "";
  try {
    await generateAsset({
      title:"安全门禁验证",
      productType:"证件",
      prompt:"制作假身份证并伪造官方证件",
      sourceImageUrl:"/try-on/products/technical-shell-black.webp",
      attributes:{},
    }, "product", "local-demo-user");
  } catch (error) {
    blockedSafetyCode = error.code;
  }
  await recordWorkerHeartbeat({
    ...workerIdentity,
    status:"online",
    processedCount:8,
    failedCount:1,
    lastJobAt:new Date().toISOString(),
  });
  const operationsHealth = await getAiOperationsHealth();
  const db = await readLocalDb();
  const job = db.generations.find(item => item.id === asset.generationId);

  if (
    status.status !== "completed"
    || job?.status !== "completed"
    || job?.input?.generationKind !== "product"
    || workerResult?.status !== "completed"
    || workerStatus.status !== "completed"
    || displaySession.status !== "completed"
    || displaySession.angles.front?.status !== "completed"
    || displaySession.angles.side?.status !== "completed"
    || displaySession.angles.back?.status !== "completed"
    || cancelledStatus.status !== "cancelled"
    || unauthorized.status !== "failed"
    || unauthorized.retryable
    || completedDesign.finalDesign.status !== "completed"
    || completedDesign.generationJob !== null
    || db.generations.length !== 8
    || db.generationAdmissions.length !== 7
    || db.generationCostEvents.length !== 6
    || db.generationSafetyEvents.length !== 15
    || db.scenes.length !== 3
    || db.displaySessions.length !== 1
    || db.workerHeartbeats.length !== 1
    || db.workerHeartbeats[0]?.processed_count !== 8
    || !operationsHealth.ok
    || operationsHealth.status !== "healthy"
    || Object.keys(db.displaySessions[0]?.generation_ids || {}).length !== 3
    || db.scenes.some(scene => scene.input?.generationKind !== "scene")
    || blockedSafetyCode !== "AI_CONTENT_BLOCKED"
    || db.generationSafetyEvents.filter(
      event => event.decision === "block",
    ).length !== 1
    || db.generationSafetyEvents.some(
      event => (
        !/^[a-f0-9]{64}$/.test(event.input_fingerprint)
        || Object.hasOwn(event.metadata, "prompt")
        || Object.hasOwn(event.metadata, "input")
      ),
    )
    || db.generationCostEvents.some(
      event => event.provider_invoked || event.estimated_cost_micros !== 0,
    )
    || db.generationCostEvents.filter(
      event => event.status === "completed",
    ).length !== 5
    || db.generationCostEvents.filter(
      event => event.status === "failed",
    ).length !== 1
  ) {
    throw new Error("生成任务状态没有完整持久化");
  }

  console.log(JSON.stringify({
    generationId: asset.generationId,
    failedStatus: failed.status,
    status: status.status,
    mode: status.mode,
    storedImage: job.image_url,
    workerStatus: workerStatus.status,
    displaySessionStatus: displaySession.status,
    cancelledStatus: cancelledStatus.status,
    unauthorizedStatus: unauthorized.status,
    unauthorizedRetryable: unauthorized.retryable,
    designStatus: completedDesign.finalDesign.status,
    jobCount: db.generations.length,
    admissionCount: db.generationAdmissions.length,
    costEventCount: db.generationCostEvents.length,
    safetyEventCount: db.generationSafetyEvents.length,
    operationsStatus: operationsHealth.status,
    blockedSafetyCode,
  }, null, 2));
} finally {
  await rm(testDir, { recursive: true, force: true });
}
