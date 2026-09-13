import { pathToFileURL } from "node:url";
import { agentAppUpgradePlan, inspectAgentAppUpgrade, runAgentAppUpgrade } from "../server/candidates/agent-app-upgrade.ts";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";

export function parseAgentUpgradeArguments(args) {
  if (args.length === 0 || args.length === 1 && args[0] === "--plan") return { mode: "plan" };
  if (args.length === 1 && args[0] === "--inspect") return { mode: "inspect" };
  if (args.length === 3 && ["--rehearse", "--apply"].includes(args[0]) && args[1] === "--expected-plan"
    && /^[a-f0-9]{64}$/u.test(args[2])) return { mode: args[0].slice(2), expectedPlanSha256: args[2] };
  throw Error("AGENT_UPGRADE_ARGUMENT_INVALID");
}

/** This rollout is pinned to the existing staging database; never reads .env or accepts a default URL. */
export function agentUpgradeDatabaseConfiguration(environment) {
  if (environment.APP_RUNTIME_MODE !== "staging" || environment.SKIP_LOCAL_ENV_FILE !== "true"
    || environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED !== "false" || environment.AI_ENGINE_ENABLED !== "false") throw Error("AGENT_UPGRADE_ENVIRONMENT_INVALID");
  const parsed = new URL(environment.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || !parsed.username || !parsed.password
    || parsed.search || parsed.hash || parsed.pathname !== "/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867") throw Error("AGENT_UPGRADE_DATABASE_INVALID");
  return { connectionString: parsed.href, maxConnections: 1, connectionTimeoutMs: 5000, applicationName: "ido-agent-app-upgrade" };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let database;
  try {
    const action = parseAgentUpgradeArguments(process.argv.slice(2));
    if (action.mode === "plan") console.log(JSON.stringify(agentAppUpgradePlan(), null, 2));
    else {
      database = createPostgresDatabase(agentUpgradeDatabaseConfiguration(process.env));
      const report = action.mode === "inspect" ? await inspectAgentAppUpgrade(database) : await runAgentAppUpgrade(database, action);
      console.log(JSON.stringify(report, null, 2));
    }
  } catch { console.error("AGENT_UPGRADE_FAILED"); process.exitCode = 1; }
  finally { if (database) { try { await database.close(); } catch { console.error("AGENT_UPGRADE_CLOSE_FAILED"); process.exitCode = 1; } } }
}
