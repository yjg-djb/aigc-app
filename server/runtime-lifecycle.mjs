const PROBE_PATHS = new Set([
  "/api/health",
  "/api/health/ready",
]);

function shutdownErrorDetails(error) {
  return {
    name: String(error?.name || "Error"),
    message: String(error?.message || "HTTP server close failed"),
    ...(error?.code ? { code: String(error.code) } : {}),
  };
}

export function isRuntimeProbe(path) {
  return PROBE_PATHS.has(path);
}

export function createApiLifecycle({
  server,
  logger,
  shutdownTimeoutMs = 30000,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  let ready = false;
  let stopping = false;
  let inFlightRequests = 0;
  let shutdownPromise = null;
  const sockets = new Set();

  server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  function snapshot() {
    return {
      ready: ready && !stopping,
      status: stopping ? "stopping" : ready ? "ready" : "starting",
      inFlightRequests,
    };
  }

  function markReady() {
    if (!stopping) ready = true;
  }

  function trackResponse(res, { probe = false } = {}) {
    if (probe) return;
    inFlightRequests += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      inFlightRequests = Math.max(0, inFlightRequests - 1);
    };
    res.once("finish", release);
    res.once("close", release);
  }

  function closeOpenConnections() {
    if (typeof server.closeAllConnections === "function") {
      server.closeAllConnections();
      return;
    }
    for (const socket of sockets) socket.destroy();
  }

  function shutdown(signal = "manual") {
    if (shutdownPromise) return shutdownPromise;
    stopping = true;
    ready = false;
    logger.info("server_shutdown_started", {
      signal,
      in_flight_requests: inFlightRequests,
      shutdown_timeout_ms: shutdownTimeoutMs,
    });

    shutdownPromise = new Promise((resolve, reject) => {
      let settled = false;
      let forced = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeoutFn(timeout);
        if (error) {
          logger.error("server_shutdown_failed", {
            signal,
            error: shutdownErrorDetails(error),
          });
          reject(error);
          return;
        }
        logger.info("server_shutdown_completed", {
          signal,
          forced,
          in_flight_requests: inFlightRequests,
        });
        resolve({ forced, inFlightRequests });
      };
      const timeout = setTimeoutFn(() => {
        forced = true;
        logger.warn("server_shutdown_forced", {
          signal,
          in_flight_requests: inFlightRequests,
          shutdown_timeout_ms: shutdownTimeoutMs,
        });
        closeOpenConnections();
        finish();
      }, shutdownTimeoutMs);

      try {
        server.close(error => {
          if (error?.code === "ERR_SERVER_NOT_RUNNING") {
            finish();
            return;
          }
          finish(error);
        });
      } catch (error) {
        if (error?.code === "ERR_SERVER_NOT_RUNNING") {
          finish();
          return;
        }
        finish(error);
      }
    });

    return shutdownPromise;
  }

  return {
    isStopping: () => stopping,
    markReady,
    shutdown,
    snapshot,
    trackResponse,
  };
}
