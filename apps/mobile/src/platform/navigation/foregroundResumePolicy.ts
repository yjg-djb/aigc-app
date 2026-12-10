import { useEffect, useLayoutEffect, useRef } from "react";
import { AppState, type AppStateStatus } from "react-native";
import type { ConsumerRoute } from "../../shared/navigation/routes.ts";
import type { ProductEntryKey } from "./contract.ts";

/** Default background duration (15 minutes) after which resuming resets to the main Discover feed. */
export const DEFAULT_BACKGROUND_RESET_THRESHOLD_MS = 15 * 60 * 1000;

export interface ForegroundResumeInput {
  readonly awayDurationMs: number;
  readonly thresholdMs?: number;
  readonly activeEntry: ProductEntryKey;
  readonly activeRoute: ConsumerRoute | undefined;
  readonly routeStack?: readonly ConsumerRoute[];
  readonly hasUnsavedFormDraft?: boolean;
  readonly hasPendingProtectedLink: boolean;
  readonly hasActiveAiWork: boolean;
  readonly signingOut: boolean;
}

export type ForegroundResumeReason =
  | "signing-out"
  | "within-threshold"
  | "pending-protected-link"
  | "protected-route"
  | "unsaved-form-draft"
  | "active-ai-work"
  | "already-discover-refresh"
  | "away-threshold-exceeded";

export interface ForegroundResumeDecision {
  readonly reset: boolean;
  readonly refreshFeed: boolean;
  readonly reason: ForegroundResumeReason;
}

const PROTECTED_RESUME_ROUTES: ReadonlySet<ConsumerRoute> = new Set<ConsumerRoute>([
  "checkout",
  "login",
  "order-detail",
  "content-publishing",
  "after-sales",
  "account-center",
  "message-conversation",
]);

/**
 * Pure foreground resume policy:
 * - Away < 15 min: stay on exact page/tab/stack (protects Alipay return, photo picker, copy/paste).
 * - Away >= 15 min: return to main Discover tab and refresh feed, EXCEPT protected flows:
 *   any route in the full navigation stack is protected (e.g. cart or direct checkout -> address-center),
 *   unsaved form draft (e.g. address editor), payment return on order-detail, login, active form/chat routes,
 *   pending protected deep links, or an in-flight AI creation/display job.
 */
export function shouldResetToDiscoverOnResume(input: ForegroundResumeInput): ForegroundResumeDecision {
  if (input.signingOut) {
    return { reset: false, refreshFeed: false, reason: "signing-out" };
  }
  const threshold = input.thresholdMs ?? DEFAULT_BACKGROUND_RESET_THRESHOLD_MS;
  if (!Number.isFinite(input.awayDurationMs) || input.awayDurationMs < threshold) {
    return { reset: false, refreshFeed: false, reason: "within-threshold" };
  }
  if (input.hasPendingProtectedLink) {
    return { reset: false, refreshFeed: false, reason: "pending-protected-link" };
  }
  const stackRoutes = input.routeStack && input.routeStack.length > 0
    ? input.routeStack
    : input.activeRoute
      ? [input.activeRoute]
      : [];
  if (stackRoutes.some((route) => PROTECTED_RESUME_ROUTES.has(route))) {
    return { reset: false, refreshFeed: false, reason: "protected-route" };
  }
  if (input.hasUnsavedFormDraft) {
    return { reset: false, refreshFeed: false, reason: "unsaved-form-draft" };
  }
  if (input.hasActiveAiWork && !input.activeRoute && (input.activeEntry === "create" || input.activeEntry === "studio")) {
    return { reset: false, refreshFeed: false, reason: "active-ai-work" };
  }
  if (!input.activeRoute && input.activeEntry === "discover") {
    return { reset: false, refreshFeed: true, reason: "already-discover-refresh" };
  }
  return { reset: true, refreshFeed: true, reason: "away-threshold-exceeded" };
}

export interface ForegroundResumeHookOptions {
  readonly activeEntry: ProductEntryKey;
  readonly activeRoute: ConsumerRoute | undefined;
  readonly routeStack?: readonly ConsumerRoute[];
  readonly getHasUnsavedFormDraft?: () => boolean;
  readonly getHasPendingProtectedLink: () => boolean;
  readonly getHasActiveAiWork: () => boolean;
  readonly signingOut: boolean;
  readonly onResetToDiscover: () => void;
  readonly onRefreshDiscoverFeed: () => void;
  readonly thresholdMs?: number;
}

/** Subscribes to React Native AppState and applies the 15-minute background-to-foreground resume policy. */
export function useForegroundResumeReset(options: ForegroundResumeHookOptions): void {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });
  const backgroundedAtRef = useRef<number | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "background") {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
        return;
      }
      if (nextState === "active" && backgroundedAtRef.current !== null) {
        const awayDurationMs = Math.max(0, Date.now() - backgroundedAtRef.current);
        backgroundedAtRef.current = null;
        const current = optionsRef.current;
        const decision = shouldResetToDiscoverOnResume({
          awayDurationMs,
          thresholdMs: current.thresholdMs,
          activeEntry: current.activeEntry,
          activeRoute: current.activeRoute,
          routeStack: current.routeStack,
          hasUnsavedFormDraft: current.getHasUnsavedFormDraft?.() ?? false,
          hasPendingProtectedLink: current.getHasPendingProtectedLink(),
          hasActiveAiWork: current.getHasActiveAiWork(),
          signingOut: current.signingOut,
        });
        if (decision.reset) {
          current.onResetToDiscover();
        } else if (decision.refreshFeed) {
          current.onRefreshDiscoverFeed();
        }
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);
}
