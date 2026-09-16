import { apiRequest } from "../../services/httpClient";
import type { StoreApplication, StoreApplicationInput } from "../merchant/types";

export interface StoreOnboardingState { store: StoreApplication | null; revision: string | null; authorized: boolean }
function parse(value: StoreOnboardingState): StoreOnboardingState {
  if (!value || typeof value.authorized !== "boolean" || !(value.revision === null || typeof value.revision === "string") || !(value.store === null || value.store && typeof value.store.id === "string" && ["draft", "pending", "active", "rejected", "disabled"].includes(value.store.status))) throw new Error("入驻状态读取失败，请重试。");
  return value;
}
export async function getStoreOnboarding(signal?: AbortSignal) { return parse(await apiRequest<StoreOnboardingState>("/api/merchant/onboarding", { signal })); }
export async function submitStoreOnboarding(input: StoreApplicationInput, revision: string | null, key: string) {
  return parse(await apiRequest<StoreOnboardingState>("/api/merchant/onboarding", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...input, expected_revision: revision }) }));
}
