import type { AddressInfo } from "node:net";
import { createApiServer, type ApiServerRuntime } from "../api/server.ts";
import { initializeRequestContext, send, sendError } from "../api/http.mjs";
import type { Logger } from "../api/observability.ts";
import { selectDesignerOrderHostProfile } from "./designer-order-host-profile.ts";
import { createDesignerOrderRuntimeCandidate } from "./designer-order-runtime.ts";
import { createDesignerOrderResourceFactory, type DesignerOrderResourceOptions } from "./designer-order-resources.ts";
import { loadDesignerOrderResourceConfiguration } from "./designer-order-configuration.ts";

export interface DesignerOrderApiHostOptions {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly host: "127.0.0.1" | "::1";
  readonly port: number;
  readonly shutdownTimeoutMs?: number;
  readonly logger?: Logger;
  readonly openResources: Parameters<typeof createDesignerOrderRuntimeCandidate>[0]["openResources"];
}
const unavailable = (code = "DESIGNER_ORDER_API_HOST_UNAVAILABLE") => Object.assign(
  Error("设计订单接口服务未就绪"), { code, statusCode: 503 },
);

/** Independent loopback acceptance host. No legacy bootstrap, migration, worker or signal handler. */
export async function startDesignerOrderApiHost(options: DesignerOrderApiHostOptions) {
  const environment = Object.freeze({ ...options.environment });
  const profile = selectDesignerOrderHostProfile(environment);
  if (!profile) return null;
  const { host, port, logger, openResources } = options;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? 1000;
  if (!["127.0.0.1", "::1"].includes(host) || !Number.isInteger(port) || port < 0 || port > 65535
    || !Number.isInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1 || shutdownTimeoutMs > 30000) throw unavailable();
  // Runtime verifies the exact 0138 ledger and resource policy before a socket exists.
  const runtime = await createDesignerOrderRuntimeCandidate({ environment, openResources });
  if (!runtime) throw unavailable();
  let api: ApiServerRuntime | undefined, stopping = false, shutdownPromise: Promise<void> | undefined;
  const readiness = async () => {
    const state = await runtime.readiness();
    return { ok: !stopping && state.ready, status: stopping ? "stopping" : state.status,
      details: { schema: profile.schema, privateObjectRead: state.privateObjectRead } };
  };
  const shutdown = () => {
    if (!shutdownPromise) {
      stopping = true;
      shutdownPromise = (async () => {
        // Cancel runtime work immediately; socket drain alone cannot settle database work.
        const results = await Promise.allSettled([runtime.close(), api?.shutdown("designer-order-host")]);
        if (results.some(result => result.status === "rejected")) throw unavailable("DESIGNER_ORDER_API_HOST_CLOSE_FAILED");
      })();
    }
    return shutdownPromise;
  };
  try {
    api = createApiServer({ host, port, shutdownTimeoutMs, logger, nodeEnv: "development", appEnv: "staging",
      hooks: { initializeRequestContext, send, sendError }, readiness,
      async dispatch(req, res) {
        if (stopping) throw unavailable();
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && url.pathname === "/api/health") { send(res, 200, { ok: true, status: "alive", schema: profile.schema }); return; }
        for (const route of runtime.routes) if (await route({ req, res, url })) return;
        send(res, 404, { code: "NOT_FOUND", error: "接口不存在" });
      },
    });
    await api.start();
    return Object.freeze({ address: Object.freeze({ ...api.server.address() as AddressInfo }), readiness, shutdown });
  } catch {
    await shutdown();
    throw unavailable();
  }
}

/** Explicit dedicated configuration; disabled profile never parses secrets or opens resources. */
export function startConfiguredDesignerOrderApiHost(options: Omit<DesignerOrderApiHostOptions, "openResources"> & {
  readonly transports?: DesignerOrderResourceOptions["transports"];
}) {
  const environment = Object.freeze({ ...options.environment }), transports = Object.freeze({ ...options.transports });
  return startDesignerOrderApiHost({ ...options, environment,
    openResources: configuration => createDesignerOrderResourceFactory({ configuration: loadDesignerOrderResourceConfiguration(environment), transports })(configuration),
  });
}
