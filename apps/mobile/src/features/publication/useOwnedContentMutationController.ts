import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { refreshContentMutationAuthority, type ContentAuthorityRefreshFailure } from "../../shared/content/contentMutationRecovery.ts";
import { classifyContentMutationFailure, contentMutationFingerprint, type ContentMutationFailure } from "../../shared/content/contentMutationState.ts";
import { createOwnedContentRepository, type OwnedContentRepository } from "../../shared/content/ownedContentRepository.ts";
import { assertOwnedContentMutationAuthority, assertOwnedContentMutationReceipt } from "../../shared/content/ownedContentMutationAuthority.ts";
import type {
  CreateOwnedDraftInput,
  OwnedContentMutationReceipt,
  OwnedContentPublication,
  PublishOwnedContentInput,
  UpdateOwnedDraftInput,
  WithdrawOwnedContentInput,
} from "../../shared/content/ownedContentTypes.ts";
import { ownedPublicationProgress, type OwnedContentReadEvidence } from "./useOwnedContentPublications.ts";

export type OwnedContentMutationOperation = "content-draft-create" | "content-draft-update" | "content-publication-publish" | "content-publication-withdraw";

type MutationCommand =
  | { readonly operation: "content-draft-create"; readonly input: CreateOwnedDraftInput; readonly fingerprint: string }
  | { readonly operation: "content-draft-update"; readonly input: UpdateOwnedDraftInput; readonly fingerprint: string }
  | { readonly operation: "content-publication-publish"; readonly input: PublishOwnedContentInput; readonly fingerprint: string }
  | { readonly operation: "content-publication-withdraw"; readonly input: WithdrawOwnedContentInput; readonly fingerprint: string };

type PendingMutation = {
  readonly command: MutationCommand;
  readonly idempotencyKey: string;
  receipt: OwnedContentMutationReceipt | null;
  uncertain: boolean;
};

export type OwnedContentMutationFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting"; readonly operation: OwnedContentMutationOperation }
  | {
      readonly status: "success";
      readonly publicationId: string;
      readonly operation: OwnedContentMutationOperation;
      readonly message: string;
      readonly requestId: string;
      readonly traceId: string | null;
      readonly authorityRequestId: string;
      readonly authorityTraceId: string | null;
      readonly replayed: boolean;
    }
  | ({
      readonly status: "failure";
      readonly operation: OwnedContentMutationOperation;
      readonly authorityRefreshed: boolean;
      readonly authorityRefreshFailure: ContentAuthorityRefreshFailure | null;
      readonly collectionRefreshRequested: boolean;
    } & ContentMutationFailure);

type AuthorityCallbacks = {
  acceptAuthority(publication: OwnedContentPublication, authority: OwnedContentReadEvidence): void;
  refreshAuthority(): void;
};

function commandForCreate(value: CreateOwnedDraftInput): MutationCommand {
  const input = Object.freeze({ title: value.title, body: value.body, ...(value.materialIds ? { materialIds: Object.freeze([...value.materialIds]) } : {}) });
  return Object.freeze({ operation: "content-draft-create", input, fingerprint: contentMutationFingerprint(input) });
}

function commandForUpdateDraft(value: UpdateOwnedDraftInput): MutationCommand {
  const input = Object.freeze({
    creationId: value.creationId,
    expectedVersion: value.expectedVersion,
    title: value.title,
    body: value.body,
    ...(value.relatedProductIds ? { relatedProductIds: Object.freeze([...value.relatedProductIds]) } : {}),
  });
  return Object.freeze({ operation: "content-draft-update", input, fingerprint: contentMutationFingerprint(input) });
}

function commandForPublish(value: PublishOwnedContentInput): MutationCommand {
  const input = Object.freeze({
    creationId: value.creationId,
    expectedVersion: value.expectedVersion,
    kind: value.kind,
    title: value.title,
    body: value.body,
    ...(value.relatedProductIds ? { relatedProductIds: Object.freeze([...value.relatedProductIds]) } : {}),
  });
  return Object.freeze({ operation: "content-publication-publish", input, fingerprint: contentMutationFingerprint(input) });
}

function commandForWithdraw(value: WithdrawOwnedContentInput): MutationCommand {
  const input = Object.freeze({ creationId: value.creationId, expectedVersion: value.expectedVersion, reason: value.reason });
  return Object.freeze({ operation: "content-publication-withdraw", input, fingerprint: contentMutationFingerprint(input) });
}

async function mutate(ownedContent: OwnedContentRepository, command: MutationCommand, key: string): Promise<OwnedContentMutationReceipt> {
  if (command.operation === "content-draft-create") return ownedContent.createDraft(command.input, key);
  if (command.operation === "content-draft-update") return ownedContent.updateDraft(command.input, key);
  if (command.operation === "content-publication-publish") return ownedContent.publish(command.input, key);
  return ownedContent.withdraw(command.input, key);
}

function successMessage(command: MutationCommand, authority: OwnedContentPublication): string {
  if (command.operation === "content-draft-create") return "草稿已保存";
  if (command.operation === "content-draft-update") return "私密草稿已更新";
  if (command.operation === "content-publication-withdraw") return "作品已撤回";
  return authority.publicationStatus === "pending_review"
    ? "已提交，审核通过后将展示在首页"
    : "发布成功";
}

type MutationAccount = {
  active: boolean;
  lease: MutationLease | null;
  pending: PendingMutation | null;
  flight: object | null;
  feedback: OwnedContentMutationFeedback;
};
type MutationLease = { readonly account: MutationAccount; readonly gate: ReturnType<typeof createScreenRequestGate>; active: boolean };
type MutationSnapshot = { readonly lease: MutationLease | null; readonly feedback: OwnedContentMutationFeedback; readonly payloadLocked: boolean };
const initialSnapshot: MutationSnapshot = { lease: null, feedback: { status: "idle" }, payloadLocked: false };

function interrupted(command: MutationCommand): OwnedContentMutationFeedback {
  return { status: "failure", operation: command.operation, kind: "error", code: "SCREEN_NOT_ACTIVE",
    message: "页面已离开，操作结果尚未确认，请返回后重试核对原请求。", retryPolicy: "same-key", traceId: null,
    authorityRefreshed: false, authorityRefreshFailure: null, collectionRefreshRequested: false };
}

/** One hook's account state; connection/visibility leases are created only after commit. */
function createMutationStore(binding: string | null, upstream: MobileApiClient) {
  let account: MutationAccount | null = null, snapshot = initialSnapshot;
  let suspendedPending: PendingMutation | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  const publish = (owner: MutationAccount) => {
    if (!owner.active || account !== owner) return;
    snapshot = { lease: owner.lease, feedback: owner.feedback, payloadLocked: owner.pending !== null };
    notify();
  };
  const current = (lease: MutationLease | null): lease is MutationLease => lease !== null && lease.active
    && lease.account.active && account === lease.account && lease.account.lease === lease
    && lease.gate.isActive() && AppState.currentState === "active";
  const assertCurrent = (lease: MutationLease) => {
    if (!current(lease)) throw new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: "页面已离开" });
  };
  const repositoryFor = (lease: MutationLease) => {
    const optionsFor = (options: MobileApiRequestOptions | undefined): MobileApiRequestOptions => ({
      ...options, expectedSessionBinding: binding ?? "", assertSessionBinding: () => { assertCurrent(lease); options?.assertSessionBinding?.(); },
    });
    const client: MobileApiClient = {
      request: (path, options) => lease.gate.client.request(path, optionsFor(options)),
      requestWithMetadata: (path, options) => lease.gate.client.requestWithMetadata(path, optionsFor(options)),
    };
    return createOwnedContentRepository(client);
  };
  async function execute(lease: MutationLease | null, command: MutationCommand, callbacks: AuthorityCallbacks, retry = false) {
    if (!current(lease) || !binding || binding.length < 16) return;
    const owner = lease.account, previous = owner.pending;
    if (owner.flight || (previous && (!retry || previous.command !== command))) return;
    const pending: PendingMutation = retry && previous ? previous : {
      command, idempotencyKey: createSessionBoundIdempotencyKey(binding, command.operation), receipt: null, uncertain: false,
    };
    const ticket = {};
    owner.pending = pending; owner.flight = ticket;
    owner.feedback = { status: "submitting", operation: command.operation }; publish(owner);
    const ownedContent = repositoryFor(lease);
    const currentFlight = () => current(lease) && owner.flight === ticket && owner.pending === pending;
    try {
      let receipt = pending.receipt;
      if (!receipt) {
        receipt = await mutate(ownedContent, command, pending.idempotencyKey);
        if (!currentFlight()) return;
        assertOwnedContentMutationReceipt(command, receipt.publication);
        pending.receipt = receipt;
      }
      if (!currentFlight()) return;
      const authorityRead = await ownedContent.getPublication(receipt.publication.id), authority = authorityRead.value;
      if (!currentFlight()) return;
      try {
        assertOwnedContentMutationAuthority(receipt.publication, authority);
      } catch (error) {
        // Only this verified GET plus the retained exact receipt can release an
        // operation overtaken by a later publication/moderation transition.
        if (!isMobileApiError(error) || error.code !== "OWNED_CONTENT_AUTHORITY_ADVANCED"
          || ownedPublicationProgress(receipt.publication, authority) !== "advanced") throw error;
        callbacks.acceptAuthority(authority, { requestId: authorityRead.requestId, traceId: authorityRead.traceId });
        if (!currentFlight()) return;
        owner.pending = null;
        owner.feedback = { status: "failure", operation: command.operation, authorityRefreshed: true,
          authorityRefreshFailure: null, collectionRefreshRequested: false, ...classifyContentMutationFailure(error) };
        publish(owner);
        return;
      }
      callbacks.acceptAuthority(authority, { requestId: authorityRead.requestId, traceId: authorityRead.traceId });
      if (!currentFlight()) return;
      owner.pending = null;
      owner.feedback = { status: "success", publicationId: authority.id, operation: command.operation, message: successMessage(command, authority),
        requestId: receipt.requestId, traceId: receipt.traceId, authorityRequestId: authorityRead.requestId,
        authorityTraceId: authorityRead.traceId, replayed: receipt.replayed };
      publish(owner);
    } catch (error) {
      if (!currentFlight()) return;
      const classified = classifyContentMutationFailure(error);
      const uncertain = pending.uncertain || pending.receipt !== null || classified.retryPolicy === "same-key"
        || (isMobileApiError(error) && (error.kind === "protocol" || error.kind === "cancelled"));
      pending.uncertain = uncertain;
      // A later refusal cannot disprove an earlier unknown write. A verified
      // receipt likewise keeps recovery read-only until authority is confirmed.
      const failure = uncertain && classified.retryPolicy !== "sign-in" ? { ...classified, retryPolicy: "same-key" as const } : classified;
      if (!uncertain) owner.pending = null;
      let authorityRefreshed = false;
      let authorityRefreshFailure: ContentAuthorityRefreshFailure | null = null;
      let collectionRefreshRequested = false;
      if (failure.retryPolicy === "refresh") {
        if (command.operation === "content-draft-create") {
          if (!current(lease) || owner.flight !== ticket) return;
          callbacks.refreshAuthority(); collectionRefreshRequested = true;
        } else {
          const refresh = await refreshContentMutationAuthority(() => ownedContent.getPublication(command.input.creationId));
          if (!current(lease) || owner.flight !== ticket) return;
          if (refresh.status === "success") {
            callbacks.acceptAuthority(refresh.authority.value, { requestId: refresh.authority.requestId, traceId: refresh.authority.traceId });
            authorityRefreshed = true;
          } else authorityRefreshFailure = refresh.failure;
        }
      }
      if (!current(lease) || owner.flight !== ticket) return;
      owner.feedback = { status: "failure", operation: command.operation, authorityRefreshed,
        authorityRefreshFailure, collectionRefreshRequested, ...failure };
      publish(owner);
    } finally {
      if (current(lease) && owner.flight === ticket) owner.flight = null;
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect() {
      const owner: MutationAccount = { active: true, lease: null, pending: suspendedPending, flight: null,
        feedback: suspendedPending ? interrupted(suspendedPending.command) : { status: "idle" } };
      suspendedPending = null;
      account = owner; publish(owner);
      return () => {
        owner.active = false; owner.lease?.gate.close();
        if (account === owner) {
          suspendedPending = owner.pending;
          if (suspendedPending && owner.flight) suspendedPending.uncertain = true;
          account = null; snapshot = initialSnapshot; notify();
        }
      };
    },
    observe(active: boolean) {
      const owner = account;
      if (!owner?.active || !active) return;
      const lease: MutationLease = { account: owner, gate: createScreenRequestGate(upstream), active: true };
      owner.lease = lease; lease.gate.open(); publish(owner);
      return () => {
        lease.active = false; lease.gate.close();
        if (!owner.active || account !== owner || owner.lease !== lease) return;
        owner.lease = null; owner.flight = null;
        if (owner.pending) { owner.pending.uncertain = true; owner.feedback = interrupted(owner.pending.command); }
        publish(owner);
      };
    },
    execute,
    retry(lease: MutationLease | null, callbacks: AuthorityCallbacks) {
      return current(lease) && lease.account.pending ? execute(lease, lease.account.pending.command, callbacks, true) : Promise.resolve();
    },
    reset(lease: MutationLease | null) {
      if (!current(lease) || lease.account.flight || lease.account.pending) return;
      lease.account.feedback = { status: "idle" }; publish(lease.account);
    },
  };
}

export function useOwnedContentMutationController(input: { readonly sessionBinding: string | null } & AuthorityCallbacks) {
  const activity = useScreenRequestGate();
  const store = useMemo(() => createMutationStore(input.sessionBinding, activity.client), [activity.client, input.sessionBinding]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => store.connect(), [store]);
  useLayoutEffect(() => store.observe(activity.active), [activity.active, activity.revision, store]);
  const lease = activity.active && snapshot.lease?.active ? snapshot.lease : null;
  return {
    feedback: snapshot.feedback, busy: snapshot.feedback.status === "submitting", payloadLocked: snapshot.payloadLocked,
    createDraft: (draft: CreateOwnedDraftInput) => store.execute(lease, commandForCreate(draft), input),
    updateDraft: (draft: UpdateOwnedDraftInput) => store.execute(lease, commandForUpdateDraft(draft), input),
    publish: (publication: PublishOwnedContentInput) => store.execute(lease, commandForPublish(publication), input),
    withdraw: (withdrawal: WithdrawOwnedContentInput) => store.execute(lease, commandForWithdraw(withdrawal), input),
    retry: () => store.retry(lease, input), reset: () => store.reset(lease),
  };
}
