import {agentProcessBinding,verifyAgentProcessLogin} from "./agent-scheduler-binding.ts";
import { loadAiServiceAdmission } from "./ai-service-admission.ts";
import { selectDesignerOrderHostProfile } from "./designer-order-host-profile.ts";
import { createDesignerOrderHostSchemaVerifier } from "./designer-order-host-schema.ts";
import { assertDisplayErasureCoverage } from "../storage/postgres/account-display-erasure.ts";
import { externalDeletionAvailable, verifyDeletionLogin, webDeletionBinding } from "./account-deletion-process-binding.ts";
import { createWearableResources } from "./wearable-resources.ts";
import { createVehicleProductResources } from "./vehicle-product-resources.ts";
import { createMaterialRepository } from "../storage/postgres/creative-material-repository.ts";
import { readFile } from "node:fs/promises";
import { createPersonPhotoReviewPass } from "../orchestration/person-photo-review-pass.ts";
import { createPostgresPersonPhotoRuntime } from "../storage/postgres/person-photo-runtime.ts";
import { createDisplayVehicleMaterialAdapter } from "../orchestration/display-vehicle-material-adapter.ts";
import { createDisplayVehicleCatalog } from "../orchestration/display-vehicle-catalog.ts";
import { createDisplayVehicleReferenceService } from "../orchestration/display-vehicle-reference-service.ts";
import { verifyCreativeMaterialSchema } from "../storage/postgres/creative-material-migration.ts";
import { createCreativeMaterialService } from "../orchestration/creative-material-service.ts";
import { createMaterialOssStore } from "../engines/creative-material-oss.ts";
import { createPostgresPlatformSupervisionRepository } from "../storage/postgres/platform-supervision-repository.ts";
import { aiOperationsEnabled } from "./ai-operations-configuration.ts";
import { randomUUID } from "node:crypto";
import { agentAppError } from "../context/agent-app-task.ts";
import { assertPrivateStorageIdentity, ossPrivateStorageIdentity, privateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createPostgresDatabase } from "../storage/postgres/database.ts";
import { createPostgresAiGenerationRepository } from "../storage/postgres/ai-generation-repository.ts";
import { createJwtIdentityProvider } from "../engines/identity-provider.ts";
import { createIdentityKeySetLoader } from "../engines/identity-jwks.ts";
import { selectIdentityVerificationKey } from "../engines/identity-verification-key.ts";
import { createPrivateResultStorage } from "../engines/ai-private-result-storage.ts";
import { createOssPrivateResultStorage } from "../engines/oss-private-result-storage.ts";
import { createAiEngineStagingAdapter } from "../integrations/ai-engine-staging-adapter.ts";
import { createDisplayAgentStagingAdapter } from "../integrations/display-agent-staging-adapter.ts";
import { createCreativeAgentArtifactAdapter } from "../integrations/creative-agent-artifact-adapter.ts";
import { createDisplayAgentArtifactAdapter } from "../integrations/display-agent-artifact-adapter.ts";
import { createAgentRuntimeProgressReader } from "../integrations/agent-runtime-progress.ts";
import { createCreativeAgentRequest } from "../integrations/creative-agent-http.ts";
import { createCreativeAgentImageValidator } from "../integrations/creative-agent-image-validator.ts";
import { createCreativeAgentImageThumbnailer } from "../integrations/creative-agent-image-thumbnailer.ts";
import type { AgentAppHostConfiguration } from "./agent-app-configuration.ts";
import { startAgentAppHost, type AgentAppHostResources } from "./agent-app-host.ts";
import type { Logger } from "../api/observability.ts";
import { diagnoseAgentAppResources, loadAgentAppResourceConfiguration } from "./agent-app-resource-configuration.ts";
import { loadAgentAppMediaConfiguration } from "./agent-app-media-configuration.ts";
import { createPostgresAgentMediaRepository } from "../storage/postgres/agent-app-media-repository.ts";
import { createAgentMediaService } from "../orchestration/agent-app-media-service.ts";
import { loadAgentSafetyConfiguration } from "./agent-safety-configuration.ts";
import { createAgentSafetyProvider } from "./agent-safety-provider.ts";
import { createPostgresSafetyReviewJournal } from "../storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../orchestration/agent-safety-review-service.ts";
import { createAgentCompanyAssetOperations } from "./agent-company-model-import.ts";
import { verifyManagedCompanyAssets } from "../storage/postgres/managed-company-assets-candidate.ts";
import { loadDesignerRuntimeOptions } from "./designer-configuration.ts";
import { loadTryOnConfiguration } from "./try-on-configuration.ts";
import { createPostgresTryOnSourceRepository } from "../storage/postgres/display-try-on-repository.ts";
import { createPostgresTryOnPersonMediaRepository } from "../storage/postgres/try-on-person-media-repository.ts";
import { createTryOnPersonMediaService } from "../orchestration/try-on-person-media-service.ts";
import { createTryOnMediaService } from "../orchestration/try-on-media-service.ts";
import { createTryOnCatalogImageReader } from "../integrations/try-on-catalog-image.ts";
import { createPostgresTryOnSourceGrantRepository } from "../storage/postgres/try-on-source-grant-repository.ts";
import { createTryOnSourceGrantService } from "../orchestration/try-on-source-grant-service.ts";
import { createPostgresDesignerReferenceRepository } from "../storage/postgres/designer-reference-repository.ts";
import { createDesignerReferenceService } from "../orchestration/designer-reference-service.ts";
import { verifyDesignerGenerationSchema } from "../storage/postgres/designer-generation-schema.ts";

type Checked<T> = T & { preflight(signal: AbortSignal): Promise<void> };
export interface AgentAppExternalServices {
  readonly review?: Checked<AgentAppHostResources["review"]>;
  readonly issuer?: Checked<AgentAppHostResources["issuer"]>;
  readonly models?: Checked<AgentAppHostResources["models"]>;
}
export interface AgentAppResourceFactoryOptions {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly services: AgentAppExternalServices;
  /** Test/transport injection only; production defaults use the existing HTTP and S3 SDK transports. */
  readonly transports?: { readonly agent?: typeof fetch; readonly artifacts?: typeof fetch; readonly identity?: typeof fetch; readonly review?: typeof fetch; readonly oss?: typeof fetch; readonly designer?: typeof fetch; readonly catalog?: typeof fetch; readonly storage?: Parameters<typeof createPrivateResultStorage>[1] };
}
export function diagnoseAgentAppResourceFactory(options: AgentAppResourceFactoryOptions) {
  const report = diagnoseAgentAppResources(options.environment), issues = [...report.issues];
  try { loadDesignerRuntimeOptions(options.environment); loadTryOnConfiguration(options.environment); }
  catch { issues.push({ component: "designer", code: "DESIGNER_CONFIGURATION_REQUIRED" }); }
  const gateway = options.environment.AGENT_APP_MEDIA_MODE !== undefined;
  const safety = options.environment.AGENT_APP_REVIEW_MODE !== undefined;
  if (safety) {
    try { loadAgentSafetyConfiguration(options.environment); if (options.services.review) throw Error(); }
    catch { issues.push({ component: "review", code: "REVIEW_CONFIGURATION_REQUIRED" }); }
  }
  if (gateway) {
    try { loadAgentAppMediaConfiguration(options.environment); if (options.services.issuer || options.services.models) throw Error(); }
    catch { issues.push({ component: "issuer", code: "MEDIA_CONFIGURATION_REQUIRED" }); }
  }
  for (const [component, method] of [["review", "review"], ["issuer", "issue"], ["models", "resolve"]] as const) {
    if (gateway && component !== "review") continue;
    if (safety && component === "review") continue;
    const port = options.services[component];
    if (!port || typeof port.preflight !== "function" || !(method in port) || typeof port[method as keyof typeof port] !== "function") issues.push({ component, code: "SERVICE_ADAPTER_REQUIRED" });
  }
  return Object.freeze({ ready: issues.length === 0, issues: Object.freeze(issues.map(issue => Object.freeze(issue))) });
}

/** Captures deployment inputs once, then creates the host's real database/SDK/identity/Agent adapters as one unit. */
export function createAgentAppResourceFactory(options: AgentAppResourceFactoryOptions) {
  const serviceAdmission = loadAiServiceAdmission(options.environment);
  if (!diagnoseAgentAppResourceFactory(options).ready) throw agentAppError("AI_AGENT_APP_RESOURCE_CONFIGURATION_INVALID", 500);
  if (![undefined,"false","true"].includes(options.environment.CREATIVE_MATERIALS_ENABLED)) throw agentAppError("MATERIAL_CONFIGURATION_INVALID",500);
  if (![undefined,"false","true"].includes(options.environment.VEHICLE_DISPLAY_ENABLED)
    || options.environment.VEHICLE_DISPLAY_ENABLED === "true" && options.environment.CREATIVE_MATERIALS_ENABLED !== "true")
    throw agentAppError("AI_DISPLAY_VEHICLE_CONFIGURATION_INVALID",500);
  const productsEnabled=options.environment.DISPLAY_PRODUCTS_ENABLED==="true";
  if(![undefined,"false","true"].includes(options.environment.DISPLAY_PRODUCTS_ENABLED)
    || productsEnabled !== (["display-products-0148", "display-products-0149"].includes(selectDesignerOrderHostProfile(options.environment)?.id ?? "")))
    throw agentAppError("AI_DISPLAY_PRODUCTS_CONFIGURATION_INVALID",500);
  const input = loadAgentAppResourceConfiguration(options.environment), services = Object.freeze({ ...options.services });
  const mediaConfiguration = options.environment.AGENT_APP_MEDIA_MODE === undefined ? undefined : loadAgentAppMediaConfiguration(options.environment);
  const safetyConfiguration = options.environment.AGENT_APP_REVIEW_MODE === undefined ? undefined : loadAgentSafetyConfiguration(options.environment);
  const transports = Object.freeze({ ...options.transports });
  const designer = loadDesignerRuntimeOptions(options.environment, transports.designer);
  const operationsEnabled = aiOperationsEnabled(options.environment);
  const tryOnConfiguration = loadTryOnConfiguration(options.environment);
  // Agent-side image validation needs a creative agent with /media/image-validation (ido-ai-engine b8429623a).
  // A deployment enables it explicitly ("agent") once that agent is live; unset keeps the pre-validation admission.
  const imageValidationMode = options.environment.AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION ?? "disabled";
  if (imageValidationMode !== "agent" && imageValidationMode !== "disabled") throw agentAppError("AI_AGENT_APP_IMAGE_VALIDATION_MODE_INVALID", 500);
  return async (configuration: AgentAppHostConfiguration): Promise<AgentAppHostResources> => {
    if (JSON.stringify(serviceAdmission) !== JSON.stringify(configuration.serviceAdmission)) throw agentAppError("AI_PUBLIC_COMPANION_MISMATCH", 503);
    if (input.creative.scopeHash !== configuration.policies.creative.scopeHash || input.display.scopeHash !== configuration.policies.display.scopeHash) throw agentAppError("AI_AGENT_APP_SCOPE_CONFLICT", 500);
    assertPrivateStorageIdentity(configuration.storageIdentity, input.storage.provider === "aliyun-oss" ? ossPrivateStorageIdentity(input.storage) : privateStorageIdentity(input.storage));
    const engineEnvironment = (lane: typeof input.creative) => ({ AI_ENGINE_ENABLED: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false",
      AI_ENGINE_BASE_URL: lane.baseUrl, AI_ENGINE_API_TOKEN: lane.token, AI_ENGINE_TIMEOUT_MS: String(input.timeoutMs), AI_ENGINE_CONTRACT_VERSION: "1.0.0", AI_ENGINE_RELEASE_SCOPE: "pre_integration_only" });
    const creativeAdapter = createAiEngineStagingAdapter(engineEnvironment(input.creative), transports.agent, serviceAdmission);
    const displayAdapter = createDisplayAgentStagingAdapter(engineEnvironment(input.display), transports.agent, serviceAdmission);
    const creative = { ...creativeAdapter, async preflightSubmission() {
      // A public manifest does not prove service authentication or durable lookup support.
      if (await creativeAdapter.findSubmission(randomUUID(), randomUUID(), randomUUID()) !== null) throw agentAppError("AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED", 503);
    } };
    const displayProbe = createCreativeAgentRequest({ baseUrl: input.display.baseUrl, token: input.display.token, timeoutMs: input.timeoutMs, fetcher: transports.agent ?? fetch });
    const display = { ...displayAdapter, async preflightSubmission() {
      await displayAdapter.preflightSubmission();
      try { await displayProbe(`/presentations/submissions/${randomUUID()}?${new URLSearchParams({ user_id: randomUUID(), project_id: randomUUID() })}`); }
      catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "AI_ENGINE_TASK_NOT_FOUND") return; throw error; }
      throw agentAppError("AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED", 503);
    } };
    const progress = {
      creative: createAgentRuntimeProgressReader({ ...input.creative, agent: "creative", timeoutMs: input.timeoutMs, fetcher: transports.agent }),
      display: createAgentRuntimeProgressReader({ ...input.display, agent: "display", timeoutMs: input.timeoutMs, fetcher: transports.agent }),
    };
    const creativeArtifacts = createCreativeAgentArtifactAdapter({ scopeHash: input.creative.scopeHash, allowedOrigins: input.artifacts.origins, retentionMs: input.artifacts.retentionMs, timeoutMs: input.timeoutMs, fetcher: transports.artifacts });
    const displayArtifacts = createDisplayAgentArtifactAdapter({ allowedOrigins: input.artifacts.origins, retentionMs: input.artifacts.retentionMs, fetcher: transports.artifacts });
    const identityFetch: typeof fetch = (url, init) => (transports.identity ?? fetch)(url, { ...init, redirect: "error" });
    const identity = createJwtIdentityProvider({ ...input.identity, fetch: identityFetch });
    const keys = createIdentityKeySetLoader({ url: input.identity.jwksUrl, fetcher: identityFetch, cacheTtlMs: 300000 });
    const imageValidator = tryOnConfiguration && imageValidationMode === "agent" ? createCreativeAgentImageValidator({ ...input.creative, timeoutMs: input.timeoutMs, fetcher: transports.agent ?? fetch }) : undefined;
    const storage = input.storage.provider === "aliyun-oss" ? createOssPrivateResultStorage(input.storage, transports.oss) : createPrivateResultStorage(input.storage, transports.storage);
    let database: ReturnType<typeof createPostgresDatabase>;
    try { database = createPostgresDatabase({ connectionString: input.databaseUrl, connectionTimeoutMs: 5000, maxConnections: 10, idleTimeoutMs: 30000 }); }
    catch { storage.close(); throw agentAppError("AI_AGENT_APP_HOST_RESOURCES_REQUIRED", 503); }
    const access = createPostgresPlatformSupervisionRepository(database);
    const accounts = createPostgresAiGenerationRepository(database, { excludePrivateOwnedJobs: true, excludeDisplayOwnedJobs: true, excludeAgentAppTasks: true });
    const mediaRepository = mediaConfiguration ? createPostgresAgentMediaRepository(database) : undefined;
    const media = mediaRepository && mediaConfiguration ? createAgentMediaService(mediaRepository, storage, { ...mediaConfiguration, timeoutMs: input.storage.timeoutMs! },
      createCreativeAgentImageThumbnailer({ ...input.creative, timeoutMs: input.timeoutMs, fetcher: transports.agent ?? fetch })) : undefined;
    const companyReview = safetyConfiguration ? createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database,operationsEnabled), createAgentSafetyProvider(safetyConfiguration, transports.review), safetyConfiguration) : undefined;
    const review = companyReview ?? services.review!;
    const companyAssets = companyReview ? createAgentCompanyAssetOperations(database, storage, companyReview) : undefined;
    let materials: AgentAppHostResources["materials"];
    let vehicleCatalog: AgentAppHostResources["vehicleCatalog"];
    let vehicles: AgentAppHostResources["vehicles"];
    let tryOn: AgentAppHostResources["tryOn"];
    let wearable:AgentAppHostResources["wearable"],vehicleProduct:AgentAppHostResources["vehicleProduct"];
    let designerReferences: AgentAppHostResources["designerReferences"];
    let reviewPersonalPhoto: AgentAppHostResources["reviewPersonalPhoto"];
    let pruneTryOnSourceGrants: AgentAppHostResources["pruneTryOnSourceGrants"];
    try {
    const binding=agentProcessBinding(options.environment);
    if(binding)await verifyAgentProcessLogin(database,binding);
    if(productsEnabled){
      const verifier=createDesignerOrderHostSchemaVerifier({environment:options.environment,database});
      if(!verifier)throw agentAppError("AI_DISPLAY_PRODUCTS_CONFIGURATION_INVALID",500);
      await verifier.verify();
      const worker=binding?.mode==="worker";
      const deletion = worker ? null : webDeletionBinding(options.environment);
      if (deletion) await verifyDeletionLogin(database, deletion, false);
      const covered = await assertDisplayErasureCoverage(database, (worker || deletion) ? "isolated-web" : "executor");
      const workerCovered = !worker || (await database.query("select ido_agent_runtime.deletion_ready($1,$2) ready",
        [binding.release,input.identity.issuer.replace(/\/$/u,"")])).rows[0]?.ready===true;
      if (!covered || !workerCovered || (deletion && !await externalDeletionAvailable(database, deletion))) {
        throw agentAppError("AI_DISPLAY_ERASURE_REQUIRED", 503);
      }
    }
    if (options.environment.CREATIVE_MATERIALS_ENABLED === "true") {
      if (input.storage.provider !== "aliyun-oss" || !mediaConfiguration) throw agentAppError("MATERIAL_CONFIGURATION_REQUIRED", 500);
      await verifyCreativeMaterialSchema(database);
      const materialRepository=createMaterialRepository(database,mediaConfiguration.origin+(mediaConfiguration.pathPrefix??""));
      materials = createCreativeMaterialService({ repository:materialRepository, privateStorage: storage,
        publicBase: mediaConfiguration.origin + (mediaConfiguration.pathPrefix ?? ""),
        store: createMaterialOssStore(input.storage, storage.preflight, transports.oss) });
      if(options.environment.VEHICLE_DISPLAY_ENABLED === "true"){
        if(!mediaRepository)throw agentAppError("AI_DISPLAY_VEHICLE_CONFIGURATION_INVALID",500);
        const bytes=await readFile(new URL("../assets/display-reference/default-electric-fastback-v1.png",import.meta.url));
        const personal=createDisplayVehicleMaterialAdapter(materialRepository,materials);
        vehicleCatalog=createDisplayVehicleCatalog({origin:mediaConfiguration.origin,pathPrefix:mediaConfiguration.pathPrefix,
          bytes,assertViewer:mediaRepository.assertViewer,personal});
        vehicles=createDisplayVehicleReferenceService(vehicleCatalog.repository,vehicleCatalog.issuer);
      }
    }
    if(options.environment.VEHICLE_DISPLAY_ENABLED === "true"&&!vehicles)throw agentAppError("AI_DISPLAY_VEHICLE_CONFIGURATION_INVALID",500);
      if (designer?.generationFlowEnabled) {
        if (!tryOnConfiguration || !mediaConfiguration) throw agentAppError("AI_DESIGNER_REFERENCE_CONFIGURATION_INVALID", 500);
        await verifyDesignerGenerationSchema(database);
        designerReferences = createDesignerReferenceService({ repository: createPostgresDesignerReferenceRepository(database), storage,
          ...(materials && input.storage.provider === "aliyun-oss" ? {materialStore:createMaterialOssStore(input.storage,storage.preflight,transports.oss)} : {}),
          catalog: createTryOnCatalogImageReader(tryOnConfiguration.catalogOrigins, transports.catalog, mediaConfiguration.origin),
          ...mediaConfiguration, ttlMs: 3600000 });
      }
      if (tryOnConfiguration) {
        if (!media || !mediaRepository || !mediaConfiguration || !companyReview) throw agentAppError("AI_TRY_ON_CONFIGURATION_INVALID", 500);
        const sources = createPostgresTryOnSourceRepository(database,{vehicleProducts:productsEnabled});
        const personal = createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(database), storage, companyReview,
          { retentionMs: tryOnConfiguration.personalRetentionMs, uploadTtlMs: tryOnConfiguration.personalUploadTtlMs,
            consentVersion: tryOnConfiguration.consentVersion, readTtlMs: mediaConfiguration.ttlMs, ...(imageValidator ? { imageValidator } : {}) });
        const imageMedia = createTryOnMediaService({ inspect: sources.inspect, storage, media, models: mediaRepository, personal,
          issueSourceGrant: (...args) => sourceGrants.issue(...args),
          catalog: createTryOnCatalogImageReader(tryOnConfiguration.catalogOrigins, transports.catalog, mediaConfiguration.origin), ...mediaConfiguration, pathPrefix: mediaConfiguration.pathPrefix });
        const sourceGrants = createTryOnSourceGrantService({ repository: createPostgresTryOnSourceGrantRepository(database),
          inspect: sources.inspect, readSource: imageMedia.readSource, ttlMs: mediaConfiguration.ttlMs });
        tryOn = { sources, personal, media: imageMedia, sourceGrants };
        if(binding?.mode==="worker")reviewPersonalPhoto=createPersonPhotoReviewPass(createPostgresPersonPhotoRuntime(database),storage,companyReview,tryOnConfiguration.consentVersion,imageValidator);
        pruneTryOnSourceGrants = sourceGrants.pruneExpired;
        if(productsEnabled){
          if(!vehicles)throw agentAppError("AI_DISPLAY_PRODUCTS_CONFIGURATION_INVALID",500);
          const shared={database,storage,media,models:mediaRepository,personal,vehicles,
            catalog:createTryOnCatalogImageReader(tryOnConfiguration.catalogOrigins,transports.catalog,mediaConfiguration.origin),
            ...mediaConfiguration,pathPrefix:mediaConfiguration.pathPrefix??""};
          wearable=createWearableResources(shared);vehicleProduct=createVehicleProductResources(shared);
        }
      }
    if(productsEnabled&&(!wearable||!vehicleProduct))throw agentAppError("AI_DISPLAY_PRODUCTS_CONFIGURATION_INVALID",500);
    } catch (error) { try { await database.close(); } finally { storage.close(); } throw error; }
    let closePromise: Promise<void> | undefined;
    return { database, operationsEnabled, creative, display, progress, creativeArtifacts, displayArtifacts, storage, review, issuer: media?.issuer ?? services.issuer!, models: tryOn ? { resolve: (userId, modelId) => tryOn!.media.resolveModel(userId, modelId) } : media?.models ?? services.models!,
      ...(designer ? { designer } : {}),
      ...(materials ? { materials } : {}),
      ...(wearable&&vehicleProduct?{wearable,vehicleProduct}:{}),
      ...(vehicles && vehicleCatalog ? { vehicles, vehicleCatalog } : {}),
      ...(designerReferences ? { designerReferences } : {}),
      ...(tryOn ? { tryOn, pruneTryOnSourceGrants } : {}),
      ...(reviewPersonalPhoto ? { reviewPersonalPhoto } : {}),
      ...(media ? { media, pruneMediaGrants: mediaRepository!.pruneExpiredGrants } : {}),
      ...(companyAssets ? { cleanupCompanyAssets: companyAssets.cleanupNext } : {}),
      async authenticate(request) { const principal = await identity.authenticate(request.headers.authorization); await access.assertAccess(principal.accountId); await accounts.ensurePrincipal(principal); return principal; },
      async preflight(signal) {
        signal.throwIfAborted();
        const outcomes = await Promise.allSettled([
          verifyManagedCompanyAssets(database, true),
          // Wearable display and vehicle catalog film are not host start conditions: each wearable or vehicle product
          // submission checks its own Agent capability and refuses with AI_WEARABLE_UNAVAILABLE / AI_VEHICLE_PRODUCT_UNAVAILABLE.
          // Gating start on them kept the whole 0148 stack down while the Agent's Ark policy is v3 (2026-11-08).
          ...(imageValidator ? [imageValidator.preflight(signal)] : []),
          Promise.resolve().then(async () => {
            const { snapshot } = await keys.read();
            const usable = snapshot.keys.some(key => typeof key.kid === "string" && ["RS256", "ES256", "EdDSA"].some(algorithm => {
              try { return selectIdentityVerificationKey(snapshot.keys, key.kid!, algorithm) !== null; } catch { return false; }
            }));
            if (!usable) throw agentAppError("AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED", 503);
          }), Promise.resolve().then(() => storage.preflight(signal)),
          ...[review, ...(media ? [media] : [services.issuer!, services.models!])].map(service => Promise.resolve().then(() => service.preflight(signal))),
        ]);
        if (outcomes.some(result => result.status === "rejected")) throw agentAppError("AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED", 503); signal.throwIfAborted();
      },
      close() { return closePromise ??= (async () => { try { await database.close(); } finally { storage.close(); } })(); },
    };
  };
}

/** One captured environment for host gates and resource binding; no default credentials or implicit activation. */
export function startConfiguredAgentAppHost(options: AgentAppResourceFactoryOptions & { readonly logger?: Logger; readonly schedulerOwner?: {report(healthy:boolean):Promise<void>} }) {
  const environment = Object.freeze({ ...options.environment });
  return startAgentAppHost({ environment, logger: options.logger, schedulerOwner:options.schedulerOwner, openResources: createAgentAppResourceFactory({ ...options, environment }) });
}
