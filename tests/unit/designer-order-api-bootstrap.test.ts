// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";

const database = vi.hoisted(() => ({
  loadPostgresRuntimeConfiguration: vi.fn(() => { throw Error("SYNTHETIC_DATABASE_CONFIGURATION_REACHED"); }),
  createPostgresRuntime: vi.fn(() => { throw Error("must not allocate database"); }),
}));
vi.mock("../../server/bootstrap.ts", () => database);
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); vi.resetModules(); });
// Each case re-imports the whole bootstrap graph after resetModules; a cold transform can exceed 5 s.
const BOOTSTRAP_IMPORT_TIMEOUT_MS = 30_000;

it.each([
  ["designer-orders-0138", "DESIGNER_ORDER_API_INTEGRATION_REQUIRED"],
  ["true", "DESIGNER_ORDER_HOST_PROFILE_INVALID"],
  ["designer-orders-0138 ", "DESIGNER_ORDER_HOST_PROFILE_INVALID"],
])("blocks direct bootstrap import with profile %s before database configuration", async (profile, code) => {
  for (const [key, value] of Object.entries(designerOrderHostProfileEnvironment())) vi.stubEnv(key, value);
  vi.stubEnv("CANDIDATE_DESIGNER_ORDER_HOST_PROFILE", profile);
  vi.stubEnv("DATABASE_URL", "synthetic-invalid-database");
  await expect(import("../../server/bootstrap.mjs")).rejects.toMatchObject({ code });
  expect(database.loadPostgresRuntimeConfiguration).not.toHaveBeenCalled();
  expect(database.createPostgresRuntime).not.toHaveBeenCalled();
}, BOOTSTRAP_IMPORT_TIMEOUT_MS);

it.each([undefined, "disabled"])("preserves the ordinary bootstrap path with profile %s", async profile => {
  vi.stubEnv("CANDIDATE_DESIGNER_ORDER_HOST_PROFILE", profile);
  vi.stubEnv("SKIP_LOCAL_ENV_FILE", "true");
  vi.stubEnv("APP_RUNTIME_MODE", "staging");
  vi.stubEnv("DATABASE_URL", "synthetic-invalid-database");
  await expect(import("../../server/bootstrap.mjs")).rejects.toThrow("SYNTHETIC_DATABASE_CONFIGURATION_REACHED");
  expect(database.loadPostgresRuntimeConfiguration).toHaveBeenCalledOnce();
  expect(database.createPostgresRuntime).not.toHaveBeenCalled();
}, BOOTSTRAP_IMPORT_TIMEOUT_MS);
