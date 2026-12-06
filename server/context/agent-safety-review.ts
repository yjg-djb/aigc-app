import { createHash } from "node:crypto";
import { privateResultError } from "./ai-private-result.ts";

export interface SafetyDecision { readonly decision: "allow" | "review" | "block"; readonly sha256: string; readonly reviewId: string; readonly policyVersion: string; }
export interface SafetyReviewInput {
  readonly artifactBinding?: string;
  readonly dataId: string; readonly scopeHash: string; readonly inputSha256: string;
  readonly purpose: "asset" | "probe" | "company_asset" | "personal_photo"; readonly sha256: string; readonly policyVersion: string;
}
export interface SafetyReviewJournal {
  claim(input: SafetyReviewInput, maxCalls: number): Promise<{ readonly acquired: boolean; readonly token: string; readonly result: SafetyDecision | null }>;
  complete(input: SafetyReviewInput, token: string, result: SafetyDecision): Promise<void>;
  uncertain(input: SafetyReviewInput, token: string): Promise<void>;
  assertAcceptance(dataId: string, scopeHash: string): Promise<void>;
}
export interface SafetyReviewProvider {
  readonly scopeHash: string; readonly policyVersion: string;
  review(dataId: string, bytes: Uint8Array, signal: AbortSignal): Promise<SafetyDecision>;
}
export const safetyHash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const safetyError = (code = "AI_SAFETY_REVIEW_REQUIRED", status = 503) => privateResultError(code, status);
