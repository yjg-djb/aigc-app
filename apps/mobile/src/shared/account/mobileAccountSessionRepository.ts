import {
  createAccountSessionRepository,
  type VerifiedMobileAccount,
} from "./accountSessionRepository.ts";
import { createAccountWriteScope } from "./accountWriteScope.ts";
import { mobileApi } from "../api/mobileApi.ts";

const accountSessionRepository = createAccountSessionRepository(mobileApi);

export function verifyMobileAccount(): Promise<VerifiedMobileAccount> {
  return accountSessionRepository.verify();
}

export function createMobileAccountWriteScope(sessionBinding: string, readSummary: Parameters<typeof createAccountWriteScope>[0]["readSummary"]) {
  return createAccountWriteScope({ client: mobileApi, sessionBinding, readSummary });
}
