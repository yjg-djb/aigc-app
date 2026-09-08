import { describe, expect, it } from "vitest";
import { parallelPostgresUrl } from "../fixtures/parallel-postgres-url.ts";

const environment = { NODE_ENV: "test", SKIP_LOCAL_ENV_FILE: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false" };
const url = `postgresql://postgres:${"b".repeat(64)}@127.0.0.1:55499/ido_contract_16`;
describe("parallel PostgreSQL runner boundary", () => {
  it("does not inherit a production connection or lane secret when the owned runner did not provide a URL", () => {
    expect(parallelPostgresUrl("storage-identity", { DATABASE_URL: "postgresql://private-production", C_STORAGE_TEST_DATABASE_URL: "private-lane" })).toBeUndefined();
  });
  it("binds each suite to its distinct database without changing the runner credential", () => {
    for (const [kind, suffix] of [["storage-identity", "16"], ["cleanup-legacy", "17"], ["physical-commerce", "18"]] as const) {
      const value = url.replace("_16", `_${suffix}`);
      expect(parallelPostgresUrl(kind, { ...environment, TEST_DATABASE_URL: value })).toBe(value);
    }
  });
  it.each([
    url.replace("127.0.0.1", "db.example.test"), url.replace("postgresql:", "postgres:"),
    url.replace("_16", "_17"), url.replace("ido_contract_16", "production"),
    url.replace(":" + "b".repeat(64), ":inherited-secret"), url + "?sslmode=disable", url + "#fragment",
    url.replace(":55499", ":0"), url.replace(":55499", ":65536"), url.replace("@127.0.0.1", "@localhost"),
  ])("rejects non-runner targets without exposing their connection strings", value => {
    expect(() => parallelPostgresUrl("storage-identity", { ...environment, TEST_DATABASE_URL: value }))
      .toThrow("PARALLEL_POSTGRES_RUNNER_INPUT_INVALID");
  });
  it.each(["NODE_ENV", "SKIP_LOCAL_ENV_FILE", "AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED"])("requires the runner boundary %s", key => {
    expect(() => parallelPostgresUrl("storage-identity", { ...environment, TEST_DATABASE_URL: url, [key]: undefined }))
      .toThrow("PARALLEL_POSTGRES_RUNNER_INPUT_INVALID");
  });
});
