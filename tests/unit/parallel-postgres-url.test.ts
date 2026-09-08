import { describe, expect, it } from "vitest";
import { ownershipOperationsPostgresUrl, parallelPostgresUrl, privateOperationsRuntimePostgresUrl } from "../fixtures/parallel-postgres-url.ts";

const environment = { NODE_ENV: "test", SKIP_LOCAL_ENV_FILE: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false" };
const url = `postgresql://postgres:${"b".repeat(64)}@127.0.0.1:55499/ido_contract_16`;
describe("parallel PostgreSQL runner boundary", () => {
  it("does not inherit a production connection or lane secret when the owned runner did not provide a URL", () => {
    expect(parallelPostgresUrl("storage-identity", { DATABASE_URL: "postgresql://private-production", C_STORAGE_TEST_DATABASE_URL: "private-lane" })).toBeUndefined();
  });
  it("binds each suite to its distinct database without changing the runner credential", () => {
    for (const [kind, suffix] of [["storage-identity", "16"], ["cleanup-legacy", "17"], ["physical-commerce", "18"],
      ["ownership-operations", "19"], ["physical-commerce-mobile", "20"], ["private-operations-runtime", "21"]] as const) {
      const value = url.replace("_16", `_${suffix}`);
      expect(parallelPostgresUrl(kind, { ...environment, TEST_DATABASE_URL: value })).toBe(value);
      const foreignSuite = url.replace("_16", suffix === "16" ? "_20" : "_16");
      expect(() => parallelPostgresUrl(kind, { ...environment, TEST_DATABASE_URL: foreignSuite }))
        .toThrow("PARALLEL_POSTGRES_RUNNER_INPUT_INVALID");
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
  it("lets C3 use its verified runner database without requiring the standalone lane credentials", () => {
    const value = url.replace("_16", "_19");
    expect(ownershipOperationsPostgresUrl({ ...environment, TEST_DATABASE_URL: value })).toBe(value);
    expect(ownershipOperationsPostgresUrl({ DATABASE_URL: "postgresql://private-production" })).toBeUndefined();
    expect(() => ownershipOperationsPostgresUrl({ ...environment, TEST_DATABASE_URL: url }))
      .toThrow("PARALLEL_POSTGRES_RUNNER_INPUT_INVALID");
  });
  it("binds C4 to its owned runner database or the exact standalone fixture without fallback", () => {
    const value = url.replace("_16", "_21");
    expect(privateOperationsRuntimePostgresUrl({ ...environment, TEST_DATABASE_URL: value })).toBe(value);
    expect(privateOperationsRuntimePostgresUrl({ DATABASE_URL: "postgresql://private-production" })).toBeUndefined();
    const standalone = "postgresql://c_storage:c_synthetic_only@127.0.0.1:56434/c4_runtime_rehearsal";
    expect(privateOperationsRuntimePostgresUrl({ C_RUNTIME_TEST_DATABASE_URL: standalone })).toBe(standalone);
    for (const invalid of ["", standalone + "?host=elsewhere", standalone + "#fragment", standalone.replace("56434", "56433"),
      standalone.replace("127.0.0.1", "localhost"), standalone.replace("c4_runtime_rehearsal", "production"),
      standalone.replace("c_synthetic_only", "inherited"), standalone.replace("c4_runtime", "c4%5fruntime")]) {
      expect(() => privateOperationsRuntimePostgresUrl({ ...environment, TEST_DATABASE_URL: value, C_RUNTIME_TEST_DATABASE_URL: invalid }))
        .toThrow("C_RUNTIME_ISOLATED_DATABASE_REQUIRED");
    }
    expect(() => privateOperationsRuntimePostgresUrl({ ...environment, TEST_DATABASE_URL: url })).toThrow("PARALLEL_POSTGRES_RUNNER_INPUT_INVALID");
  });
  it("preserves C3's explicitly selected standalone lane without inheriting the runner URL", () => {
    const value = "postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/ownership_test";
    expect(ownershipOperationsPostgresUrl({ C_OWNERSHIP_TEST_DATABASE_URL: value, TEST_DATABASE_URL: "unrelated" })).toBe(value);
  });
  it("rejects a malformed explicit C3 lane instead of falling back to an otherwise valid runner", () => {
    for (const value of ["", "postgresql://private-production", "postgresql://c_storage:c_synthetic_only@localhost:56433/ownership_test",
      "postgresql://c_storage:c_synthetic_only@127.0.0.1:56432/ownership_test",
      "postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/ownership_test?host=elsewhere",
      "postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/ownership_test#fragment",
      "postgresql://c_storage:other@127.0.0.1:56433/ownership_test",
      "postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/ownership%5ftest",
      "postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/../ownership_test",
      "postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/"]) {
      expect(() => ownershipOperationsPostgresUrl({ ...environment, TEST_DATABASE_URL: url.replace("_16", "_19"), C_OWNERSHIP_TEST_DATABASE_URL: value }))
        .toThrow("C_OWNERSHIP_ISOLATED_DATABASE_REQUIRED");
    }
  });
});
