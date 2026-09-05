import { createAccountWriteScope } from "./accountWriteScope.ts";
import { mobileApi } from "../api/mobileApi.ts";

export function createMobileAccountWriteScope(sessionBinding: string, readSummary: Parameters<typeof createAccountWriteScope>[0]["readSummary"]) {
  return createAccountWriteScope({ client: mobileApi, sessionBinding, readSummary });
}
