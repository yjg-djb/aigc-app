import { validateAgentAppApiEnvironment } from "./agent-app-api-configuration.mjs";
import { loadAgentAppHostConfiguration } from "./agent-app-configuration.ts";
import { createAgentAppResourceFactory, diagnoseAgentAppResourceFactory } from "./agent-app-resources.ts";
import { verifyAgentAppPrices, verifyAgentAppSchema } from "./agent-app-migrations.ts";

/** Does not start listeners, queues, model calls, migrations or resource provisioning. */
export async function inspectAgentAppConfiguration(environment: Readonly<Record<string, string | undefined>>, resources = false) {
  const captured = Object.freeze({ ...environment });
  const issues: { component: string; code: string }[] = [...diagnoseAgentAppResourceFactory({ environment: captured, services: {} }).issues];
  let configuration: ReturnType<typeof loadAgentAppHostConfiguration> | undefined;
  let resourcesInspected = false;
  try { validateAgentAppApiEnvironment(captured); } catch { issues.push({ component: "app_api", code: "CONFIGURATION_REQUIRED" }); }
  try { configuration = loadAgentAppHostConfiguration({ ...captured, API_HOST: "127.0.0.1", API_PORT: "0" }); }
  catch { issues.push({ component: "queue_host", code: "CONFIGURATION_REQUIRED" }); }
  if (resources && !issues.length && configuration) {
    const opened = await createAgentAppResourceFactory({ environment: captured, services: {} })(configuration);
    resourcesInspected = true;
    try {
      const checks = [
        ["database_schema", () => verifyAgentAppSchema(opened.database, configuration!.designerEnabled, configuration!.tryOnEnabled,
          configuration!.heldAdjudicationEnabled, configuration!.tryOnV2Enabled, configuration!.managementEnabled)],
        ["task_prices", () => verifyAgentAppPrices(opened.database, configuration!.policies)],
        ["creative_agent", () => opened.creative.preflightSubmission()],
        ["display_agent", () => opened.display.preflightSubmission()],
        ["identity_storage_review_media", () => opened.preflight(AbortSignal.timeout(30000))],
      ] as const;
      const result = await Promise.allSettled(checks.map(([, check]) => Promise.resolve().then(check)));
      result.forEach((value, index) => { if (value.status === "rejected") issues.push({ component: checks[index]![0], code: "RESOURCE_CHECK_FAILED" }); });
    } finally { await opened.close(); }
  }
  return { ready: issues.length === 0, resourcesInspected,
    listenersStarted: false, workersStarted: false, issues };
}
