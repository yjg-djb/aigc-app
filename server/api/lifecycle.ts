import type { Server, ServerResponse } from "node:http";

import { serializeError,type Logger } from "./observability.ts";

export interface LifecycleSnapshot {
  readonly ready: boolean;
  readonly status: "starting" | "ready" | "stopping";
  readonly inFlightRequests: number;
}

export interface ShutdownResult {
  readonly forced: boolean;
  readonly inFlightRequests: number;
}

export interface ApiLifecycle {
  markReady(): void;
  snapshot(): LifecycleSnapshot;
  trackResponse(response: ServerResponse, probe?: boolean): void;
  shutdown(signal?: string): Promise<ShutdownResult>;
}

export function createApiLifecycle(
  server: Server,
  logger: Logger,
  shutdownTimeoutMs = 30_000,
): ApiLifecycle {
  let ready = false;
  let stopping = false;
  let inFlightRequests = 0;
  let shutdownPromise: Promise<ShutdownResult> | null = null;

  return {
    markReady() {
      if (!stopping) ready = true;
    },
    snapshot() {
      return {
        ready: ready && !stopping,
        status: stopping ? "stopping" : ready ? "ready" : "starting",
        inFlightRequests,
      };
    },
    trackResponse(response, probe = false) {
      if (probe) return;
      inFlightRequests += 1;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        inFlightRequests = Math.max(0, inFlightRequests - 1);
      };
      response.once("finish", release);
      response.once("close", release);
    },
    shutdown(signal = "manual") {
      if (shutdownPromise) return shutdownPromise;
      stopping = true;
      ready = false;
      logger.info("server_shutdown_started", { signal,inFlightRequests,shutdownTimeoutMs });
      shutdownPromise = new Promise(resolve => {
        let settled = false;
        const finish = (forced: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          logger.info("server_shutdown_completed", { signal,forced,inFlightRequests });
          resolve({ forced,inFlightRequests });
        };
        const timeout = setTimeout(() => {
          logger.warn("server_shutdown_forced", { signal,inFlightRequests,shutdownTimeoutMs });
          server.closeAllConnections();
          finish(true);
        }, shutdownTimeoutMs);
        server.close(error => {
          if (error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
            logger.error("server_shutdown_failed", { signal,error:serializeError(error,"SERVER_SHUTDOWN_FAILED") });
          }
          finish(false);
        });
      });
      return shutdownPromise;
    },
  };
}
