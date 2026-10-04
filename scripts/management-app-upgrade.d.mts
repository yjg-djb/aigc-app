export type ManagementUpgradeArguments =
  | { readonly mode: "plan" | "inspect" }
  | { readonly mode: "rehearse" | "apply"; readonly expectedPlanSha256: string };

export function parseManagementUpgradeArguments(args: readonly string[]): ManagementUpgradeArguments;
export function managementUpgradeDatabaseConfiguration(environment: Readonly<Record<string, string | undefined>>, mode: "inspect" | "rehearse" | "apply"): {
  readonly connectionString: string;
  readonly maxConnections: 1;
  readonly connectionTimeoutMs: 5000;
  readonly applicationName: "ido-management-app-upgrade";
};
