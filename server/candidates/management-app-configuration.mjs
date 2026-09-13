export const MANAGEMENT_APP_SCHEMA = "0123_management_account_domains";

/** The current App candidate enables supervision and independent directories together. */
export function managementAppEnabled(environment) {
  const flags = [environment.MANAGEMENT_SUPERVISION_ENABLED, environment.MANAGEMENT_ACCOUNTS_ENABLED];
  if (flags.some(value => value !== undefined && value !== "true" && value !== "false")
    || flags.includes("true") && !flags.every(value => value === "true")) {
    throw Error("MANAGEMENT_APP_CONFIGURATION_INVALID");
  }
  return flags.every(value => value === "true");
}
