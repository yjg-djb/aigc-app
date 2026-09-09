import { randomUUID } from "node:crypto";
import { agentAppError } from "../context/agent-app-task.ts";
import { assertPrivateStorageIdentity, privateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createPostgresDatabase } from "../storage/postgres/database.ts";
import { createPostgresAiGenerationRepository } from "../storage/postgres/ai-generation-repository.ts";
import { createJwtIdentityProvider } from "../engines/identity-provider.ts";
import { createIdentityKeySetLoader } from "../engines/identity-jwks.ts";
import { selectIdentityVerificationKey } from "../engines/identity-verification-key.ts";
import { createPrivateResultStorage } from "../engines/ai-private-result-storage.ts";
import { createAiEngineStagingAdapter } from "../integrations/ai-engine-staging-adapter.ts";
import { createDisplayAgentStagingAdapter } from "../integrations/display-agent-staging-adapter.ts";
import { createCreativeAgentArtifactAdapter } from "../integrations/creative-agent-artifact-adapter.ts";
import { createDisplayAgentArtifactAdapter } from "../integrations/display-agent-artifact-adapter.ts";
import { createCreativeAgentRequest } from "../integrations/creative-agent-http.ts";
import type { AgentAppHostConfiguration } from "./agent-app-configuration.ts";
import { startAgentAppHost, type AgentAppHostResources } from "./agent-app-host.ts";
import type { Logger } from "../api/observability.ts";
import { diagnoseAgentAppResources, loadAgentAppResourceConfiguration } from "./agent-app-resource-configuration.ts";
import { loadAgentAppMediaConfiguration } from "./agent-app-media-configuration.ts";
import { createPostgresAgentMediaRepository } from "../storage/postgres/agent-app-media-repository.ts";
import { createAgentMediaService } from "../orchestration/agent-app-media-service.ts";
import { loadAgentSafetyConfiguration } from "./agent-safety-configuration.ts";
import { createTencentImageSafetyProvider } from "../integrations/tencent-image-safety.ts";
import { createPostgresSafetyReviewJournal } from "../storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../orchestration/agent-safety-review-service.ts";
import { createAgentCompanyAssetOperations } from "./agent-company-model-import.ts";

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
  readonly transports?: { readonly agent?: typeof fetch; readonly artifacts?: typeof fetch; readonly identity?: typeof fetch; readonly review?: typeof fetch; readonly storage?: Parameters<typeof createPrivateResultStorage>[1] };
}
export function diagnoseAgentAppResourceFactory(options: AgentAppResourceFactoryOptions) {
  const report = diagnoseAgentAppResources(options.environment), issues = [...report.issues];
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
  if (!diagnoseAgentAppResourceFactory(options).ready) throw agentAppError("AI_AGENT_APP_RESOURCE_CONFIGURATION_INVALID", 500);
  const input = loadAgentAppResourceConfiguration(options.environment), services = Object.freeze({ ...options.services });
  const mediaConfiguration = options.environment.AGENT_APP_MEDIA_MODE === undefined ? undefined : loadAgentAppMediaConfiguration(options.environment);
  const safetyConfiguration = options.environment.AGENT_APP_REVIEW_MODE === undefined ? undefined : loadAgentSafetyConfiguration(options.environment);
  const transports = Object.freeze({ ...options.transports });
  return async (configuration: AgentAppHostConfiguration): Promise<AgentAppHostResources> => {
    if (input.creative.scopeHash !== configuration.policies.creative.scopeHash || input.display.scopeHash !== configuration.policies.display.scopeHash) throw agentAppError("AI_AGENT_APP_SCOPE_CONFLICT", 500);
    assertPrivateStorageIdentity(configuration.storageIdentity, privateStorageIdentity(input.storage));
    const engineEnvironment = (lane: typeof input.creative) => ({ AI_ENGINE_ENABLED: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false",
      AI_ENGINE_BASE_URL: lane.baseUrl, AI_ENGINE_API_TOKEN: lane.token, AI_ENGINE_TIMEOUT_MS: String(input.timeoutMs), AI_ENGINE_CONTRACT_VERSION: "1.0.0", AI_ENGINE_RELEASE_SCOPE: "pre_integration_only" });
    const creativeAdapter = createAiEngineStagingAdapter(engineEnvironment(input.creative), transports.agent);
    const displayAdapter = createDisplayAgentStagingAdapter(engineEnvironment(input.display), transports.agent);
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
    const creativeArtifacts = createCreativeAgentArtifactAdapter({ scopeHash: input.creative.scopeHash, allowedOrigins: input.artifacts.origins, retentionMs: input.artifacts.retentionMs, timeoutMs: input.timeoutMs, fetcher: transports.artifacts });
    const displayArtifacts = createDisplayAgentArtifactAdapter({ allowedOrigins: input.artifacts.origins, retentionMs: input.artifacts.retentionMs, fetcher: transports.artifacts });
    const identityFetch: typeof fetch = (url, init) => (transports.identity ?? fetch)(url, { ...init, redirect: "error" });
    const identity = createJwtIdentityProvider({ ...input.identity, fetch: identityFetch });
    const keys = createIdentityKeySetLoader({ url: input.identity.jwksUrl, fetcher: identityFetch, cacheTtlMs: 300000 });
    const storage = createPrivateResultStorage(input.storage, transports.storage);
    let database: ReturnType<typeof createPostgresDatabase>;
    try { database = createPostgresDatabase({ connectionString: input.databaseUrl, connectionTimeoutMs: 5000, maxConnections: 10, idleTimeoutMs: 30000 }); }
    catch { storage.close(); throw agentAppError("AI_AGENT_APP_HOST_RESOURCES_REQUIRED", 503); }
    const accounts = createPostgresAiGenerationRepository(database, { excludePrivateOwnedJobs: true, excludeDisplayOwnedJobs: true, excludeAgentAppTasks: true });
    const mediaRepository = mediaConfiguration ? createPostgresAgentMediaRepository(database) : undefined;
    const media = mediaRepository && mediaConfiguration ? createAgentMediaService(mediaRepository, storage, { ...mediaConfiguration, timeoutMs: input.storage.timeoutMs! }) : undefined;
    const companyReview = safetyConfiguration ? createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database), createTencentImageSafetyProvider(safetyConfiguration, transports.review), safetyConfiguration) : undefined;
    const review = companyReview ?? services.review!;
    const companyAssets = companyReview ? createAgentCompanyAssetOperations(database, storage, companyReview) : undefined;
    let closePromise: Promise<void> | undefined;
    return { database, creative, display, creativeArtifacts, displayArtifacts, storage, review, issuer: media?.issuer ?? services.issuer!, models: media?.models ?? services.models!,
      ...(media ? { media, pruneMediaGrants: mediaRepository!.pruneExpiredGrants } : {}),
      ...(companyAssets ? { cleanupCompanyAssets: companyAssets.cleanupNext } : {}),
      async authenticate(request) { const principal = await identity.authenticate(request.headers.authorization); await accounts.ensurePrincipal(principal); return principal; },
      async preflight(signal) {
        signal.throwIfAborted();
        const outcomes = await Promise.allSettled([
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
export function startConfiguredAgentAppHost(options: AgentAppResourceFactoryOptions & { readonly logger?: Logger }) {
  const environment = Object.freeze({ ...options.environment });
  return startAgentAppHost({ environment, logger: options.logger, openResources: createAgentAppResourceFactory({ ...options, environment }) });
}
