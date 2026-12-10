import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { useScreenActivity, useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createMessageCenterRepository } from "../../shared/messages/messageCenterRepository.ts";
import type { MessageFilter, MessageSummary } from "../../shared/messages/messageCenterTypes.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import { MessageCenterContext } from "./messageCenterContext.ts";

export type PendingMessage = { readonly key: string; readonly body: string; readonly status: "sending" | "unconfirmed" };
export type MessageCenterState = {
  readonly summary: MessageSummary | null; readonly summaryError: boolean; readonly binding: string | null; readonly enabled: boolean;
  readonly disabledReason: string | null;
  readonly pending: Readonly<Record<string, PendingMessage>>;
  readonly inboxMemory: { readonly filter: MessageFilter; readonly pages: number };
  rememberInbox(value: { filter: MessageFilter; pages: number }): void;
  readInboxOffset(): number; rememberInboxOffset(value: number): void;
  refresh(): Promise<boolean>; setPending(id: string, value: PendingMessage | null): void;
  markNoticesRead?(ids: readonly string[]): Promise<{ readonly failedCount: number }>;
};

/** One account-owned unread source. Route components own only their visible server projections. */
export function MessageCenterProvider({ children }: { readonly children: ReactNode }) {
  const session = useMobileSession(), foreground = useScreenActivity();
  const binding = session.sessionBinding;
  const enabled = foreground && session.status === "authenticated" && session.accountRead.status === "ready"
    && session.account?.profile.accountStatus === "active" && session.operation !== "sign-out" && binding !== null;
  const disabledReason = session.status !== "authenticated" || session.operation === "sign-out" ? copy.signedOutBody
    : session.accountRead.status !== "ready" ? copy.accountChecking : session.account?.profile.accountStatus !== "active" ? copy.accountUnavailable : null;
  const [gate] = useState(() => createScreenRequestGate(mobileApi));
  const repository = useMemo(() => createMessageCenterRepository(gate.client, binding ?? ""), [gate, binding]);
  const [summary, setSummary] = useState<MessageSummary | null>(null), [summaryError, setSummaryError] = useState(false);
  const [pending, setPendingState] = useState<Readonly<Record<string, PendingMessage>>>({});
  const [inboxMemory, rememberInbox] = useState({ filter: "all" as MessageFilter, pages: 1 });
  const inboxOffset = useRef(0);
  const readInboxOffset = useCallback(() => inboxOffset.current, []), rememberInboxOffset = useCallback((value: number) => { inboxOffset.current = value; }, []);
  const epoch = useRef(0), request = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled || !gate.isActive()) return false;
    const owner = epoch.current, ticket = ++request.current;
    try {
      const value = await repository.summary();
      if (owner !== epoch.current || ticket !== request.current || !gate.isActive()) return false;
      setSummary(value); setSummaryError(false); return true;
    } catch {
      if (owner === epoch.current && ticket === request.current && gate.isActive()) setSummaryError(true);
      return false; // Failure is exposed; it is never converted into a zero count.
    }
  }, [enabled, gate, repository]);
  useLayoutEffect(() => {
    epoch.current++; setSummary(null); setSummaryError(false);
    if (!enabled) { gate.close(); return; }
    gate.open(); void refresh();
    const timer = setInterval(() => { void refresh(); }, 15000);
    return () => { epoch.current++; clearInterval(timer); gate.close(); };
  }, [enabled, gate, refresh]);
  const setPending = useCallback((id: string, value: PendingMessage | null) => setPendingState(previous => {
    const next = { ...previous }; if (value) next[id] = value; else delete next[id]; return next;
  }), []);
  const markNoticesRead = useCallback(async (ids: readonly string[]) => {
    if (!enabled || !binding || !ids.length || !gate.isActive()) return { failedCount: 0 };
    const unique = [...new Set(ids)];
    const results = await Promise.allSettled(unique.map(id => (
      repository.readNotice(id, createSessionBoundFingerprintIdempotencyKey(binding, "message-read", `notice:${id}`))
    )));
    const failedCount = results.filter(entry => entry.status === "rejected").length;
    await refresh();
    return { failedCount };
  }, [binding, enabled, gate, refresh, repository]);
  return <MessageCenterContext.Provider value={{ summary: enabled ? summary : null, summaryError, binding, enabled, disabledReason, pending, inboxMemory, rememberInbox, readInboxOffset, rememberInboxOffset, refresh, setPending, markNoticesRead }}>{children}</MessageCenterContext.Provider>;
}
export function useMessageCenter() {
  const value = useContext(MessageCenterContext);
  if (!value) throw Error("MessageCenterProvider is required");
  return value;
}
export function useMessageUnread() {
  const value = useContext(MessageCenterContext);
  const count = value?.enabled && !value.summaryError && value.summary ? value.summary.total : null;
  return { count, label: count === null ? copy.unknownUnread : count ? copy.countLabel(count) : copy.noUnread };
}
export function useMessageAccess() {
  const center = useMessageCenter(), scope = useScreenRequestGate(center.enabled);
  const repository = useMemo(() => createMessageCenterRepository(scope.client, center.binding ?? ""), [scope.client, center.binding]);
  return { center, repository, client: scope.client, active: scope.active, revision: scope.revision };
}
