export const AGENT_APP_API_SCHEMA: "0116_oss_private_storage_candidate";
export const DESIGNER_APP_API_SCHEMA: "0117_designer_session_candidate";
export const TRY_ON_APP_API_SCHEMA: "0119_display_try_on_candidate";
export const HELD_APP_API_SCHEMA: "0120_agent_held_adjudication_candidate";
export const TRY_ON_V2_APP_API_SCHEMA: "0121_display_try_on_v2_candidate";
export function assertAgentAppApiProfileSupported(environment: Readonly<Record<string, string | undefined>>): void;
export function validateAgentAppApiEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  requested?: unknown,
  captured?: Readonly<Record<string, string | undefined>>,
): Readonly<{ submissionScope: string }>;
