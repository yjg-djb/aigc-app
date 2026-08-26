import {
  createAccountSessionRepository,
  type MobileAccountPreferencesUpdate,
  type MobileAccountProfileUpdate,
  type VerifiedMobileAccount,
  type VerifiedMobileAccountMutation,
} from "./accountSessionRepository.ts";
import { mobileApi } from "../api/mobileApi.ts";

const accountSessionRepository = createAccountSessionRepository(mobileApi);

export function verifyMobileAccount(): Promise<VerifiedMobileAccount> {
  return accountSessionRepository.verify();
}

export function updateMobileAccountProfile(input: MobileAccountProfileUpdate): Promise<VerifiedMobileAccountMutation> {
  return accountSessionRepository.updateProfile(input);
}

export function updateMobileAccountPreferences(input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation> {
  return accountSessionRepository.updatePreferences(input);
}
