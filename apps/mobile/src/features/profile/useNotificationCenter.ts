import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { classifyMobileAccountReadFailure } from "../../platform/auth/accountReadState.ts";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { compareNotificationPreferenceAuthority, readNotificationMutationAuthority,
  verifyNotificationPreferenceReceipt, verifyNotificationReadReceipt } from "../../shared/notifications/notificationMutationAuthority.ts";
import { mergeNotificationAuthorityPage } from "../../shared/notifications/notificationPageContinuity.ts";
import { createMobileNotificationRepository, type MobileNotificationRepository } from "../../shared/notifications/notificationRepository.ts";
import type { MobileNotification, MobileNotificationPreferences, MobileNotificationMutationReceipt,
  MobileNotificationReadResult, MobileNotificationAuthorityRead, MobileNotificationPage } from "../../shared/notifications/notificationTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { resolveProfileIdentity } from "./profilePresentation.ts";

const PAGE_SIZE = 20, MAX_LOADED = 100;
export type NotificationFailure={readonly status:"authentication-required"|"offline"|"error";readonly message:string;readonly code:string;readonly traceId:string|null;readonly retryable:boolean};
export type NotificationReceiptEvidence={readonly requestId:string;readonly traceId:string|null};
export type NotificationCenterState=
  | {readonly status:"loading"}
  | {readonly status:"authentication-required";readonly failure:NotificationFailure}
  | {readonly status:"offline";readonly failure:NotificationFailure}
  | {readonly status:"error";readonly failure:NotificationFailure}
  | {readonly status:"empty";readonly items:readonly MobileNotification[];readonly unreadCount:number;readonly nextCursor:null;readonly capped:false;readonly authority:NotificationReceiptEvidence}
  | {readonly status:"content";readonly items:readonly MobileNotification[];readonly unreadCount:number;readonly nextCursor:string|null;readonly capped:boolean;readonly authority:NotificationReceiptEvidence};
export type NotificationMutationState=
  | {readonly status:"idle"}
  | {readonly status:"submitting";readonly message:string}
  | {readonly status:"success";readonly message:string;readonly receipt?:NotificationReceiptEvidence}
  | {readonly status:"error";readonly failure:NotificationFailure;readonly receipt?:NotificationReceiptEvidence;readonly authorityFailure?:NotificationFailure};
export type NotificationPreferenceReadState=
  | {readonly status:"loading"}
  | {readonly status:"ready";readonly authority:NotificationReceiptEvidence}
  | {readonly status:"authentication-required"|"offline"|"error";readonly failure:NotificationFailure};

type PreferenceValue = Omit<MobileNotificationPreferences, "version" | "updatedAt">;
type PendingRead = { readonly ids: readonly string[]; readonly key: string;
  receipt: MobileNotificationMutationReceipt<MobileNotificationReadResult> | null; uncertain: boolean };
type PendingPreferences = { readonly value: PreferenceValue; readonly expectedVersion: number; readonly key: string;
  receipt: MobileNotificationMutationReceipt<MobileNotificationPreferences> | null; uncertain: boolean; refusal: NotificationFailure | null };
type Lease = { active: boolean; readonly gate: ReturnType<typeof createScreenRequestGate>; readonly repository: MobileNotificationRepository;
  listTicket: object | null; preferenceTicket: object | null; pageTicket: object | null; readFlight: object | null; preferenceFlight: object | null };
type Snapshot = { readonly lease: Lease | null; readonly state: NotificationCenterState; readonly preferences: MobileNotificationPreferences | null;
  readonly preferenceReadState: NotificationPreferenceReadState; readonly loadingMore: boolean; readonly pageFailure: NotificationFailure | null;
  readonly readMutation: NotificationMutationState; readonly preferenceMutation: NotificationMutationState };
const initialSnapshot = (): Snapshot => ({ lease: null, state: { status: "loading" }, preferences: null,
  preferenceReadState: { status: "loading" }, loadingMore: false, pageFailure: null, readMutation: { status: "idle" }, preferenceMutation: { status: "idle" } });
function failure(error: unknown, message: string): NotificationFailure {
  const state = classifyMobileAccountReadFailure(error, message);
  if (state.status === "loading" || state.status === "ready") return { status: "error", message, code: "NOTIFICATION_OPERATION_FAILED", traceId: null, retryable: true };
  return { status: state.status, message: state.message, code: state.code, traceId: state.traceId, retryable: state.retryable };
}
const evidence = (read: NotificationReceiptEvidence): NotificationReceiptEvidence => ({ requestId: read.requestId, traceId: read.traceId });
const sort = (items: readonly MobileNotification[]) => [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
const unknownResult = (error: unknown) => !isMobileApiError(error) || ["network", "timeout", "protocol", "cancelled"].includes(error.kind) || (error.status ?? 0) >= 500;
function recoverable(error: unknown, message: string): NotificationFailure {
  const result = failure(error, message);
  return result.status === "authentication-required" ? result : { ...result, retryable: true };
}
function paused(receipt: NotificationReceiptEvidence | null): NotificationMutationState {
  return { status: "error", failure: recoverable(new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: zhCN.screenFocus.unconfirmed }), zhCN.screenFocus.unconfirmed),
    ...(receipt ? { receipt: evidence(receipt) } : {}) };
}

/** Local raw-account intent is retained through visibility/auth reconnection, not process restart. */
function createNotificationCenter(binding: string | null) {
  let snapshot = initialSnapshot(), lease: Lease | null = null;
  let pendingRead: PendingRead | null = null, pendingPreferences: PendingPreferences | null = null;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<Snapshot>) => { snapshot = { ...snapshot, ...patch }; listeners.forEach(listener => listener()); };
  const current = (owner: Lease | null): owner is Lease => !!owner?.active && owner === lease && owner.gate.isActive() && AppState.currentState === "active";
  const requireCurrent = (owner: Lease) => { if (!current(owner)) throw new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: zhCN.screenFocus.unconfirmed }); };
  const acceptList = (owner: Lease, page: Pick<MobileNotificationPage, "items" | "unreadCount" | "nextCursor"> & { capped?: boolean }, authority: NotificationReceiptEvidence) => {
    if (!current(owner)) return false;
    owner.listTicket = null; owner.pageTicket = null;
    const items = sort(page.items).slice(0, MAX_LOADED), capped = page.capped ?? false;
    publish({ loadingMore: false, pageFailure: null, state: items.length
      ? { status: "content", items, unreadCount: page.unreadCount, nextCursor: capped ? null : page.nextCursor, capped, authority: evidence(authority) }
      : { status: "empty", items: [], unreadCount: page.unreadCount, nextCursor: null, capped: false, authority: evidence(authority) } });
    return true;
  };
  const acceptPreferences = (owner: Lease, read: MobileNotificationAuthorityRead<MobileNotificationPreferences>) => {
    if (!current(owner)) return false;
    const previous = snapshot.preferences, next = read.value;
    if (previous && (next.version < previous.version || previous.updatedAt !== null && (next.updatedAt === null || next.updatedAt < previous.updatedAt))) {
      throw new MobileApiError({ kind: "protocol", code: "NOTIFICATION_PREFERENCES_AUTHORITY_STALE", message: "通知偏好权威读取落后于写入回执，请复用同一意图重新核对。", traceId: read.traceId });
    }
    if (previous && next.version === previous.version && (next.updatedAt !== previous.updatedAt || next.followEnabled !== previous.followEnabled
      || next.interactionEnabled !== previous.interactionEnabled || next.includeMessagePreview !== previous.includeMessagePreview)) {
      throw new MobileApiError({ kind: "protocol", code: "NOTIFICATION_PREFERENCES_AUTHORITY_MISMATCH", message: "通知偏好权威重读与写入回执不一致。", traceId: read.traceId });
    }
    owner.preferenceTicket = null;
    publish({ preferences: read.value, preferenceReadState: { status: "ready", authority: evidence(read) } }); return true;
  };
  const readList = (owner: Lease | null) => {
    if (!current(owner)) return;
    const ticket = {}; owner.listTicket = ticket; owner.pageTicket = null;
    publish({ state: { status: "loading" }, loadingMore: false, pageFailure: null });
    void owner.repository.listPage({ limit: PAGE_SIZE }).then(read => {
      if (current(owner) && owner.listTicket === ticket) acceptList(owner, read.value, read);
    }).catch((error: unknown) => {
      if (!current(owner) || owner.listTicket !== ticket) return;
      const result = failure(error, "通知中心读取失败，请稍后重试。"); publish({ state: { status: result.status, failure: result } });
    });
  };
  const readPreferences = (owner: Lease | null) => {
    if (!current(owner)) return;
    const ticket = {}; owner.preferenceTicket = ticket; publish({ preferenceReadState: { status: "loading" } });
    void owner.repository.getPreferences().then(read => {
      if (current(owner) && owner.preferenceTicket === ticket) acceptPreferences(owner, read);
    }).catch((error: unknown) => {
      if (!current(owner) || owner.preferenceTicket !== ticket) return;
      const result = failure(error, "通知偏好读取失败，请稍后重试。"); publish({ preferenceReadState: { status: result.status, failure: result } });
    });
  };
  async function executeRead(owner: Lease | null, command: PendingRead) {
    if (!current(owner) || owner.readFlight || owner.pageTicket || command !== pendingRead) return;
    const ticket = {}; owner.readFlight = ticket;
    const active = () => current(owner) && owner.readFlight === ticket && pendingRead === command;
    publish({ readMutation: { status: "submitting", message: "正在提交已读状态并重读权威通知…" } });
    try {
      if (!command.receipt) {
        const receipt = await owner.repository.markRead(command.ids, command.key);
        if (!active()) return;
        verifyNotificationReadReceipt(command.ids, receipt); command.receipt = receipt;
      }
      const authority = await readNotificationMutationAuthority(async input => {
        requireCurrent(owner); const read = await owner.repository.listPage(input); requireCurrent(owner); return read;
      }, command.ids, PAGE_SIZE, MAX_LOADED);
      if (!active() || !acceptList(owner, authority, authority)) return;
      pendingRead = null; publish({ readMutation: { status: "success", message: `已确认 ${command.ids.length} 条通知的权威已读状态。`, receipt: evidence(command.receipt) } });
    } catch (error) {
      if (!active()) return;
      command.uncertain ||= !!command.receipt || unknownResult(error);
      publish({ readMutation: { status: "error", failure: recoverable(error, command.receipt ? "服务端已接纳已读写入，但权威重读失败；请复用同一意图重新核对。" : "通知已读状态提交失败，请保留原意图后重试。"),
        ...(command.receipt ? { receipt: evidence(command.receipt) } : {}) } });
    } finally { if (owner.readFlight === ticket) owner.readFlight = null; }
  }
  async function executePreferences(owner: Lease | null, command: PendingPreferences) {
    if (!current(owner) || owner.preferenceFlight || command !== pendingPreferences) return;
    const ticket = {}; owner.preferenceFlight = ticket;
    const active = () => current(owner) && owner.preferenceFlight === ticket && pendingPreferences === command;
    publish({ preferenceMutation: { status: "submitting", message: "正在保存并重读通知偏好…" } });
    const recoverRefusal = async (refusal: NotificationFailure) => {
      // The original PATCH was definitively refused. Keep its read-only
      // recovery until the existing retry control has adopted a fresh value.
      publish({ preferenceMutation: { status: "error", failure: refusal } });
      try {
        const read = await owner.repository.getPreferences(); if (!active()) return;
        acceptPreferences(owner, read); pendingPreferences = null;
        publish({ preferenceMutation: { status: "error", failure: { ...refusal, message: "通知偏好已在其他设备更新，已采用服务端值；请确认后重新选择。", retryable: false } } });
      } catch (readError) {
        if (active()) publish({ preferenceMutation: { status: "error", failure: refusal,
          authorityFailure: recoverable(readError, "通知偏好版本冲突且权威重读失败，请重新进入后再试。") } });
      }
    };
    try {
      if (command.refusal) { await recoverRefusal(command.refusal); return; }
      if (!command.receipt) {
        const receipt = await owner.repository.updatePreferences(command.value, command.expectedVersion, command.key);
        if (!active()) return;
        verifyNotificationPreferenceReceipt(command, receipt); command.receipt = receipt;
      }
      const authorityRead = await owner.repository.getPreferences(); if (!active()) return;
      const authorityState = compareNotificationPreferenceAuthority(command.receipt, authorityRead.value);
      if (!acceptPreferences(owner, authorityRead)) return;
      pendingPreferences = null;
      publish({ preferenceMutation: authorityState === "confirmed"
        ? { status: "success", message: "通知偏好已由服务端确认。", receipt: evidence(command.receipt) }
        : { status: "error", failure: { status: "error", message: "通知偏好已在写入后继续更新，已采用最新服务端值；请确认后重新选择。", code: "NOTIFICATION_PREFERENCES_AUTHORITY_ADVANCED", traceId: command.receipt.traceId, retryable: false }, receipt: evidence(command.receipt) } });
    } catch (error) {
      if (!active()) return;
      command.uncertain ||= !!command.receipt || unknownResult(error);
      const conflict = isMobileApiError(error) && error.kind === "server" && error.status === 409 && error.code === "NOTIFICATION_PREFERENCES_VERSION_CONFLICT";
      if (conflict && !command.uncertain) {
        // Only the original definite refusal releases this intent. A later409
        // cannot disprove an earlier unknown write; a GET alone is not its proof.
        command.refusal = failure(error, "通知偏好已在其他设备更新。");
        await recoverRefusal(command.refusal);
      } else publish({ preferenceMutation: { status: "error", failure: recoverable(error, command.receipt ? "服务端已接纳偏好写入，但权威重读失败；请复用同一意图重新核对。" : "通知偏好保存失败，请保留原意图后重试。"),
        ...(command.receipt ? { receipt: evidence(command.receipt) } : {}) } });
    } finally { if (owner.preferenceFlight === ticket) owner.preferenceFlight = null; }
  }
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    observe(active: boolean) {
      if (!active || !binding) return;
      const gate = createScreenRequestGate(mobileApi);
      const repository = createMobileNotificationRepository({
        request: (path, options) => gate.client.request(path, { ...options, expectedSessionBinding: binding }),
        requestWithMetadata: (path, options) => gate.client.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }),
      });
      const owner: Lease = { active: true, gate, repository, listTicket: null, preferenceTicket: null, pageTicket: null, readFlight: null, preferenceFlight: null };
      lease = owner; gate.open();
      publish({ ...initialSnapshot(), lease: owner, readMutation: pendingRead ? paused(pendingRead.receipt) : { status: "idle" },
        preferenceMutation: pendingPreferences ? paused(pendingPreferences.receipt) : { status: "idle" } });
      readList(owner); readPreferences(owner);
      return () => {
        owner.active = false; gate.close(); if (lease !== owner) return;
        if (pendingRead && owner.readFlight) pendingRead.uncertain = true;
        if (pendingPreferences && owner.preferenceFlight && !pendingPreferences.refusal) pendingPreferences.uncertain = true;
        lease = null;
        publish({ ...initialSnapshot(), readMutation: pendingRead ? paused(pendingRead.receipt) : { status: "idle" },
          preferenceMutation: pendingPreferences ? paused(pendingPreferences.receipt) : { status: "idle" } });
      };
    },
    retry: readList, retryPreferenceRead: readPreferences,
    loadMore(owner: Lease | null) {
      if (!current(owner) || owner.pageTicket || owner.readFlight || snapshot.state.status !== "content" || !snapshot.state.nextCursor || snapshot.state.capped) return;
      const previous = snapshot.state, cursor = previous.nextCursor!, ticket = {}; owner.pageTicket = ticket;
      publish({ loadingMore: true, pageFailure: null });
      void owner.repository.listPage({ cursor, limit: PAGE_SIZE }).then(read => {
        if (!current(owner) || owner.pageTicket !== ticket) return;
        const merged = mergeNotificationAuthorityPage(previous.items, cursor, read.value, MAX_LOADED); acceptList(owner, merged, read);
      }).catch((error: unknown) => { if (current(owner) && owner.pageTicket === ticket) publish({ pageFailure: failure(error, "更多通知读取失败，请稍后重试。") }); })
        .finally(() => { if (current(owner) && owner.pageTicket === ticket) { owner.pageTicket = null; publish({ loadingMore: false }); } });
    },
    markLoadedUnread(owner: Lease | null) {
      if (!current(owner) || !binding || owner.pageTicket) return;
      if (pendingRead) { void executeRead(owner, pendingRead); return; }
      if (snapshot.state.status !== "content" && snapshot.state.status !== "empty") return;
      const ids = Object.freeze(snapshot.state.items.filter(item => !item.isRead).slice(0, 50).map(item => item.id));
      if (!ids.length) { publish({ readMutation: { status: "success", message: "当前已加载通知均为已读。" } }); return; }
      pendingRead = { ids, key: createSessionBoundFingerprintIdempotencyKey(binding, "notification-read", ids.join("|")), receipt: null, uncertain: false };
      void executeRead(owner, pendingRead);
    },
    retryRead(owner: Lease | null) { if (pendingRead) void executeRead(owner, pendingRead); },
    updatePreferences(owner: Lease | null, value: PreferenceValue) {
      if (!current(owner) || !binding || !snapshot.preferences || pendingPreferences || owner.preferenceFlight) return;
      const frozen = Object.freeze({ followEnabled: value.followEnabled, interactionEnabled: value.interactionEnabled, includeMessagePreview: value.includeMessagePreview });
      const expectedVersion = snapshot.preferences.version;
      const fingerprint = JSON.stringify({ follow: frozen.followEnabled, interaction: frozen.interactionEnabled, preview: frozen.includeMessagePreview, version: expectedVersion });
      pendingPreferences = { value: frozen, expectedVersion, key: createSessionBoundFingerprintIdempotencyKey(binding, "notification-preferences", fingerprint), receipt: null, uncertain: false, refusal: null };
      void executePreferences(owner, pendingPreferences);
    },
    retryPreferences(owner: Lease | null) { if (pendingPreferences) void executePreferences(owner, pendingPreferences); },
  };
}

export function useNotificationCenter() {
  const session = useMobileSession(), visible = useScreenActivity();
  const identity = resolveProfileIdentity(session), authorized = identity.status === "ready";
  const store = useMemo(() => createNotificationCenter(session.sessionBinding), [session.sessionBinding]);
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  useLayoutEffect(() => store.observe(visible && authorized), [store, visible, authorized]);
  const owner = snapshot.lease, allowed = visible && authorized;
  const status = identity.status === "authentication-required" || identity.status === "offline" ? identity.status : "error";
  const blocked: NotificationFailure = { status, message: identity.description,
    code: session.status === "unverified" ? "ACCOUNT_SESSION_UNVERIFIED" : status === "authentication-required" ? "AUTHENTICATION_REQUIRED" : "ACCOUNT_SESSION_UNAVAILABLE", traceId: session.traceId, retryable: status !== "authentication-required" };
  const state: NotificationCenterState = authorized ? snapshot.state : identity.status === "loading" ? { status: "loading" } : { status, failure: blocked };
  const preferenceReadState: NotificationPreferenceReadState = authorized ? snapshot.preferenceReadState : identity.status === "loading" ? { status: "loading" } : { status, failure: blocked };
  return { session, state, preferences: authorized ? snapshot.preferences : null, preferenceReadState,
    loadingMore: snapshot.loadingMore, pageFailure: snapshot.pageFailure, readMutation: snapshot.readMutation, preferenceMutation: snapshot.preferenceMutation,
    retry: () => { if (allowed) store.retry(owner); }, retryPreferenceRead: () => { if (allowed) store.retryPreferenceRead(owner); },
    loadMore: () => { if (allowed) store.loadMore(owner); }, markLoadedUnread: () => { if (allowed) store.markLoadedUnread(owner); },
    retryRead: () => { if (allowed) store.retryRead(owner); }, updatePreferences: (value: PreferenceValue) => { if (allowed) store.updatePreferences(owner, value); },
    retryPreferences: () => { if (allowed) store.retryPreferences(owner); }, maxLoaded: MAX_LOADED };
}
