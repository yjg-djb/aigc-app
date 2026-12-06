import { createCreativeMaterialRoutes } from "../api/routes/creative-material-routes.ts";
import type { createCreativeMaterialService } from "../orchestration/creative-material-service.ts";
import { createPostgresPlatformSupervisionRepository } from "../storage/postgres/platform-supervision-repository.ts";
import type { IncomingMessage } from "node:http";
import type { Database } from "../core/database.ts";
import type { AgentAppPolicy, AppAgentKind } from "../context/agent-app-task.ts";
import type { AgentSubmissionLookupPort, AgentSubmissionPort } from "../context/creative-agent-submission.ts";
import type { AgentPrivateArtifactPort, AgentPrivateReviewPort } from "../context/creative-agent-private-result.ts";
import type { DisplayAgentPort, DisplayAgentIntent } from "../context/display-agent-submission.ts";
import type { DisplayAgentResultPort, DisplayResultArtifactPort } from "../context/display-agent-result.ts";
import type { DisplayDesignAssetIssuer, DisplayModelResolver } from "../context/display-agent-preparation.ts";
import type { PrivateResultStore } from "../context/ai-private-result.ts";
import type { PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import { agentAppError } from "../context/agent-app-task.ts";
import { createPostgresAgentAppTaskRepository } from "../storage/postgres/agent-app-task-repository.ts";
import { createPostgresAgentAppTerminationRepository } from "../storage/postgres/agent-app-termination-repository.ts";
import { rejectUndispatchedDesignerInput } from "../storage/postgres/designer-input-termination-repository.ts";
import { createPostgresOutputReviewRepository } from "../storage/postgres/agent-output-review-repository.ts";
import { createPostgresAgentAppFailureRepository } from "../storage/postgres/agent-app-failure-repository.ts";
import { failedAgentTask } from "../context/agent-app-failure.ts";
import { createPostgresAiGenerationRepository } from "../storage/postgres/ai-generation-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../storage/postgres/creative-agent-submission-repository.ts";
import { createPostgresAgentPrivateReceiptRepository } from "../storage/postgres/creative-agent-private-result-repository.ts";
import { createPostgresPrivatePublicationRepository } from "../storage/postgres/ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "../storage/postgres/ai-private-result-repository.ts";
import { createPostgresConfirmedDesignRepository } from "../storage/postgres/confirmed-design-repository.ts";
import { createPostgresDisplayPreparationRepository } from "../storage/postgres/confirmed-design-display-repository.ts";
import { createPostgresDisplaySubmissionRepository } from "../storage/postgres/display-agent-submission-repository.ts";
import { createPostgresDisplayResultRepository } from "../storage/postgres/display-agent-result-repository.ts";
import {withAgentExecutionLease} from "./agent-execution-lease.ts";
import { createPostgresPrivateCleanupRepository } from "../storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresDisplayCleanupRepository } from "../storage/postgres/display-agent-cleanup-repository.ts";
import { createCreativeAgentSubmissionService } from "../orchestration/creative-agent-submission-service.ts";
import { createCreativeAgentSubmissionReconciliationService } from "../orchestration/creative-agent-submission-reconciliation-service.ts";
import { createCreativeAgentPrivateResultService } from "../orchestration/creative-agent-private-result-service.ts";
import { createCreativeAgentDesignIngestionService } from "../orchestration/creative-agent-design-ingestion-service.ts";
import { createDisplayAgentSubmissionService } from "../orchestration/display-agent-submission-service.ts";
import { createDisplayAgentPreparationService } from "../orchestration/display-agent-preparation-service.ts";
import type { createDisplayVehicleReferenceService } from "../orchestration/display-vehicle-reference-service.ts";
import type { createDisplayVehicleCatalog } from "../orchestration/display-vehicle-catalog.ts";
import { createDisplayVehicleRoutes } from "../api/routes/display-vehicle-routes.ts";
import { createDisplayAgentResultService } from "../orchestration/display-agent-result-service.ts";
import { createDisplayResultAccessService } from "../orchestration/display-agent-result-access.ts";
import { createPrivatePublicationService } from "../orchestration/ai-private-publication-service.ts";
import { createPrivateResultService } from "../orchestration/ai-private-result-service.ts";
import { createPrivateCleanupService } from "../orchestration/ai-private-cleanup-service.ts";
import type { AgentProgressLanes } from "../context/agent-app-progress.ts";
import { createAgentAppProgressService } from "../orchestration/agent-app-progress-service.ts";
import { createAgentAppProgressRoutes } from "../api/routes/agent-app-progress-routes.ts";
import { createAgentAppTaskService } from "../orchestration/agent-app-task-service.ts";
import { createAgentAppTaskWorker } from "../orchestration/agent-app-task-worker.ts";
import { createAgentAppCandidateRoutes } from "../api/routes/agent-app-candidate-routes.ts";
import { createPrivateResultCandidateRoutes } from "../api/routes/ai-private-result-candidate-routes.ts";
import type { AgentMediaAccess } from "../context/agent-app-media.ts";
import { createAgentMediaRoutes } from "../api/routes/agent-app-media-routes.ts";
import { createAgentAppDraftRoutes } from "../api/routes/agent-app-draft-routes.ts";
import { createPostgresAgentAppDraftRepository } from "../storage/postgres/agent-app-draft-repository.ts";
import { createAgentAppDraftService } from "../orchestration/agent-app-draft-service.ts";
import { createDesignerSessionService, type DesignerRuntimeOptions } from "../candidates/designer-session-service.ts";
import { createDesignerSessionRoutes } from "../api/routes/designer-session-routes.ts";
import { createTryOnRoutes } from "../api/routes/try-on-routes.ts";
import type { DisplaySourceProof, TryOnSourceRepository } from "../context/display-try-on.ts";
import type { createTryOnPersonMediaService } from "../orchestration/try-on-person-media-service.ts";
import type { createTryOnMediaService } from "../orchestration/try-on-media-service.ts";
import type { createTryOnSourceGrantService } from "../orchestration/try-on-source-grant-service.ts";
import { createTryOnPreparationService } from "../orchestration/display-try-on-preparation-service.ts";
import type { createDesignerReferenceService } from "../orchestration/designer-reference-service.ts";
import { createDesignerReferenceRoutes } from "../api/routes/designer-reference-routes.ts";
import { restoreAgentSubmissionInput } from "../context/creative-agent-submission.ts";
import { createPostgresWearableSubmissionRepository } from "../storage/postgres/wearable-submission-repository.ts";
import { createPostgresWearableAdmissionRepository } from "../storage/postgres/wearable-admission-repository.ts";
import { readWearableTaskSource } from "../storage/postgres/wearable-task-source.ts";
import { createWearableSubmissionService } from "../orchestration/wearable-submission-service.ts";
import { createWearableTaskService } from "../orchestration/wearable-task-service.ts";
import type { createWearablePreparationService } from "../orchestration/wearable-preparation-service.ts";
import { createWearableSourceRoutes, type WearableSourceRouteServices } from "../api/routes/wearable-source-routes.ts";
import { createWearableMediaRoutes, type WearableGrantReader } from "../api/routes/wearable-media-routes.ts";
import { createWearableTaskRoutes } from "../api/routes/wearable-task-routes.ts";
import { createWearableDraftRoutes } from "../api/routes/wearable-draft-routes.ts";
import { createWearableDraftService } from "../orchestration/wearable-draft-service.ts";
import { captureWearableIntent, type WearableIntent } from "../context/wearable-display.ts";
import { captureVehicleProductIntent } from "../context/vehicle-product-display.ts";
import { createPostgresVehicleProductSubmissionRepository } from "../storage/postgres/vehicle-product-submission-repository.ts";
import { createPostgresVehicleProductAdmissionRepository } from "../storage/postgres/vehicle-product-admission-repository.ts";
import { readVehicleProductTaskSource } from "../storage/postgres/vehicle-product-task-source.ts";
import { createVehicleProductSubmissionService } from "../orchestration/vehicle-product-submission-service.ts";
import { createVehicleProductTaskService } from "../orchestration/vehicle-product-task-service.ts";
import { createVehicleProductDraftService } from "../orchestration/vehicle-product-draft-service.ts";
import type { createVehicleProductPreparationService } from "../orchestration/vehicle-product-preparation-service.ts";
import { createVehicleProductSourceRoutes, type VehicleProductSourceServices } from "../api/routes/vehicle-product-source-routes.ts";
import { createVehicleProductMediaRoutes } from "../api/routes/vehicle-product-media-routes.ts";
import { createVehicleProductTaskRoutes } from "../api/routes/vehicle-product-task-routes.ts";
import { createVehicleProductDraftRoutes } from "../api/routes/vehicle-product-draft-routes.ts";

import { createAgentDeliveryTiming, type AgentDeliveryTimingSink } from "../orchestration/agent-delivery-timing.ts";
import type { AgentConfirmationTimingSink } from "../orchestration/agent-confirmation-timing.ts";
import type { AgentAppExecutionLane } from "../orchestration/agent-app-task-worker.ts";

import { createConfirmedDisplaySourcePreflight, createDisplaySourcePreflight } from "../orchestration/display-source-preflight.ts";

export interface AgentAppRuntimeOptions {
  readonly materials?: ReturnType<typeof createCreativeMaterialService>;
  readonly timingSink?: AgentDeliveryTimingSink;
  readonly confirmationTimingSink?: AgentConfirmationTimingSink;
  readonly progress?: AgentProgressLanes;
  readonly operationsEnabled?: boolean;
  readonly outputReviewResolutionEnabled?: boolean;
  readonly tryOnV2Enabled?: boolean;
  readonly database: Database; readonly workerId: string; readonly policies: Readonly<Record<AppAgentKind, AgentAppPolicy>>;
  readonly creative: AgentSubmissionPort & AgentSubmissionLookupPort; readonly creativeArtifacts: AgentPrivateArtifactPort;
  readonly display: DisplayAgentPort & DisplayAgentResultPort & { preflightWearableDisplay?(): Promise<void>; preflightVehicleProduct?(): Promise<void> }; readonly displayArtifacts: DisplayResultArtifactPort;
  readonly review: AgentPrivateReviewPort; readonly storage: PrivateResultStore & PrivateObjectCleaner;
  readonly issuer: DisplayDesignAssetIssuer; readonly models: DisplayModelResolver;
  readonly vehicles?: ReturnType<typeof createDisplayVehicleReferenceService>;
  readonly vehicleCatalog?: ReturnType<typeof createDisplayVehicleCatalog>;
  readonly media?: AgentMediaAccess;
  readonly designer?: DesignerRuntimeOptions;
  readonly designerReferences?: ReturnType<typeof createDesignerReferenceService>;
  readonly tryOn?: {
    readonly sources: TryOnSourceRepository;
    readonly media: ReturnType<typeof createTryOnMediaService>;
    readonly personal: ReturnType<typeof createTryOnPersonMediaService>;
    readonly sourceGrants: Pick<ReturnType<typeof createTryOnSourceGrantService>, "readGrant">;
  };
  /** Only supply after schema, retention, provider and release readiness have been verified. */
  readonly wearable?: {
    verifySources(user: string, intent: WearableIntent): Promise<readonly DisplaySourceProof[]>;
    readonly preparation: ReturnType<typeof createWearablePreparationService>;
    readonly sources: WearableSourceRouteServices;
    readonly grants: WearableGrantReader;
    pruneGrants(): Promise<number>;
  };
  /** Candidate only: opt in after schema, retention and provider gates are verified. */
  readonly vehicleProduct?: {
    readonly preparation: ReturnType<typeof createVehicleProductPreparationService>;
    readonly sources: VehicleProductSourceServices;
    readonly grants: WearableGrantReader;
    pruneGrants(): Promise<number>;
  };
  readonly pruneMediaGrants?: () => Promise<number>;
  readonly cleanupCompanyAssets?: (signal: AbortSignal) => Promise<boolean>;
  readonly reviewPersonalPhoto?: (signal:AbortSignal)=>Promise<boolean>;
  readonly pruneTryOnSourceGrants?: () => Promise<number>;
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
}

/** Explicit assembly only: no listener, environment defaults, migrations, real-user gate or main-worker switch. */
export function createAgentAppRuntime(options: AgentAppRuntimeOptions) {
  const { database } = options;
  const timing = createAgentDeliveryTiming(options.timingSink);
  const storage: AgentAppRuntimeOptions["storage"] = {
    remove: (...args) => options.storage.remove(...args),
    get storageIdentity() { return options.storage.storageIdentity; },
    read: (...args) => timing.measure("storage_read", () => options.storage.read(...args), args[1].signal),
    write: (...args) => timing.measure("storage_write", () => options.storage.write(...args), args[2].signal),
  };
  const review: AgentAppRuntimeOptions["review"] = {
    review: (...args) => timing.measure("content_review", () => options.review.review(...args), args[2]),
  };
  const creativeArtifacts: AgentAppRuntimeOptions["creativeArtifacts"] = {
    get scopeHash() { return options.creativeArtifacts.scopeHash; },
    read: (...args) => timing.measure("artifact_read", () => options.creativeArtifacts.read(...args), args[2]),
  };
  const displayArtifacts: AgentAppRuntimeOptions["displayArtifacts"] = {
    read: (...args) => timing.measure("artifact_read", () => options.displayArtifacts.read(...args), args[2]),
  };
  const timedLane = (agent: "creative" | "display", lane: AgentAppExecutionLane): AgentAppExecutionLane => ({ ...lane,
    execute: (claim, signal) => withAgentExecutionLease(claim,()=>timing.run(agent, claim.fence, signal, () => lane.execute(claim, signal))),
  });
  if (options.designer?.generationFlowEnabled && !options.designerReferences) throw agentAppError("AI_DESIGNER_REFERENCE_CONFIGURATION_INVALID", 500);
  const access = createPostgresPlatformSupervisionRepository(database);
  const authenticate: AgentAppRuntimeOptions["authenticate"] = async req => {
    const principal = await options.authenticate(req);
    await access.assertAccess(principal.accountId);
    return principal;
  };
  if (requireAgentScope(options.creative.submissionScope) !== options.policies.creative.scopeHash
    || requireAgentScope(options.creativeArtifacts.scopeHash) !== options.policies.creative.scopeHash
    || requireAgentScope(options.display.submissionScope) !== options.policies.display.scopeHash) throw agentAppError("AI_AGENT_APP_SCOPE_CONFLICT", 500);
  const repository = createPostgresAgentAppTaskRepository(database,options.operationsEnabled===true), termination = createPostgresAgentAppTerminationRepository(database);
  const progress = createAgentAppProgressService(repository, options.progress);
  const failures = createPostgresAgentAppFailureRepository(database);
  if (options.outputReviewResolutionEnabled && Object.values(options.policies).some(p => p.undeliveredPolicy !== "release_undelivered_v1"))
    throw agentAppError("AI_OUTPUT_REVIEW_RELEASE_POLICY_REQUIRED", 500);
  const onReviewUnavailable = options.outputReviewResolutionEnabled ? createPostgresOutputReviewRepository(database).record : undefined;
  const creativeRepository = createPostgresAgentSubmissionRepository(database, { markInvocationOnClaim: true }), receipts = createPostgresAgentPrivateReceiptRepository(database);
  const creative = createCreativeAgentSubmissionService(creativeRepository, options.creative);
  const reconcile = createCreativeAgentSubmissionReconciliationService(creativeRepository, options.creative);
  const originalPublications = createPostgresPrivatePublicationRepository(database);
  const publications: typeof originalPublications = { ...originalPublications,
    prepare: (...args) => timing.measure("publication_prepare", () => originalPublications.prepare(...args)),
    complete: (...args) => timing.measure("publication_commit", () => originalPublications.complete(...args)),
  }, results = createPostgresPrivateResultRepository(database);
  const creativeResults = createCreativeAgentPrivateResultService({ submissions: creative, receipts, artifacts: creativeArtifacts, review, publication: createPrivatePublicationService(publications, storage), onFailure: failures.record, onReviewUnavailable });
  const designs = createPostgresConfirmedDesignRepository(database);
  const ingestion = createCreativeAgentDesignIngestionService({ submissions: creativeRepository, receipts, agent: options.creative, designs });
  async function ingest(userId: string, id: string, signal: AbortSignal) {
    try { await timing.measure("design_metadata", () => ingestion.ingest(userId, id, signal)); }
    catch (cause) { throw Object.assign(agentAppError("AI_AGENT_DESIGN_METADATA_REQUIRED", 409), { cause }); }
  }
  const preparation = createDisplayAgentPreparationService(createPostgresDisplayPreparationRepository(database, options.issuer), results, options.models, options.vehicles);
  const displayRepository = createPostgresDisplaySubmissionRepository(database), originalDisplayResults = createPostgresDisplayResultRepository(database);
  const displayResultsRepository: typeof originalDisplayResults = { ...originalDisplayResults,
    prepare: (...args) => timing.measure("publication_prepare", () => originalDisplayResults.prepare(...args)),
    complete: (...args) => timing.measure("publication_commit", () => originalDisplayResults.complete(...args)),
  };
  const tryOn = options.tryOn ? createTryOnPreparationService(options.tryOn.sources, options.tryOn.media, options.tryOnV2Enabled) : undefined;
  const display = createDisplayAgentSubmissionService(displayRepository, preparation, options.display, tryOn);
  if (options.wearable && !options.display.preflightWearableDisplay) throw agentAppError("AI_WEARABLE_CONFIGURATION_INVALID", 500);
  const wearableRepository = options.wearable ? createPostgresWearableSubmissionRepository(database) : undefined;
  const wearable = options.wearable && wearableRepository && options.display.preflightWearableDisplay
    ? createWearableSubmissionService(wearableRepository, options.wearable.preparation,
      { ...options.display, preflightWearableDisplay: options.display.preflightWearableDisplay }) : undefined;
  const wearableAdmission = options.wearable ? createPostgresWearableAdmissionRepository(database, options.operationsEnabled) : undefined;
  const wearableTasks = options.wearable && wearableAdmission && options.display.preflightWearableDisplay
    ? createWearableTaskService({ policy: options.policies.display, find: repository.find, admit: wearableAdmission.admit,
      readIntent: (user, id) => readWearableTaskSource(database, user, id),
      async preflight() { await options.display.preflightSubmission(); await options.display.preflightWearableDisplay!(); },
      verifySources: options.wearable.verifySources, assertModelAccess: options.wearable.preparation.assertModelAccess }) : undefined;
  if (options.vehicleProduct && !options.display.preflightVehicleProduct) throw agentAppError("AI_VEHICLE_PRODUCT_CONFIGURATION_INVALID", 500);
  const vehicleRepository = options.vehicleProduct ? createPostgresVehicleProductSubmissionRepository(database) : undefined;
  const vehicleProduct = options.vehicleProduct && vehicleRepository && options.display.preflightVehicleProduct
    ? createVehicleProductSubmissionService(vehicleRepository, options.vehicleProduct.preparation,
      { ...options.display, preflightVehicleProduct: options.display.preflightVehicleProduct }) : undefined;
  const vehicleAdmission = options.vehicleProduct ? createPostgresVehicleProductAdmissionRepository(database, options.operationsEnabled) : undefined;
  const vehicleTasks = options.vehicleProduct && vehicleAdmission && options.display.preflightVehicleProduct
    ? createVehicleProductTaskService({ policy: options.policies.display, find: repository.find, admit: vehicleAdmission.admit,
      readIntent: (user, id) => readVehicleProductTaskSource(database, user, id),
      async preflight() { await options.display.preflightSubmission(); await options.display.preflightVehicleProduct!(); },
      assertVehicleAccess: options.vehicleProduct.preparation.assertVehicleAccess }) : undefined;
  const displayResults = createDisplayAgentResultService({ submissions: displayRepository, repository: displayResultsRepository, agent: options.display, artifacts: displayArtifacts, review, storage, onFailure: failures.record, onReviewUnavailable });
  const verifyTryOnSources = options.tryOn ? createDisplaySourcePreflight({ resolve: (user, item) => options.tryOn!.sources.inspect(user, item.source, item.id), readSource: options.tryOn.media.readSource }) : undefined;
  const verifyDesignSource = createConfirmedDisplaySourcePreflight({ find: designs.find, read: createPrivateResultService(results, storage).read });
  const service = createAgentAppTaskService(repository, options.policies, { verifyDesignSource, confirmationTimingSink: options.confirmationTimingSink, assertModelAccess: preparation.assertModelAccess, assertVehicleAccess: preparation.assertVehicleAccess,
    ...(options.display.preflightVehicleTransfer ? { preflightVehicleTransfer: options.display.preflightVehicleTransfer } : {}),
    ...(tryOn && verifyTryOnSources ? { assertTryOnModelAccess: tryOn.assertModelAccess, verifyTryOnSources: (user, intent) => verifyTryOnSources(user, intent.items) } : {}), readConfirmation: designs.read, confirm: designs.confirm, cancel: termination.cancel });
  const designer = options.designer ? createDesignerSessionService(database, options.policies.creative, {...options.designer,materialsEnabled:!!options.materials}) : undefined;
  const drafts = createPostgresAgentAppDraftRepository(database);
  const wearableDrafts = wearableTasks ? createWearableDraftService(createPostgresAgentAppDraftRepository(database, "wearable"),
    wearableTasks, service.policies().display) : undefined;
  const vehicleDrafts = vehicleTasks ? createVehicleProductDraftService(createPostgresAgentAppDraftRepository(database, "vehicle_product"),
    vehicleTasks, service.policies().display) : undefined;
  const execution = createAgentAppTaskWorker(repository, {
    creative: timedLane("creative", { scopeHash: options.policies.creative.scopeHash, async execute(claim, signal) {
      const { job, fence } = claim;
      if (job.status === "completed") { await ingest(job.user_id, job.id, signal); return "completed"; }
      if (await receipts.find(job.user_id, job.id)) {
        await creativeResults.resumeOriginalObject(job.user_id, job.id, fence.workerId, 300, signal);
        await ingest(job.user_id, job.id, signal); return "completed";
      }
      let submission = await creativeRepository.find(job.user_id, job.id); signal.throwIfAborted();
      if (!submission || submission.state === "prepared") {
        await publications.assertAttempt(fence); signal.throwIfAborted();
        // Invocation is recorded atomically with the dispatch claim, after preflight succeeds.
        // A prepared request owns its exact reference token and digest. Never
        // remint a URL or change bytes when recovering that original dispatch.
        let input: Record<string,unknown>;
        try {
          input = submission ? restoreAgentSubmissionInput(submission)
            : job.input.designer_origin && options.designerReferences
              ? await options.designerReferences.prepare(job.user_id, job.id, job.input.creative_agent as Record<string, unknown>, signal)
              : job.input.creative_agent as Record<string, unknown>;
          if (submission && job.input.designer_origin && options.designerReferences) {
            await options.designerReferences.assertPrepared(job.user_id, job.id, input, signal);
          }
        } catch(cause) {
          if(job.input.designer_origin&&options.designerReferences&&cause&&typeof cause==="object"&&"code" in cause
            &&cause.code==="AI_DESIGNER_REFERENCE_UNAVAILABLE"&&await rejectUndispatchedDesignerInput(database,claim))return "pending";
          throw cause;
        }
        submission = (await creative.submit(fence, input)).submission;
      }
      if (submission.state !== "bound") submission = (await reconcile.reconcile(job.user_id, job.id, signal)).submission;
      if (submission.state !== "bound") return "receipt_pending";
      const observed = await creative.observeAttempt(fence, { signal });
      if (observed.observation.task?.status === "failed") { await failures.record(fence, failedAgentTask(submission, observed.observation.task)); return "upstream_failed"; }
      if (observed.observation.task?.status !== "completed") return "pending";
      await creativeResults.publishObservedAttempt(fence, signal);
      await ingest(job.user_id, job.id, signal); return "completed";
    } }),
    display: timedLane("display", { scopeHash: options.policies.display.scopeHash, async execute(claim, signal) {
      const { job, fence } = claim;
      if (await displayResultsRepository.find(job.user_id, job.id)) {
        await displayResults.resume(job.user_id, job.id, fence.workerId, 300, signal); return "completed";
      }
      const submission = await displayRepository.find(job.user_id, job.id); signal.throwIfAborted();
      const raw = job.input.display_agent;
      const isWearable = !!raw && typeof raw === "object" && "mode" in raw && raw.mode === "wearable_v1";
      const isVehicleProduct = !!raw && typeof raw === "object" && "mode" in raw && raw.mode === "vehicle_product_v1";
      if (isWearable && !wearable) throw agentAppError("AI_WEARABLE_NOT_CONFIGURED", 503);
      if (isVehicleProduct && !vehicleProduct) throw agentAppError("AI_VEHICLE_PRODUCT_NOT_CONFIGURED", 503);
      const submitter = isWearable ? wearable! : isVehicleProduct ? vehicleProduct! : display;
      if (!submission || submission.state === "prepared") {
        if (isWearable) await wearable!.submit(fence, captureWearableIntent(raw));
        else if (isVehicleProduct) await vehicleProduct!.submit(fence, captureVehicleProductIntent(raw));
        else await display.submit(fence, raw as DisplayAgentIntent);
      }
      const current = await submitter.reconcile(job.user_id, job.id, signal);
      if (current.submission.state !== "bound" || !current.task) return "receipt_pending";
      if (current.task.status === "failed") { await failures.record(fence, failedAgentTask(current.submission, current.task)); return "upstream_failed"; }
      if (current.task.status !== "completed") return "pending";
      await displayResults.publish(fence, signal); return "completed";
    } }),
  }, options.workerId, termination);
  const cleanup = createPrivateCleanupService(createPostgresPrivateCleanupRepository(database), storage);
  const displayCleanup = createPrivateCleanupService(createPostgresDisplayCleanupRepository(database), storage);
  const privateResults = createPrivateResultService(results, storage);
  let running = false;
  return Object.freeze({ service, progress,
    routes: [createCreativeMaterialRoutes({ authenticate, service: options.materials }), createAgentAppProgressRoutes({ authenticate, service: progress }), createTryOnRoutes({ authenticate, service: options.tryOn }),
      ...(options.wearable && wearableTasks && wearableDrafts ? [createWearableSourceRoutes({ authenticate, service: options.wearable.sources }),
        createWearableMediaRoutes(options.wearable.grants), createWearableTaskRoutes({ authenticate, service: wearableTasks }),
        createWearableDraftRoutes({ authenticate, service: wearableDrafts })] : []),
      ...(options.vehicleProduct && vehicleTasks && vehicleDrafts ? [createVehicleProductSourceRoutes({ authenticate, service: options.vehicleProduct.sources }),
        createVehicleProductMediaRoutes(options.vehicleProduct.grants), createVehicleProductTaskRoutes({ authenticate, service: vehicleTasks }),
        createVehicleProductDraftRoutes({ authenticate, service: vehicleDrafts })] : []),
      ...(options.vehicleCatalog ? [createDisplayVehicleRoutes({ authenticate, catalog: options.vehicleCatalog,
        async preflight(){if(!options.display.preflightVehicleTransfer)throw agentAppError("AI_DISPLAY_VEHICLE_UNAVAILABLE",503);await options.display.preflightVehicleTransfer();} })] : []),
      ...(options.designerReferences ? [createDesignerReferenceRoutes(options.designerReferences)] : []),
      createDesignerSessionRoutes({ authenticate, service: designer }),
      createAgentAppDraftRoutes({ authenticate, service: createAgentAppDraftService(drafts, service) }),
      createAgentAppCandidateRoutes({ authenticate, service, displayResults: createDisplayResultAccessService(displayResultsRepository, storage) }),
      createPrivateResultCandidateRoutes({ authenticate, service: privateResults }),
      ...(options.media ? [createAgentMediaRoutes({ authenticate, media: options.media })] : [])],
    // The host must use this instance for its remaining generic work when activating the candidate.
    genericGenerations: createPostgresAiGenerationRepository(database, { excludePrivateOwnedJobs: true, excludeDisplayOwnedJobs: true, excludeAgentAppTasks: true }),
    scheduler: { async runOnce(signal?: AbortSignal) {
      if (running) throw agentAppError("AI_AGENT_APP_WORKER_BUSY", 409); running = true;
      try {
        const outcomes = await Promise.allSettled([execution.runOnce(signal), designer?.runOnce(), cleanup.processNext(`${options.workerId}-primary`, 120, signal), displayCleanup.processNext(`${options.workerId}-display`, 120, signal), drafts.prune(), options.pruneMediaGrants?.(), options.cleanupCompanyAssets?.(signal ?? new AbortController().signal), options.tryOn?.personal.cleanupNext(signal ?? new AbortController().signal), options.reviewPersonalPhoto?.(signal ?? new AbortController().signal), options.pruneTryOnSourceGrants?.(), options.wearable?.pruneGrants(), options.vehicleProduct?.pruneGrants(), options.designerReferences?.prune(), options.materials?.prune()]);
        const failures = outcomes.filter((result): result is PromiseRejectedResult => result.status === "rejected");
        if (failures.length) throw new AggregateError(failures.map(result => result.reason), "Agent runtime pass incomplete");
        return { processed: true };
      } finally { running = false; }
    } },
  });
}
