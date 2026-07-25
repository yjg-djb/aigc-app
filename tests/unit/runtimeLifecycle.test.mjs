import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import {
  createApiLifecycle,
  isRuntimeProbe,
} from "../../server/runtime-lifecycle.mjs";

class FakeServer extends EventEmitter {
  closeCallback = null;
  closeCalls = 0;
  forcedCloseCalls = 0;

  close(callback) {
    this.closeCalls += 1;
    this.closeCallback = callback;
  }

  completeClose(error) {
    this.closeCallback?.(error);
  }

  closeAllConnections() {
    this.forcedCloseCalls += 1;
  }
}

function createLogger() {
  const records = [];
  return {
    records,
    logger: {
      info: (event, details) => records.push({ level: "info", event, details }),
      warn: (event, details) => records.push({ level: "warn", event, details }),
      error: (event, details) => records.push({ level: "error", event, details }),
    },
  };
}

describe("API runtime lifecycle", () => {
  it("marks readiness false before draining tracked requests", async () => {
    const server = new FakeServer();
    const { logger, records } = createLogger();
    const lifecycle = createApiLifecycle({
      server,
      logger,
      shutdownTimeoutMs: 1000,
    });
    const firstResponse = new EventEmitter();
    const secondResponse = new EventEmitter();

    expect(lifecycle.snapshot()).toEqual({
      ready: false,
      status: "starting",
      inFlightRequests: 0,
    });
    lifecycle.markReady();
    lifecycle.trackResponse(firstResponse);
    lifecycle.trackResponse(secondResponse);
    expect(lifecycle.snapshot()).toMatchObject({
      ready: true,
      status: "ready",
      inFlightRequests: 2,
    });

    const shutdown = lifecycle.shutdown("SIGTERM");
    expect(lifecycle.snapshot()).toMatchObject({
      ready: false,
      status: "stopping",
      inFlightRequests: 2,
    });
    expect(server.closeCalls).toBe(1);

    firstResponse.emit("finish");
    secondResponse.emit("close");
    server.completeClose();

    await expect(shutdown).resolves.toEqual({
      forced: false,
      inFlightRequests: 0,
    });
    expect(records).toEqual([
      expect.objectContaining({
        level: "info",
        event: "server_shutdown_started",
      }),
      expect.objectContaining({
        level: "info",
        event: "server_shutdown_completed",
      }),
    ]);
  });

  it("forces remaining connections closed after the configured timeout", async () => {
    vi.useFakeTimers();
    try {
      const server = new FakeServer();
      const { logger, records } = createLogger();
      const lifecycle = createApiLifecycle({
        server,
        logger,
        shutdownTimeoutMs: 250,
      });
      const response = new EventEmitter();
      lifecycle.markReady();
      lifecycle.trackResponse(response);

      const shutdown = lifecycle.shutdown("SIGINT");
      await vi.advanceTimersByTimeAsync(250);

      await expect(shutdown).resolves.toEqual({
        forced: true,
        inFlightRequests: 1,
      });
      expect(server.forcedCloseCalls).toBe(1);
      expect(records).toContainEqual(expect.objectContaining({
        level: "warn",
        event: "server_shutdown_forced",
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("recognizes only lifecycle probes", () => {
    expect(isRuntimeProbe("/api/health")).toBe(true);
    expect(isRuntimeProbe("/api/health/ready")).toBe(true);
    expect(isRuntimeProbe("/api/health/worker")).toBe(false);
    expect(isRuntimeProbe("/api/orders")).toBe(false);
  });
});
