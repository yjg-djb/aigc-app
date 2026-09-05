import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import type { MobileAccountPreferencesUpdate, MobileAccountProfileUpdate } from "./accountSessionRepository.ts";

type Profile = Omit<MobileAccountProfileUpdate, "idempotencyKey">;
type Preferences = Omit<MobileAccountPreferencesUpdate, "idempotencyKey">;
type Command = { readonly kind: "profile"; readonly input: MobileAccountProfileUpdate } | { readonly kind: "preferences"; readonly input: MobileAccountPreferencesUpdate };
type Attempt = { readonly ticket: object; readonly command: Command };

/** Pending content belongs to this editor lifetime, not to the latest render or authority version. */
export function createAccountEditSession(sessionBinding: string) {
  let active = sessionBinding.length >= 16, enabled = true, pending: Command | null = null, inFlight: object | null = null, ambiguous = false;
  const canSubmit = (kind: Command["kind"]) => active && enabled && !inFlight && (!pending || pending.kind === kind);
  function begin(kind: "profile", input: Profile): Attempt | null;
  function begin(kind: "preferences", input: Preferences): Attempt | null;
  function begin(kind: Command["kind"], input: Profile | Preferences): Attempt | null {
    if (!canSubmit(kind)) return null;
    if (!pending) {
      const fingerprint = JSON.stringify(input), idempotencyKey = createSessionBoundFingerprintIdempotencyKey(sessionBinding, kind === "profile" ? "account-profile" : "account-preferences", fingerprint);
      pending = kind === "profile"
        ? Object.freeze({ kind, input: Object.freeze({ ...(input as Profile), idempotencyKey }) })
        : Object.freeze({ kind, input: Object.freeze({ ...(input as Preferences), idempotencyKey }) });
    }
    const ticket = {}; inFlight = ticket; return { ticket, command: pending };
  }
  return {
    isActive: () => active,
    canEdit: () => active && enabled && pending === null,
    canSubmit,
    pendingKind: () => pending?.kind ?? null,
    isSubmitting: () => inFlight !== null,
    setEnabled(value: boolean) { enabled = value; },
    begin,
    settle(attempt: Attempt, outcome: "verified" | "unconfirmed" | "rejected"): boolean {
      if (!active || inFlight !== attempt.ticket || pending !== attempt.command) return false;
      inFlight = null;
      if (outcome === "unconfirmed") ambiguous = true;
      if (outcome === "verified" || outcome === "rejected" && !ambiguous) { pending = null; ambiguous = false; }
      return true;
    },
    dispose() { active = false; enabled = false; pending = null; inFlight = null; ambiguous = false; },
  };
}
