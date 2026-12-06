import {agentProcessBinding,currentAgentPass,verifyAgentProcessLogin} from "./agent-scheduler-binding.ts";
import { aiServiceAdmissionKeys, assertAiServiceAdmissionCurrent } from "./ai-service-admission.ts";
import { MANAGEMENT_APP_SCHEMA } from "./management-app-configuration.mjs";
import type { AddressInfo } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApiServer, type ApiServerRuntime } from "../api/server.ts";
import { initializeRequestContext, send, sendError } from "../api/http.mjs";
import { createJsonLogger, serializeError, type Logger } from "../api/observability.ts";
import { agentAppError } from "../context/agent-app-task.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createAgentAppRuntime, type AgentAppRuntimeOptions } from "./agent-app-runtime.ts";
import { loadAgentAppHostConfiguration, type AgentAppHostConfiguration } from "./agent-app-configuration.ts";
import { AGENT_APP_SCHEMA, DESIGNER_APP_SCHEMA, TRY_ON_APP_SCHEMA, HELD_APP_SCHEMA, TRY_ON_V2_APP_SCHEMA, verifyAgentAppPrices, verifyAgentAppSchema } from "./agent-app-migrations.ts";
import { selectDesignerOrderHostProfile } from "./designer-order-host-profile.ts";
import { designerDeploymentEnabled } from "./designer-deployment-profile.mjs";
import { aiOperationsEnabled } from "./ai-operations-configuration.ts";
import { verifyOutputReviewSchema } from "../storage/postgres/agent-output-review-schema.ts";
import { createDesignerOrderHostSchemaVerifier } from "./designer-order-host-schema.ts";

type Runtime = ReturnType<typeof createAgentAppRuntime>;
// Preserve only the explicit, non-sensitive pre-admission pause result. Never relay
// arbitrary provider/database 5xx messages through either host entry point.
function publicHostFailure(error: unknown) {
  const value = error && typeof error === "object" ? error as { statusCode?: unknown; code?: unknown } : {};
  const status = Number(value.statusCode ?? 500);
  if (status === 503 && (value.code === "AI_OPERATIONS_PAUSED" || value.code === "AI_PUBLIC_READINESS_EXPIRED")) return agentAppError(String(value.code), 503);
  return status >= 500 || !Number.isInteger(status) ? agentAppError("AI_AGENT_APP_HOST_REQUEST_UNAVAILABLE", 503) : error;
}
export interface AgentAppHostResources extends Omit<AgentAppRuntimeOptions, "workerId" | "policies"> {
  /** Read-only identity, review and storage checks owned by the deployment adapters. */
  preflight(signal: AbortSignal): Promise<void>;
  /** Optional generic work must be constructed with the repository that excludes all candidate-owned jobs. */
  createGenericWorker?(repository: Runtime["genericGenerations"]): { runOnce(signal: AbortSignal): Promise<unknown> };
  /** Close all resources opened by this factory, including the database. */
  close(): Promise<void>;
}
export interface AgentAppHostOptions {
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** Uses the host's verified OIDC principal, never a default/demo identity. Cleans partial opens on rejection. */
  openResources(configuration: AgentAppHostConfiguration): Promise<AgentAppHostResources>;
  readonly logger?: Logger;
  readonly schedulerOwner?: {report(healthy:boolean):Promise<void>};
}

/** Dedicated local candidate host: no imports of the legacy bootstrap/worker, implicit migrations or signal handlers. */
/** The leaf errors of a failed pass (nested AggregateErrors from lanes), bounded. */
function passCauses(error: unknown): unknown[] {
  const leaves: unknown[] = [];
  const visit = (value: unknown, depth: number) => {
    if (leaves.length >= 5) return;
    const nested = value instanceof AggregateError ? value.errors
      : value && typeof value === "object" && Array.isArray((value as { causes?: unknown }).causes) ? (value as { causes: unknown[] }).causes : null;
    if (nested && depth < 4) for (const item of nested) visit(item, depth + 1);
    else if (depth > 0) leaves.push(value);
  };
  visit(error, 0);
  return leaves;
}

export async function startAgentAppHost(options: AgentAppHostOptions) {
  const environment = Object.freeze({ ...options.environment });
  // Profile selection alone never starts workers: the loader requires a separate
  // explicit local worker opt-in, in addition to the complete shared contract.
  const binding=agentProcessBinding(environment);
  if((binding?.mode==="worker")!==Boolean(options.schedulerOwner))throw Error("AGENT_SCHEDULER_OWNER_REQUIRED");
  const profile = selectDesignerOrderHostProfile(environment);
  const configuration = loadAgentAppHostConfiguration(environment);
  const logger = options.logger ?? createJsonLogger("agent-app-candidate");
  let resources: AgentAppHostResources;
  try { resources = await options.openResources(configuration); }
  catch (error) {
    logger.error("agent_app_host_resources_failed", { error: serializeError(error, "AI_AGENT_APP_HOST_RESOURCES_REQUIRED") });
    throw agentAppError("AI_AGENT_APP_HOST_RESOURCES_REQUIRED", 503);
  }
  const database = resources.database;
  const designerEnabled = Boolean(resources.designer), tryOnEnabled = Boolean(resources.tryOn);
  const controller = new AbortController();
  let api: ApiServerRuntime | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let pass: Promise<void> | undefined, stopping = false, stopped = false, shutdownPromise: Promise<void> | undefined;
  let closePromise: Promise<void> | undefined, lastSuccessAt: number | null = null, failed = false;
  const active = new Set<Promise<unknown>>();
  async function track<T>(work: () => Promise<T>): Promise<T> {
    const operation = Promise.resolve().then(work); active.add(operation);
    try { return await operation; } finally { active.delete(operation); }
  }
  function snapshot() {
    const stale = lastSuccessAt !== null && Date.now() - lastSuccessAt > configuration.workerStaleMs;
    const status = stopped ? "stopped" : stopping ? "stopping" : failed || stale ? "degraded" : lastSuccessAt === null ? "starting" : "ready";
    return { ok: status === "ready", status, schema: profile?.schema ?? (configuration.managementEnabled ? MANAGEMENT_APP_SCHEMA : configuration.tryOnV2Enabled ? TRY_ON_V2_APP_SCHEMA : configuration.heldAdjudicationEnabled ? HELD_APP_SCHEMA : tryOnEnabled ? TRY_ON_APP_SCHEMA : designerEnabled ? DESIGNER_APP_SCHEMA : AGENT_APP_SCHEMA), worker: { running: pass !== undefined, lastSuccessAt, failed, stale } };
  }
  const close = () => closePromise ??= Promise.resolve().then(() => resources.close());
  function shutdown(signal = "manual"): Promise<void> {
    if (shutdownPromise) return shutdownPromise;
    stopping = true; controller.abort(); clearTimeout(timer);
    shutdownPromise = (async () => {
      // Socket closure is not proof that a route's database/provider operation has settled.
      await Promise.all([api?.shutdown(signal), pass]);
      while (active.size) await Promise.allSettled([...active]);
      try { await close(); stopped = true; }
      catch (error) {
        logger.error("agent_app_host_close_failed", { error: serializeError(error, "AI_AGENT_APP_HOST_CLOSE_FAILED") });
        throw agentAppError("AI_AGENT_APP_HOST_CLOSE_FAILED", 503);
      }
    })();
    return shutdownPromise;
  }
  try {
    if(Boolean(resources.wearable)!==["display-products-0148","display-products-0149"].includes(profile?.id??"")||Boolean(resources.vehicleProduct)!==["display-products-0148","display-products-0149"].includes(profile?.id??""))
      throw agentAppError("AI_DISPLAY_PRODUCTS_CONFIGURATION_INVALID",500);
    if (profile && resources.createGenericWorker) throw agentAppError("AI_AGENT_APP_HOST_GENERIC_WORKER_FORBIDDEN", 500);
    if(Boolean(resources.designer)!==configuration.designerEnabled)throw agentAppError("AI_DESIGNER_CONFIGURATION_INVALID",500);
    if(Boolean(resources.tryOn)!==configuration.tryOnEnabled)throw agentAppError("AI_TRY_ON_CONFIGURATION_INVALID",500);
    if((resources.operationsEnabled===true)!==aiOperationsEnabled(environment)
      || (resources.designer && (resources.designer.operationsEnabled===true)!==aiOperationsEnabled(environment)))throw agentAppError("AI_OPERATIONS_CONFIGURATION_INVALID",500);
    assertPrivateStorageIdentity(configuration.storageIdentity, resources.storage.storageIdentity);
    const candidateSchema = createDesignerOrderHostSchemaVerifier({ environment, database });
    const verifySchema = async () => {
      if (candidateSchema) await candidateSchema.verify();
      else await verifyAgentAppSchema(database, designerEnabled, tryOnEnabled, configuration.heldAdjudicationEnabled, configuration.tryOnV2Enabled, configuration.managementEnabled);
      if (configuration.outputReviewResolutionEnabled) await verifyOutputReviewSchema(database);
    };
    const runtime = createAgentAppRuntime({ ...resources, outputReviewResolutionEnabled: configuration.outputReviewResolutionEnabled, timingSink: event => logger.info("agent_delivery_stage", { ...event }),
      confirmationTimingSink: event => logger.info("agent_confirmation_stage", { ...event }), database, tryOnV2Enabled: configuration.tryOnV2Enabled, workerId: configuration.workerId, policies: configuration.policies,
      async authenticate(request) {
        if (typeof request.headers.authorization !== "string" || !/^Bearer\s+[^\s]+$/iu.test(request.headers.authorization)) {
          throw agentAppError("AUTHENTICATION_REQUIRED", 401);
        }
        try { return await resources.authenticate(request); }
        catch (error) {
          if (error && typeof error === "object" && "code" in error && error.code === "ACCOUNT_ACCESS_DISABLED") {
            throw agentAppError("ACCOUNT_ACCESS_DISABLED", 403);
          }
          const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
          throw agentAppError(status === 401 || status === 403 ? "AUTHENTICATION_REQUIRED" : "AI_AGENT_APP_HOST_IDENTITY_UNAVAILABLE", status === 401 || status === 403 ? 401 : 503);
        }
      },
    });
    if(binding)await verifyAgentProcessLogin(database,binding);
    await verifySchema();
    await verifyAgentAppPrices(database, configuration.policies);
    // Await every check before cleanup even if one fails; none may race resource destruction.
    const checks = await Promise.allSettled([
      Promise.resolve().then(() => resources.creative.preflightSubmission()), Promise.resolve().then(() => resources.display.preflightSubmission()),
      Promise.resolve().then(() => resources.preflight(controller.signal)),
    ]);
    if (checks.some(result => result.status === "rejected")) throw agentAppError("AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED", 503);
    const generic = resources.createGenericWorker?.(runtime.genericGenerations);
    async function poll(): Promise<void> {
      try {
        await verifySchema();
        await verifyAgentAppPrices(database, configuration.policies);
        controller.signal.throwIfAborted();
        if(binding?.mode==="external"){
          lastSuccessAt=await currentAgentPass(database,binding,configuration.workerStaleMs);
          failed=lastSuccessAt===null;
          return;
        }
        const outcomes = await Promise.allSettled([
          Promise.resolve().then(() => runtime.scheduler.runOnce(controller.signal)), Promise.resolve().then(() => generic?.runOnce(controller.signal)),
        ]);
        const rejected = outcomes.flatMap(result => result.status === "rejected" ? [result.reason] : []);
        if (rejected.length) throw Object.assign(agentAppError("AI_AGENT_APP_HOST_WORKER_UNAVAILABLE", 503), { causes: rejected });
        await options.schedulerOwner?.report(true);
        lastSuccessAt = Date.now(); failed = false;
      } catch (error) {
        failed = true;
        if(options.schedulerOwner)try{await options.schedulerOwner.report(false);}catch{logger.warn("agent_scheduler_health_write_failed",{});}
        // Name what failed: the wrapper alone left the 2026-10-19 outage without a cause in the log.
        if (!stopping) logger.warn("agent_app_host_pass_failed", { error: serializeError(error, "AI_AGENT_APP_HOST_WORKER_UNAVAILABLE"),
          causes: passCauses(error).map(cause => serializeError(cause)) });
      } finally {
        pass = undefined;
        if (!stopping) timer = setTimeout(() => { pass = poll(); }, configuration.pollIntervalMs);
      }
    }
    const handleRequest = (req: IncomingMessage, res: ServerResponse) => track(async () => {
      try {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && url.pathname === "/api/health") { send(res, 200, { ok: true, status: stopping ? "stopping" : "alive" }); return; }
        if (stopping || stopped) throw agentAppError("AI_AGENT_APP_HOST_STOPPING", 503);
        if (!["GET", "HEAD", "OPTIONS", "DELETE"].includes(req.method ?? "")) assertAiServiceAdmissionCurrent(configuration.serviceAdmission);
        if (req.method === "POST" && /^\/api\/ai\/agent-tasks\/(creative|display|drafts\/[0-9a-f-]{36}\/submit)$/u.test(url.pathname) && !snapshot().ok) {
          throw agentAppError("AI_AGENT_APP_HOST_WORKER_UNAVAILABLE", 503);
        }
        for (const route of runtime.routes) if (await route({ req, res, url })) return;
        send(res, 404, { error: "接口不存在", code: "NOT_FOUND" });
      } catch (error) {
        const exposed = publicHostFailure(error);
        if (exposed !== error) throw Object.assign(exposed as Error, { cause: error });
        throw exposed;
      }
    });
    const readiness = () => track(async () => {
      const state = snapshot();
      if (!state.ok) return { ok: false, status: state.status, details: { schema: state.schema, worker: state.worker } };
      try {
        const health = await database.health();
        if (!health.reachable) throw agentAppError();
        await verifySchema();
        await verifyAgentAppPrices(database, configuration.policies);
        const current = snapshot();
        return { ok: current.ok, status: current.status, details: { schema: current.schema, worker: current.worker } };
      } catch { return { ok: false, status: "degraded", details: { code: "AI_AGENT_APP_HOST_DATABASE_UNAVAILABLE" } }; }
    });
    // Compare captured deployment targets without returning credentials or connection strings.
    // Injected resource factories remain trusted adapters, as with standalone host startup.
    function assertCompanionEnvironment(companion: Readonly<Record<string, string | undefined>>) {
      try {
        if (!profile || stopping || stopped || selectDesignerOrderHostProfile(companion)?.id !== profile.id) throw Error();
        // Public edge listener differs from this host's private listener only
        // under the independently verified deployment contract.
        loadAgentAppHostConfiguration(designerDeploymentEnabled(companion)
          ? { ...companion, API_HOST: "127.0.0.1", API_PORT: "0" } : companion);
        const targets = ["DATABASE_URL", "OIDC_ISSUER_URL", "OIDC_AUDIENCE", "OIDC_JWKS_URL"];
        if (targets.some(key => !environment[key] || environment[key] !== companion[key])) throw Error();
        if(aiOperationsEnabled(environment)!==aiOperationsEnabled(companion))throw Error();
        if (aiServiceAdmissionKeys.some(key => environment[key] !== companion[key])) throw Error();
        if ([...new Set([...Object.keys(environment), ...Object.keys(companion)])]
          .some(key => key.startsWith("AGENT_APP_") && environment[key] !== companion[key])) throw Error();
      } catch { throw agentAppError("AI_AGENT_APP_COMPANION_TARGET_MISMATCH", 503); }
    }
    api = createApiServer({ host: configuration.host, port: configuration.port, appOrigin: configuration.appOrigin,
      appEnv: "staging", nodeEnv: "development", trustedProxyHops: 0, shutdownTimeoutMs: configuration.shutdownTimeoutMs, logger,
      hooks: { initializeRequestContext, send, sendError(response, error) {
        sendError(response, publicHostFailure(error));
      } },
      readiness,
      // This same tracked/sanitized handler can be mounted by the ordinary App API.
      dispatch: binding?.mode==="worker" ? async (_req,res)=>{send(res,404,{code:"NOT_FOUND"});} : handleRequest,
    });
    await api.start();
    pass = poll();
    return Object.freeze({ address: api.server.address() as AddressInfo, snapshot, shutdown, handleRequest, readiness, assertCompanionEnvironment });
  } catch (error) {
    logger.error("agent_app_host_start_failed", { error: serializeError(error, "AI_AGENT_APP_HOST_START_FAILED") });
    await shutdown("startup-failed");
    throw agentAppError("AI_AGENT_APP_HOST_START_FAILED", 503);
  }
}
