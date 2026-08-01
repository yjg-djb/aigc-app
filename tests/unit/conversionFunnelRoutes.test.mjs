import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { handleConversionFunnelRoutes } from "../../server/routes/conversion-funnel.mjs";

function responseRecorder() {
  return {
    statusCode:0,
    headers:{},
    payload:"",
    writeHead(statusCode, headers) {
      this.statusCode=statusCode;
      this.headers=headers;
    },
    end(payload) {
      this.payload=payload;
    },
  };
}

function request(body) {
  const req=Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method="POST";
  req.headers={ "content-type":"application/json" };
  req.requestId="conversion-request-1234";
  return req;
}

describe("conversion funnel routes", () => {
  it("requires account consent and persists only the normalized batch", async () => {
    const persistBatch=vi.fn().mockResolvedValue({ storage:"database",persisted:1 });
    const res=responseRecorder();
    await handleConversionFunnelRoutes(
      request({
        schema_version:1,
        events:[{
          name:"creation_started",
          route_group:"product_detail",
          source_group:"product_detail",
          quantity:1,
          user_id:"must-not-persist",
        }],
      }),
      res,
      new URL("http://localhost/api/telemetry/funnel"),
      {
        resolveUser:vi.fn().mockResolvedValue({ id:"account-user" }),
        hasConsent:vi.fn().mockResolvedValue(true),
        persistBatch,
      },
    );
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.payload)).toEqual({ accepted:1 });
    expect(persistBatch.mock.calls[0][0]).toEqual({
      schema_version:1,
      events:[{
        name:"creation_started",
        route_group:"product_detail",
        source_group:"product_detail",
        quantity:1,
      }],
    });
    expect(persistBatch.mock.calls[0][1]).toMatchObject({ userId:"account-user" });
    expect(JSON.stringify(persistBatch.mock.calls[0][0])).not.toContain("account-user");
  });

  it("accepts zero events and performs no write when consent is disabled", async () => {
    const persistBatch=vi.fn();
    const res=responseRecorder();
    await handleConversionFunnelRoutes(
      request({
        schema_version:1,
        events:[{
          name:"checkout_started",
          route_group:"checkout",
          source_group:"checkout",
          quantity:1,
        }],
      }),
      res,
      new URL("http://localhost/api/telemetry/funnel"),
      {
        resolveUser:vi.fn().mockResolvedValue({ id:"account-user" }),
        hasConsent:vi.fn().mockResolvedValue(false),
        persistBatch,
      },
    );
    expect(JSON.parse(res.payload)).toEqual({ accepted:0 });
    expect(persistBatch).not.toHaveBeenCalled();
  });

  it("protects the admin rollup with the observability permission", async () => {
    const authorizeAdmin=vi.fn().mockResolvedValue({ user:{ id:"admin" } });
    const loadSnapshot=vi.fn().mockResolvedValue({ status:"awaiting_data" });
    const req={ method:"GET",headers:{} };
    const res=responseRecorder();
    await handleConversionFunnelRoutes(
      req,
      res,
      new URL("http://localhost/api/admin/operations/funnel?windowDays=7"),
      { authorizeAdmin,loadSnapshot },
    );
    expect(authorizeAdmin).toHaveBeenCalledWith(req);
    expect(loadSnapshot).toHaveBeenCalledWith("7");
    expect(JSON.parse(res.payload)).toEqual({ status:"awaiting_data" });
  });
});
