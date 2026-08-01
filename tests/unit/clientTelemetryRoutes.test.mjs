import { Readable } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";

import { handleClientTelemetryRoutes } from "../../server/routes/client-telemetry.mjs";
import { resetExperienceObservabilityForTests } from "../../server/services/experience-observability.mjs";

function responseRecorder() {
  return {
    statusCode:0,
    headers:{},
    payload:"",
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(payload) {
      this.payload = payload;
    },
  };
}

beforeEach(() => {
  resetExperienceObservabilityForTests();
});

describe("client telemetry route", () => {
  it("accepts a small anonymous privacy-safe batch", async () => {
    let persisted = null;
    const req = Readable.from([Buffer.from(JSON.stringify({
      schema_version:1,
      events:[{
        name:"api_latency",
        route_group:"market",
        api_surface:"catalog",
        outcome:"success",
        value:128,
      }],
    }))]);
    req.method = "POST";
    req.headers = { "content-type":"application/json" };
    req.requestId = "telemetry-request-1234";
    const res = responseRecorder();

    await handleClientTelemetryRoutes(
      req,
      res,
      new URL("http://localhost/api/telemetry/client"),
      {
        persistBatch:async (batch, context) => {
          persisted = { batch,context };
          return { storage:"database",persisted:batch.events.length };
        },
      },
    );

    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.payload)).toEqual({ accepted:1 });
    expect(persisted).toMatchObject({
      batch:{events:[{name:"api_latency",route_group:"market"}]},
      context:{requestId:"telemetry-request-1234"},
    });
  });

  it("rejects non-JSON telemetry before reading a body", async () => {
    const req = Readable.from([Buffer.from("metric=lcp")]);
    req.method = "POST";
    req.headers = { "content-type":"text/plain" };
    const res = responseRecorder();

    await expect(handleClientTelemetryRoutes(
      req,
      res,
      new URL("http://localhost/api/telemetry/client"),
    )).rejects.toMatchObject({
      statusCode:415,
      code:"CLIENT_TELEMETRY_CONTENT_TYPE_INVALID",
    });
  });
});
