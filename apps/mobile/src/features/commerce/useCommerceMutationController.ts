import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { classifyCommerceMutationFailure, type CommerceMutationFailure } from "../../shared/commerce/commerceMutationState.ts";
import { classifyCommerceReadFailure, type CommerceReadFailure } from "../../shared/commerce/commerceReadState.ts";
import type { CommerceAuthorityReceiver, CommerceMutationAuthorities, CommerceMutationResource } from "../../shared/commerce/commerceMutationReceiver.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createSessionBoundCommerceMutationRepository, type CommerceMutationRepository } from "../../shared/commerce/commerceSessionRepository.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

type AddressOperation = "commerce-address-create" | "commerce-address-update" | "commerce-address-delete";
type CartOperation = "commerce-cart-add" | "commerce-cart-update" | "commerce-cart-delete";
export type CommerceMutationOperation = AddressOperation | CartOperation;
export type CommerceMutationFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting"; readonly operation: CommerceMutationOperation; readonly targetId: string | null }
  | { readonly status: "success"; readonly message: string; readonly operation: CommerceMutationOperation; readonly targetId: string | null }
  | ({ readonly status: "failure"; readonly operation: CommerceMutationOperation; readonly targetId: string | null;
      readonly authorityRefreshed: boolean; readonly authorityRefreshFailure: CommerceReadFailure | null } & CommerceMutationFailure);
export type CommerceMutationOutcome = "success" | "conflict-refreshed" | "failure";
type MutationCommand<Resource extends CommerceMutationResource> = {
  readonly fingerprint: string;
  readonly operation: Resource extends "addresses" ? AddressOperation : CartOperation;
  readonly targetId?: string | null;
  readonly successMessage: string;
  mutate(idempotencyKey: string, repository: CommerceMutationRepository): Promise<void>;
  readAuthority(repository: CommerceMutationRepository): Promise<CommerceMutationAuthorities[Resource]>;
  verifyAuthority(value: CommerceMutationAuthorities[Resource]): void;
};
type Pending<Resource extends CommerceMutationResource> = {
  readonly command: MutationCommand<Resource>;
  readonly idempotencyKey: string;
  // Typed key/status/shape acknowledgement stops further writes. It does not
  // prove input fields and the current GET agree; verifyAuthority still must.
  acknowledged: boolean;
  uncertain: boolean;
};
type Account<Resource extends CommerceMutationResource> = {
  active: boolean; lease: Lease<Resource> | null; pending: Pending<Resource> | null;
  flight: object | null; feedback: CommerceMutationFeedback;
};
type Lease<Resource extends CommerceMutationResource> = {
  readonly account: Account<Resource>; readonly gate: ReturnType<typeof createScreenRequestGate>; active: boolean;
};
type ReceiverLease<Resource extends CommerceMutationResource> = { readonly value: CommerceAuthorityReceiver<Resource>; active: boolean };
type Snapshot<Resource extends CommerceMutationResource> = {
  readonly lease: Lease<Resource> | null; readonly feedback: CommerceMutationFeedback; readonly pending: boolean;
};
const receiverChanged = () => new MobileApiError({ kind: "protocol", code: "COMMERCE_AUTHORITY_RECEIVER_CHANGED", message: zhCN.screenFocus.unconfirmed });
function interrupted<Resource extends CommerceMutationResource>(pending: Pending<Resource>): CommerceMutationFeedback {
  return { status: "failure", operation: pending.command.operation, targetId: pending.command.targetId ?? null,
    kind: "error", code: "SCREEN_NOT_ACTIVE", message: zhCN.screenFocus.unconfirmed, retryPolicy: "same-key", traceId: null,
    authorityRefreshed: false, authorityRefreshFailure: null };
}

/** Hook-local account intent survives visibility reconnects; it is not durable storage. */
function createMutationStore<Resource extends CommerceMutationResource>(binding: string | null, resource: Resource) {
  let account: Account<Resource> | null = null, suspended: Pending<Resource> | null = null;
  let receiver: ReceiverLease<Resource> | null = null;
  let snapshot: Snapshot<Resource> = { lease: null, feedback: { status: "idle" }, pending: false };
  const listeners = new Set<() => void>();
  const notify = () => { listeners.forEach(listener => listener()); };
  const publish = (owner: Account<Resource>) => {
    if (!owner.active || account !== owner) return;
    snapshot = { lease: owner.lease, feedback: owner.feedback, pending: !!owner.pending }; notify();
  };
  const current = (lease: Lease<Resource> | null): lease is Lease<Resource> => !!lease?.active && lease.account.active
    && account === lease.account && lease.account.lease === lease && lease.gate.isActive() && AppState.currentState === "active";
  const receiverCurrent = (captured: ReceiverLease<Resource> | null): captured is ReceiverLease<Resource> => !!captured?.active
    && receiver === captured && captured.value.resource === resource && captured.value.sessionBinding === binding
    && captured.value.scope !== null && captured.value.isCurrent();
  const captureReceiver = () => { const captured = receiver; if (!receiverCurrent(captured)) throw receiverChanged(); return captured; };
  const accept = (captured: ReceiverLease<Resource>, authority: CommerceMutationAuthorities[Resource]) => {
    if (!receiverCurrent(captured) || !captured.value.accept(authority)) throw receiverChanged();
  };
  async function execute(lease: Lease<Resource> | null, command: MutationCommand<Resource>, retrying = false): Promise<CommerceMutationOutcome> {
    if (!current(lease) || !binding || binding.length < 16 || !receiverCurrent(receiver)) return "failure";
    const owner = lease.account, previous = owner.pending;
    if (owner.flight || previous && (!retrying || previous.command !== command)) return "failure";
    const createLike = command.operation === "commerce-address-create" || command.operation === "commerce-cart-add";
    const pending: Pending<Resource> = previous ?? { command: Object.freeze({ ...command }),
      idempotencyKey: createLike ? createSessionBoundIdempotencyKey(binding, command.operation)
        : createSessionBoundFingerprintIdempotencyKey(binding, command.operation, command.fingerprint), acknowledged: false, uncertain: false };
    const ticket = {}, targetId = pending.command.targetId ?? null;
    owner.pending = pending; owner.flight = ticket;
    owner.feedback = { status: "submitting", operation: command.operation, targetId }; publish(owner);
    const currentFlight = () => current(lease) && owner.flight === ticket && owner.pending === pending;
    const repository = createSessionBoundCommerceMutationRepository(lease.gate.client, binding, () => current(lease) ? binding : null, {
      publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
    });
    try {
      if (!pending.acknowledged) {
        await pending.command.mutate(pending.idempotencyKey, repository);
        if (!currentFlight()) return "failure";
        pending.acknowledged = true;
      }
      const receiving = captureReceiver();
      const authoritative = await pending.command.readAuthority(repository);
      if (!currentFlight()) return "failure";
      pending.command.verifyAuthority(authoritative);
      if (!currentFlight()) return "failure";
      accept(receiving, authoritative);
      if (!currentFlight()) return "failure";
      owner.pending = null;
      owner.feedback = { status: "success", operation: command.operation, targetId, message: command.successMessage }; publish(owner);
      return "success";
    } catch (error) {
      if (!currentFlight()) return "failure";
      const classified = classifyCommerceMutationFailure(error);
      pending.uncertain ||= pending.acknowledged || classified.retryPolicy === "same-key"
        || isMobileApiError(error) && (error.kind === "protocol" || error.kind === "cancelled");
      const failure = pending.uncertain && classified.retryPolicy !== "sign-in"
        ? { ...classified, retryPolicy: "same-key" as const } : classified;
      if (!pending.uncertain) owner.pending = null;
      let authorityRefreshed = false, authorityRefreshFailure: CommerceReadFailure | null = null;
      // A definite refusal is settled before its optional read. If that read
      // is interrupted there is no pending intent to restore a submitting UI.
      owner.feedback = { status: "failure", operation: command.operation, targetId, authorityRefreshed, authorityRefreshFailure, ...failure }; publish(owner);
      if (failure.retryPolicy === "refresh") {
        try {
          const receiving = captureReceiver();
          const authoritative = await pending.command.readAuthority(repository);
          if (!current(lease) || owner.flight !== ticket) return "failure";
          accept(receiving, authoritative); authorityRefreshed = true;
        } catch (refreshError) {
          if (!current(lease) || owner.flight !== ticket) return "failure";
          authorityRefreshFailure = classifyCommerceReadFailure(refreshError);
        }
      }
      if (!current(lease) || owner.flight !== ticket) return "failure";
      owner.feedback = { status: "failure", operation: command.operation, targetId, authorityRefreshed, authorityRefreshFailure, ...failure }; publish(owner);
      return authorityRefreshed ? "conflict-refreshed" : "failure";
    } finally {
      if (owner.flight === ticket) owner.flight = null;
    }
  }
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect() {
      const owner: Account<Resource> = { active: true, lease: null, pending: suspended, flight: null,
        feedback: suspended ? interrupted(suspended) : { status: "idle" } };
      suspended = null; account = owner; publish(owner);
      return () => {
        owner.active = false; owner.lease?.gate.close();
        if (account !== owner) return;
        suspended = owner.pending; if (suspended && owner.flight) suspended.uncertain = true;
        account = null; snapshot = { lease: null, feedback: { status: "idle" }, pending: false }; notify();
      };
    },
    observe(visible: boolean) {
      const owner = account; if (!owner?.active || !visible) return;
      const lease: Lease<Resource> = { account: owner, active: true, gate: createScreenRequestGate(mobileApi) };
      owner.lease = lease; lease.gate.open(); publish(owner);
      return () => {
        lease.active = false; lease.gate.close();
        if (!owner.active || account !== owner || owner.lease !== lease) return;
        owner.lease = null;
        if (owner.pending) { if (owner.flight) owner.pending.uncertain = true; owner.feedback = interrupted(owner.pending); }
        owner.flight = null; publish(owner);
      };
    },
    receive(value: CommerceAuthorityReceiver<Resource>) {
      const captured: ReceiverLease<Resource> = { value, active: true }; receiver = captured;
      return () => { captured.active = false; if (receiver === captured) receiver = null; };
    },
    execute,
    retry(lease: Lease<Resource> | null) {
      const pending = current(lease) ? lease.account.pending : null;
      return pending ? execute(lease, pending.command, true) : Promise.resolve<CommerceMutationOutcome>("failure");
    },
    reset(lease: Lease<Resource> | null) {
      if (!current(lease) || lease.account.flight || lease.account.pending) return false;
      lease.account.feedback = { status: "idle" }; publish(lease.account); return true;
    },
  };
}

export function useCommerceMutationController<Resource extends CommerceMutationResource>(sessionBinding: string | null, receiver: CommerceAuthorityReceiver<Resource>) {
  const visible = useScreenActivity();
  // Raw identity owns the retained intent. Only an authorized read scope may
  // open a request lease; temporary verification must not discard that intent.
  const authorized = sessionBinding !== null && receiver.sessionBinding === sessionBinding && receiver.scope !== null;
  const store = useMemo(() => createMutationStore(sessionBinding, receiver.resource), [sessionBinding, receiver.resource]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  useLayoutEffect(() => store.connect(), [store]);
  useLayoutEffect(() => store.observe(visible && authorized), [store, visible, authorized]);
  useLayoutEffect(() => store.receive(receiver), [store, receiver]);
  const lease = state.lease;
  return { feedback: state.feedback, busy: state.feedback.status === "submitting", canRetrySameKey: state.pending && state.feedback.status === "failure",
    execute: (command: MutationCommand<Resource>) => visible && authorized ? store.execute(lease, command) : Promise.resolve<CommerceMutationOutcome>("failure"),
    retry: () => visible && authorized ? store.retry(lease) : Promise.resolve<CommerceMutationOutcome>("failure"),
    reset: () => visible && authorized && store.reset(lease) };
}
export type CommerceMutationController<Resource extends CommerceMutationResource> = ReturnType<typeof useCommerceMutationController<Resource>>;
