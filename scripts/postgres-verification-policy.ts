/** Reviewed inventory: discovery must match exactly before Docker is touched. */
export const POSTGRES_VERIFICATION_POLICY = Object.freeze({
  protocol: "owned-local-container-per-suite-database-v1",
  image: "postgres:16",
  ownerLabel: "io.ido.postgres-verification",
  // Intentional inventory review is required when tests are added/removed; .only cannot masquerade as a full run.
  // 2026-11-08 re-review: only increases (tests added since the last successful run); no .only anywhere.
  expectedTests: [16, 13, 53, 9, 20, 227, 15, 13, 24, 6, 18, 4, 246, 11, 7, 8, 2, 1, 36, 3, 30, 11],
  suites: [
    "tests/integration/postgres-runtime.test.ts",
    "tests/integration/public-catalog-postgres.test.ts",
    "tests/integration/account-postgres.test.ts",
    "tests/integration/merchant-catalog-postgres.test.ts",
    "tests/integration/product-governance-postgres.test.ts",
    "tests/integration/ai-generation-postgres.test.ts",
    "tests/integration/commerce-postgres.test.ts",
    "tests/integration/content-community-postgres.test.ts",
    "tests/integration/after-sales-settlement-postgres.test.ts",
    "tests/integration/platform-governance-postgres.test.ts",
    "tests/integration/observability-postgres.test.ts",
    "tests/integration/notification-postgres.test.ts",
    "tests/integration/payment-authority-postgres.test.ts",
    "tests/integration/refund-inventory-authority-postgres.test.ts",
    "tests/integration/refund-inventory-compensation-postgres.test.ts",
    "tests/integration/refund-inventory-operations-postgres.test.ts",
    "tests/integration/ai-private-storage-identity-postgres.test.ts",
    "tests/integration/ai-private-cleanup-legacy-queue-postgres.test.ts",
    "tests/integration/physical-commerce-candidate-postgres.test.ts",
    "tests/integration/ai-private-ownership-operations-postgres.test.ts",
    "tests/integration/physical-commerce-mobile-postgres.test.ts",
    "tests/integration/private-operations-runtime-postgres.test.ts",
  ],
  // Reviewed suites that pin their own local databases instead of this runner (agent_app 56437/25437, experience 56448,
  // c_storage 56432/56433, display 56435/56436, agent_upgrade 56439, or a fixture's own URL). This runner does not run
  // them; each lane is run against its own database. Listing them keeps the inventory exact: a new PostgreSQL suite must
  // be added to exactly one of the two lists (2026-11-08: the runner had refused every run since these lanes appeared).
  standaloneSuites: [
    "tests/integration/account-deletion-runtime-roles-postgres.test.ts",
    "tests/integration/agent-scheduler-asset-cleanup-postgres.test.ts",
    "tests/integration/agent-scheduler-execution-postgres.test.ts",
    "tests/integration/agent-scheduler-jobs-postgres.test.ts",
    "tests/integration/agent-task-funding-postgres.test.ts",
    "tests/integration/ai-experience-launch-postgres.test.ts",
    "tests/integration/cancel-production-exclusion-postgres.test.ts",
    "tests/integration/crowdfunding-purchase-postgres.test.ts",
    "tests/integration/daily30-tool-postgres.test.ts",
    "tests/integration/designer-consumer-task-read-postgres.test.ts",
    "tests/integration/designer-funding-postgres.test.ts",
    "tests/integration/migration0149-postgres.test.ts",
    "tests/integration/platform-supervision-experience-postgres.test.ts",
    "tests/integration/rectification-rls-postgres.test.ts",
    "tests/integration/specialist-source-grants-postgres.test.ts",
    "tests/integration/account-deletion-execution-postgres.test.ts",
    "tests/integration/after-sale-refund-eligibility-postgres.test.ts",
    "tests/integration/after-sales-action-receipt-postgres.test.ts",
    "tests/integration/after-sales-approved-amount-postgres.test.ts",
    "tests/integration/agent-app-api-postgres.test.ts",
    "tests/integration/agent-app-draft-postgres.test.ts",
    "tests/integration/agent-app-failure-postgres.test.ts",
    "tests/integration/agent-app-history-postgres.test.ts",
    "tests/integration/agent-app-host-postgres.test.ts",
    "tests/integration/agent-app-media-postgres.test.ts",
    "tests/integration/agent-app-progress-postgres.test.ts",
    "tests/integration/agent-app-python-e2e-postgres.test.ts",
    "tests/integration/agent-app-runtime-postgres.test.ts",
    "tests/integration/agent-app-termination-postgres.test.ts",
    "tests/integration/agent-app-upgrade-postgres.test.ts",
    "tests/integration/agent-company-assets-postgres.test.ts",
    "tests/integration/agent-confirmation-postgres.test.ts",
    "tests/integration/agent-held-adjudication-postgres.test.ts",
    "tests/integration/agent-output-review-host-postgres.test.ts",
    "tests/integration/agent-output-review-postgres.test.ts",
    "tests/integration/agent-output-review-rollback-postgres.test.ts",
    "tests/integration/agent-safety-review-postgres.test.ts",
    "tests/integration/ai-experience-policy-postgres.test.ts",
    "tests/integration/ai-experience-runtime-postgres.test.ts",
    "tests/integration/ai-operations-activation-postgres.test.ts",
    "tests/integration/ai-operations-installation-postgres.test.ts",
    "tests/integration/ai-operations-postgres.test.ts",
    "tests/integration/ai-private-capabilities-postgres.test.ts",
    "tests/integration/ai-quota-lifecycle-postgres.test.ts",
    "tests/integration/ai-worker-private-scope-postgres.test.ts",
    "tests/integration/category-governance-postgres.test.ts",
    "tests/integration/confirmed-design-postgres.test.ts",
    "tests/integration/content-author-store-postgres.test.ts",
    "tests/integration/content-mutation-receipt-postgres.test.ts",
    "tests/integration/content-recommendation-postgres.test.ts",
    "tests/integration/content-related-products-postgres.test.ts",
    "tests/integration/content-video-asset-role-postgres.test.ts",
    "tests/integration/creative-material-postgres.test.ts",
    "tests/integration/crowdfunding-postgres.test.ts",
    "tests/integration/custom-purchase-migration-forks-postgres.test.ts",
    "tests/integration/designer-app-upgrade-postgres.test.ts",
    "tests/integration/designer-atomic-migration-postgres.test.ts",
    "tests/integration/designer-input-termination-postgres.test.ts",
    "tests/integration/designer-maintenance-migration-postgres.test.ts",
    "tests/integration/designer-maintenance-readback-postgres.test.ts",
    "tests/integration/designer-purchase-scope-postgres.test.ts",
    "tests/integration/designer-purchase-source-postgres.test.ts",
    "tests/integration/designer-reference-http-postgres.test.ts",
    "tests/integration/designer-reference-postgres.test.ts",
    "tests/integration/designer-session-postgres.test.ts",
    "tests/integration/designer-workspace-postgres.test.ts",
    "tests/integration/display-account-erasure-postgres.test.ts",
    "tests/integration/display-agent-result-postgres.test.ts",
    "tests/integration/display-agent-submission-postgres.test.ts",
    "tests/integration/display-product-ledger-postgres.test.ts",
    "tests/integration/display-release-api-start-postgres.test.ts",
    "tests/integration/display-release-host-postgres.test.ts",
    "tests/integration/display-source-erasure-postgres.test.ts",
    "tests/integration/display-try-on-postgres.test.ts",
    "tests/integration/display-try-on-v2-postgres.test.ts",
    "tests/integration/flow-records-readonly-postgres.test.ts",
    "tests/integration/identity-profile-sync-postgres.test.ts",
    "tests/integration/management-account-domains-postgres.test.ts",
    "tests/integration/management-app-joint-postgres.test.ts",
    "tests/integration/management-app-upgrade-postgres.test.ts",
    "tests/integration/management-dashboard-postgres.test.ts",
    "tests/integration/management-operations-postgres.test.ts",
    "tests/integration/management-registration-concurrency-postgres.test.ts",
    "tests/integration/market-following-postgres.test.ts",
    "tests/integration/message-business-chain-postgres.test.ts",
    "tests/integration/message-center-postgres.test.ts",
    "tests/integration/mobile-native-auth-postgres.test.ts",
    "tests/integration/order-expiry-postgres.test.ts",
    "tests/integration/order-receipt-postgres.test.ts",
    "tests/integration/output-review-after-experience-runtime-postgres.test.ts",
    "tests/integration/person-photo-journal-ack-postgres.test.ts",
    "tests/integration/person-photo-review-recovery-postgres.test.ts",
    "tests/integration/phone-registration-postgres.test.ts",
    "tests/integration/platform-supervision-postgres.test.ts",
    "tests/integration/public-content-entity-postgres.test.ts",
    "tests/integration/public-search-privacy-postgres.test.ts",
    "tests/integration/publication-material-maintenance-postgres.test.ts",
    "tests/integration/purchase-maintenance-pipes-postgres.test.ts",
    "tests/integration/purchase-maintenance-postgres.test.ts",
    "tests/integration/purchase-overlay-rehearsal-postgres.test.ts",
    "tests/integration/refund-finance-authorization-postgres.test.ts",
    "tests/integration/refund-fulfillment-amount-postgres.test.ts",
    "tests/integration/refund-inventory-recovery-postgres.test.ts",
    "tests/integration/refund-order-item-amount-postgres.test.ts",
    "tests/integration/refund-order-projection-postgres.test.ts",
    "tests/integration/review-policy-drain-postgres.test.ts",
    "tests/integration/saved-work-object-audit-postgres.test.ts",
    "tests/integration/saved-work-retention-postgres.test.ts",
    "tests/integration/saved-work-rollout-postgres.test.ts",
    "tests/integration/store-onboarding-postgres.test.ts",
    "tests/integration/try-on-work-order-postgres.test.ts",
    "tests/integration/unified-release-sql-postgres.test.ts",
    "tests/integration/vehicle-product-admission-postgres.test.ts",
    "tests/integration/viewing-history-postgres.test.ts",
    "tests/integration/wearable-slots-postgres.test.ts",
  ],
} as const);

export function validatePostgresInventory(discovered: readonly string[]): boolean {
  const runner: readonly string[] = POSTGRES_VERIFICATION_POLICY.suites, standalone: readonly string[] = POSTGRES_VERIFICATION_POLICY.standaloneSuites;
  const expected = [...runner, ...standalone];
  return new Set(expected).size === expected.length && new Set(discovered).size === expected.length
    && discovered.length === expected.length && discovered.every(file => expected.includes(file));
}

/** Only OS/tool lookup variables cross the boundary, never caller DB/provider configuration. */
export function isolatedProcessEnvironment(source: NodeJS.ProcessEnv): Partial<NodeJS.ProcessEnv> {
  const allowed = new Set(["path", "systemroot", "windir", "comspec", "pathext", "temp", "tmp", "tmpdir",
    "userprofile", "appdata", "localappdata", "home"]);
  return Object.fromEntries(Object.entries(source).filter(([key, value]) => allowed.has(key.toLowerCase()) && value !== undefined));
}

export function localDockerEndpoint(value: unknown): string {
  if (typeof value !== "string" || !["npipe:////./pipe/dockerDesktopLinuxEngine", "npipe:////./pipe/docker_engine",
    "unix:///var/run/docker.sock"].includes(value)) throw new Error("DOCKER_ENDPOINT_NOT_LOCAL");
  return value;
}

export function postgresSuiteDatabase(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= POSTGRES_VERIFICATION_POLICY.suites.length) throw new Error("SUITE_INDEX_INVALID");
  // Runtime deliberately verifies this name; all other suites get separate databases.
  return index === 0 ? "aigc_app_test" : `ido_contract_${String(index).padStart(2, "0")}`;
}

export type OwnedContainer = { id: string; name: string; executionId: string; imageId: string };
export function assertOwnedContainer(value: unknown, owned: OwnedContainer): void {
  const item = value as { Id?: unknown; Name?: unknown; Image?: unknown; Config?: { Labels?: Record<string, unknown> };
    HostConfig?: { Binds?: unknown; Tmpfs?: Record<string, unknown> }; Mounts?: { Type?: unknown; Destination?: unknown }[] };
  if (!item || !/^[a-f0-9]{64}$/u.test(owned.id) || !/^ido-pg-[a-f0-9-]{36}$/u.test(owned.name)
    || item.Id !== owned.id || item.Name !== `/${owned.name}` || item.Image !== owned.imageId
    || item.Config?.Labels?.[POSTGRES_VERIFICATION_POLICY.ownerLabel] !== owned.executionId
    || !Array.isArray(item.Mounts) || item.Mounts.some(mount => mount.Type !== "tmpfs" || mount.Destination !== "/var/lib/postgresql/data")
    || !item.HostConfig?.Tmpfs?.["/var/lib/postgresql/data"]
    || (item.HostConfig.Binds !== null && (!Array.isArray(item.HostConfig.Binds) || item.HostConfig.Binds.length !== 0))) {
    throw new Error("CONTAINER_OWNERSHIP_UNVERIFIED");
  }
}

export function verifiedLoopbackPort(value: unknown): number {
  const ports = value as { HostIp?: unknown; HostPort?: unknown }[];
  if (!Array.isArray(ports) || ports.length !== 1 || ports[0]?.HostIp !== "127.0.0.1"
    || typeof ports[0].HostPort !== "string" || !/^[1-9][0-9]{0,4}$/u.test(ports[0].HostPort)) throw new Error("POSTGRES_PORT_NOT_LOOPBACK");
  const port = Number(ports[0].HostPort);
  if (port > 65535) throw new Error("POSTGRES_PORT_NOT_LOOPBACK");
  return port;
}

export function summarizePostgresSuite(value: unknown, expectedAbsoluteFile: string, expectedTests: number) {
  const report = value as { success?: unknown; numTotalTests?: unknown; numPassedTests?: unknown; numFailedTests?: unknown;
    numPendingTests?: unknown; numTodoTests?: unknown; testResults?: { name?: unknown; status?: unknown; assertionResults?: { status?: unknown }[] }[] };
  const normalize = (file: string) => file.replaceAll("\\", "/");
  const file = report?.testResults?.[0], assertions = file?.assertionResults;
  const valid = report?.success === true && Array.isArray(report.testResults) && report.testResults.length === 1
    && typeof file?.name === "string" && normalize(file.name) === normalize(expectedAbsoluteFile) && file.status === "passed"
    && Number.isSafeInteger(expectedTests) && expectedTests > 0
    && Array.isArray(assertions) && assertions.length === expectedTests && assertions.every(item => item.status === "passed")
    && report.numTotalTests === assertions.length && report.numPassedTests === assertions.length
    && report.numFailedTests === 0 && report.numPendingTests === 0 && report.numTodoTests === 0;
  const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  // Ordinals locate failed assertions without persisting test names, messages, stack traces or SQL/credentials.
  const failedAssertionPositions = Array.isArray(assertions) ? assertions.slice(0, 10_000)
    .flatMap((item, index) => item.status === "passed" ? [] : [index + 1]) : [];
  return { passed: valid, testsPassed: count(report?.numPassedTests), testsFailed: count(report?.numFailedTests),
    testsSkipped: count(report?.numPendingTests) + count(report?.numTodoTests), failedAssertionPositions,
    errorCode: valid ? null : "SUITE_REPORT_NOT_ALL_PASSED" };
}
