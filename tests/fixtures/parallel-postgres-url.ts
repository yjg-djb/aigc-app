import { POSTGRES_VERIFICATION_POLICY, postgresSuiteDatabase } from "../../scripts/postgres-verification-policy.ts";

const suites = {
  "storage-identity": "tests/integration/ai-private-storage-identity-postgres.test.ts",
  "cleanup-legacy": "tests/integration/ai-private-cleanup-legacy-queue-postgres.test.ts",
  "physical-commerce": "tests/integration/physical-commerce-candidate-postgres.test.ts",
  "ownership-operations": "tests/integration/ai-private-ownership-operations-postgres.test.ts",
  "physical-commerce-mobile": "tests/integration/physical-commerce-mobile-postgres.test.ts",
  "private-operations-runtime": "tests/integration/private-operations-runtime-postgres.test.ts",
} as const;

/** The owned runner verifies Docker ownership separately before passing this per-suite URL.
 * Keep standalone lane variables separate; never substitute an ambient DATABASE_URL. */
export function parallelPostgresUrl(kind: keyof typeof suites, environment: NodeJS.ProcessEnv): string | undefined {
  const value = environment.TEST_DATABASE_URL;
  if (value === undefined) return undefined;
  const index = POSTGRES_VERIFICATION_POLICY.suites.indexOf(suites[kind]);
  const invalid = () => new Error("PARALLEL_POSTGRES_RUNNER_INPUT_INVALID");
  if (index < 0 || environment.NODE_ENV !== "test" || environment.SKIP_LOCAL_ENV_FILE !== "true"
    || environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED !== "false") throw invalid();
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw invalid(); }
  const database = postgresSuiteDatabase(index);
  if (parsed.protocol !== "postgresql:" || parsed.username !== "postgres" || !/^[a-f0-9]{64}$/u.test(parsed.password)
    || parsed.hostname !== "127.0.0.1" || !/^[1-9][0-9]{0,4}$/u.test(parsed.port) || Number(parsed.port) > 65535
    || parsed.pathname !== `/${database}` || parsed.search || parsed.hash
    || value !== `postgresql://postgres:${parsed.password}@127.0.0.1:${parsed.port}/${database}`) throw invalid();
  return value;
}

/** Keep C3's synthetic standalone identity separate from the shared runner.
 * Canonical URLs also prevent query parameters from overriding the target. */
export function ownershipOperationsPostgresUrl(environment: NodeJS.ProcessEnv): string | undefined {
  const standalone = environment.C_OWNERSHIP_TEST_DATABASE_URL;
  if (standalone === undefined) return parallelPostgresUrl("ownership-operations", environment);
  const invalid = () => new Error("C_OWNERSHIP_ISOLATED_DATABASE_REQUIRED");
  let parsed: URL;
  try { parsed = new URL(standalone); } catch { throw invalid(); }
  if (parsed.protocol !== "postgresql:" || parsed.username !== "c_storage" || parsed.password !== "c_synthetic_only"
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "56433" || !/^\/[a-z_][a-z0-9_]{0,62}$/u.test(parsed.pathname)
    || parsed.search || parsed.hash || standalone !== `postgresql://c_storage:c_synthetic_only@127.0.0.1:56433${parsed.pathname}`) throw invalid();
  return standalone;
}

/** C4's standalone fixture and the coordinated runner both require their own exact local database. */
export function privateOperationsRuntimePostgresUrl(environment: NodeJS.ProcessEnv): string | undefined {
  const standalone = environment.C_RUNTIME_TEST_DATABASE_URL;
  if (standalone === undefined) return parallelPostgresUrl("private-operations-runtime", environment);
  const invalid = () => new Error("C_RUNTIME_ISOLATED_DATABASE_REQUIRED");
  let parsed: URL;
  try { parsed = new URL(standalone); } catch { throw invalid(); }
  if (parsed.protocol !== "postgresql:" || parsed.username !== "c_storage" || parsed.password !== "c_synthetic_only"
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "56434" || !/^\/c4_runtime(?:_[a-z0-9]+)?$/u.test(parsed.pathname)
    || parsed.search || parsed.hash || standalone !== `postgresql://c_storage:c_synthetic_only@127.0.0.1:56434${parsed.pathname}`) throw invalid();
  return standalone;
}
