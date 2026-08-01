import { describe, expect, it } from "vitest";

import { loadPostgresRuntimeConfiguration } from "../../server/bootstrap.ts";

describe("PostgreSQL runtime configuration", () => {
  it("requires a direct PostgreSQL connection string", () => {
    expect(() => loadPostgresRuntimeConfiguration({})).toThrow("DATABASE_URL is required");
  });

  it("applies bounded pool defaults and explicit overrides", () => {
    expect(loadPostgresRuntimeConfiguration({ DATABASE_URL: "postgresql://local/test" })).toEqual({
      databaseUrl: "postgresql://local/test",
      poolMax: 10,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 30_000,
    });
    expect(loadPostgresRuntimeConfiguration({
      DATABASE_URL: " postgresql://local/test ",
      POSTGRES_POOL_MAX: "20",
      POSTGRES_CONNECTION_TIMEOUT_MS: "7000",
      POSTGRES_IDLE_TIMEOUT_MS: "45000",
    })).toEqual({
      databaseUrl: "postgresql://local/test",
      poolMax: 20,
      connectionTimeoutMs: 7_000,
      idleTimeoutMs: 45_000,
    });
  });

  it("rejects invalid pool settings before opening a connection", () => {
    expect(() => loadPostgresRuntimeConfiguration({
      DATABASE_URL: "postgresql://local/test",
      POSTGRES_POOL_MAX: "0",
    })).toThrow("POSTGRES_POOL_MAX");
  });
});
