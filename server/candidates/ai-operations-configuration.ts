/** An explicit deployment choice; a web request can never select the accounting mode. */
export function aiOperationsEnabled(environment: Readonly<Record<string, string | undefined>>): boolean {
  const flag = environment.AI_OPERATIONS_ENABLED;
  if (flag === undefined || flag === "false") return false;
  if (flag !== "true") throw Error("AI_OPERATIONS_CONFIGURATION_INVALID");
  return true;
}
