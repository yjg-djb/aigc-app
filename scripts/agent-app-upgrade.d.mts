export type AgentUpgradeArguments =
  | { readonly mode: "plan" | "inspect" }
  | { readonly mode: "rehearse" | "apply"; readonly expectedPlanSha256: string };

export function parseAgentUpgradeArguments(args: readonly string[]): AgentUpgradeArguments;
export function agentUpgradeDatabaseConfiguration(environment: Readonly<Record<string, string | undefined>>): {
  readonly connectionString: string;
  readonly maxConnections: 1;
  readonly connectionTimeoutMs: 5000;
  readonly applicationName: "ido-agent-app-upgrade";
};
