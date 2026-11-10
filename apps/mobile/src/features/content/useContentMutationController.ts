import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey, type MobileMutationOperation } from "../../platform/network/idempotencyKey.ts";
import { refreshContentMutationAuthority, type ContentAuthorityRefreshFailure } from "../../shared/content/contentMutationRecovery.ts";
import { classifyContentMutationFailure, type ContentMutationFailure } from "../../shared/content/contentMutationState.ts";
import { createPublicContentRepository, type PublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import type { PublicContentAuthorityEvidence } from "../../shared/content/publicContentTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { useInvalidateMarket } from "../../shared/catalog/MarketInvalidationProvider.tsx";
import { zhCN } from "../../shared/messages/zh-CN.ts";

export type ContentMutationOperation = Extract<MobileMutationOperation,
  | "content-follow" | "content-like" | "content-save" | "content-comment-create" | "content-comment-delete"
>;

export type ContentMutationFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting"; readonly operation: ContentMutationOperation; readonly targetId: string }
  | {
      readonly status: "success"; readonly message: string; readonly operation: ContentMutationOperation;
      readonly targetId: string; readonly requestId: string; readonly traceId: string | null;
      readonly replayed: boolean; readonly authorityReads: readonly PublicContentAuthorityEvidence[];
    }
  | ({
      readonly status: "failure"; readonly operation: ContentMutationOperation; readonly targetId: string;
      readonly authorityReads: readonly PublicContentAuthorityEvidence[]; readonly authorityRefreshed: boolean;
      readonly authorityRefreshReads: readonly PublicContentAuthorityEvidence[];
      readonly authorityRefreshFailure: ContentAuthorityRefreshFailure | null;
    } & ContentMutationFailure);

type MutationReceipt = { readonly requestId: string; readonly traceId: string | null; readonly replayed: boolean };
type MutationCommand<T> = {
  readonly fingerprint: string;
  readonly operation: ContentMutationOperation;
  readonly targetId: string;
  readonly successMessage: string;
  mutate(idempotencyKey: string, repository: PublicContentRepository): Promise<MutationReceipt>;
  readAuthority(repository: PublicContentRepository): Promise<T>;
  authorityEvidence(value: T): readonly PublicContentAuthorityEvidence[];
  acceptAuthority(value: T): void;
  verifyAuthority(value: T): void;
};
type Authority = { readonly evidence: readonly PublicContentAuthorityEvidence[]; verify(): void; accept(): void };
type CapturedCommand = Pick<MutationCommand<never>, "fingerprint" | "operation" | "targetId" | "successMessage" | "mutate"> & {
  readAuthority(repository: PublicContentRepository): Promise<Authority>;
};
type PendingOperation = {
  readonly source: object;
  readonly command: CapturedCommand;
  readonly idempotencyKey: string;
  receipt: MutationReceipt | null;
  uncertain: boolean;
};
type MutationOwner = { active: boolean; lease: MutationLease | null; pending: PendingOperation | null; flight: object | null; feedback: ContentMutationFeedback };
type MutationLease = { readonly owner: MutationOwner; readonly gate: ReturnType<typeof createScreenRequestGate>; active: boolean };
type MutationSnapshot = { readonly lease: MutationLease | null; readonly feedback: ContentMutationFeedback };
const initialSnapshot: MutationSnapshot = { lease: null, feedback: { status: "idle" } };
export type ContentMutationOutcome = "success" | "conflict-refreshed" | "failure";

function captureCommand<T>(input: MutationCommand<T>): CapturedCommand {
  const { fingerprint, operation, targetId, successMessage, mutate, readAuthority, authorityEvidence, acceptAuthority, verifyAuthority } = input;
  return Object.freeze({ fingerprint, operation, targetId, successMessage, mutate,
    async readAuthority(repository: PublicContentRepository) {
      const value = await readAuthority(repository);
      return { evidence: authorityEvidence(value), verify: () => verifyAuthority(value), accept: () => acceptAuthority(value) };
    },
  });
}

function failureFeedback(command: CapturedCommand, failure: ContentMutationFailure,
  reads: readonly PublicContentAuthorityEvidence[] = [], refreshed = false,
  refreshReads: readonly PublicContentAuthorityEvidence[] = [], refreshFailure: ContentAuthorityRefreshFailure | null = null): ContentMutationFeedback {
  return { status: "failure", operation: command.operation, targetId: command.targetId, authorityReads: reads,
    authorityRefreshed: refreshed, authorityRefreshReads: refreshReads, authorityRefreshFailure: refreshFailure, ...failure };
}
function interrupted(command: CapturedCommand): ContentMutationFeedback {
  return failureFeedback(command, { kind: "error", code: "SCREEN_NOT_ACTIVE", message: zhCN.screenFocus.unconfirmed,
    retryPolicy: "same-key", traceId: null });
}

/** Local to one hook/account/target. Only committed visibility leases can send. */
function createMutationStore(binding: string | null, upstream: MobileApiClient, invalidateFollowing: () => void) {
  let owner: MutationOwner | null = null, snapshot = initialSnapshot, suspendedPending: PendingOperation | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  const publish = (currentOwner: MutationOwner) => {
    if (owner !== currentOwner || !currentOwner.active) return;
    snapshot = { lease: currentOwner.lease, feedback: currentOwner.feedback }; notify();
  };
  const current = (lease: MutationLease | null): lease is MutationLease => lease !== null && lease.active
    && lease.owner.active && lease.owner === owner && owner.lease === lease && lease.gate.isActive() && AppState.currentState === "active";
  const repositoryFor = (lease: MutationLease) => {
    const optionsFor = (options?: MobileApiRequestOptions): MobileApiRequestOptions => ({ ...options,
      expectedSessionBinding: binding ?? "", assertSessionBinding: () => {
        if (!current(lease)) throw new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: zhCN.screenFocus.inactive });
        options?.assertSessionBinding?.();
      },
    });
    const client: MobileApiClient = {
      request: (path, options) => lease.gate.client.request(path, optionsFor(options)),
      requestWithMetadata: (path, options) => lease.gate.client.requestWithMetadata(path, optionsFor(options)),
    };
    return createPublicContentRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured"
      ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
  };
  async function run(lease: MutationLease | null, pending: PendingOperation): Promise<ContentMutationOutcome> {
    if (!current(lease) || lease.owner.flight) return "failure";
    const currentOwner = lease.owner, command = pending.command, ticket = {};
    currentOwner.pending = pending; currentOwner.flight = ticket;
    currentOwner.feedback = { status: "submitting", operation: command.operation, targetId: command.targetId }; publish(currentOwner);
    const currentFlight = () => current(lease) && currentOwner.flight === ticket;
    const repository = repositoryFor(lease);
    let authorityReads: readonly PublicContentAuthorityEvidence[] = [];
    let invalidateOnFinish = command.operation === "content-follow";
    if (invalidateOnFinish) invalidateFollowing();
    try {
      if (!pending.receipt) {
        const receipt = await command.mutate(pending.idempotencyKey, repository);
        if (!currentFlight()) return "failure";
        pending.receipt = Object.freeze({ requestId: receipt.requestId, traceId: receipt.traceId, replayed: receipt.replayed });
      }
      if (!currentFlight()) return "failure";
      const authority = await command.readAuthority(repository);
      if (!currentFlight()) return "failure";
      authorityReads = authority.evidence;
      try { authority.verify(); }
      catch (error) {
        // This local verification follows a successful typed GET. A transport
        // code alone never proves authority or releases an unknown operation.
        if (!isMobileApiError(error) || error.code !== "CONTENT_AUTHORITY_MISMATCH"
          || !["content-like", "content-save", "content-follow"].includes(command.operation)) throw error;
        authority.accept();
        if (!currentFlight()) return "failure";
        currentOwner.pending = null;
        currentOwner.feedback = failureFeedback(command, classifyContentMutationFailure(error), authorityReads, true, authorityReads);
        publish(currentOwner); return "conflict-refreshed";
      }
      authority.accept();
      if (!currentFlight()) return "failure";
      currentOwner.pending = null;
      currentOwner.feedback = { status: "success", message: command.successMessage, operation: command.operation,
        targetId: command.targetId, ...pending.receipt, authorityReads };
      publish(currentOwner); return "success";
    } catch (error) {
      if (!currentFlight()) return "failure";
      const classified = classifyContentMutationFailure(error);
      pending.uncertain = pending.uncertain || pending.receipt !== null || classified.retryPolicy === "same-key"
        || (isMobileApiError(error) && (error.kind === "protocol" || error.kind === "cancelled"));
      const failure = pending.uncertain && classified.retryPolicy !== "sign-in" ? { ...classified, retryPolicy: "same-key" as const } : classified;
      if (!pending.uncertain) { currentOwner.pending = null; invalidateOnFinish = false; }
      // Settle the refusal before its optional read: losing focus cannot leave
      // submitting feedback when there is no pending write left to recover.
      currentOwner.feedback = failureFeedback(command, failure, authorityReads); publish(currentOwner);
      let authorityRefreshed = false;
      let authorityRefreshReads: readonly PublicContentAuthorityEvidence[] = [];
      let authorityRefreshFailure: ContentAuthorityRefreshFailure | null = null;
      if (failure.retryPolicy === "refresh") {
        const refresh = await refreshContentMutationAuthority(() => command.readAuthority(repository));
        if (!currentFlight()) return "failure";
        if (refresh.status === "success") {
          refresh.authority.accept();
          if (!currentFlight()) return "failure";
          authorityRefreshReads = refresh.authority.evidence; authorityRefreshed = true;
        } else authorityRefreshFailure = refresh.failure;
      }
      if (!currentFlight()) return "failure";
      currentOwner.feedback = failureFeedback(command, failure, authorityReads, authorityRefreshed, authorityRefreshReads, authorityRefreshFailure);
      publish(currentOwner); return authorityRefreshed ? "conflict-refreshed" : "failure";
    } finally {
      if (invalidateOnFinish) invalidateFollowing();
      if (current(lease) && currentOwner.flight === ticket) currentOwner.flight = null;
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect() {
      const currentOwner: MutationOwner = { active: true, lease: null, pending: suspendedPending, flight: null,
        feedback: suspendedPending ? interrupted(suspendedPending.command) : { status: "idle" } };
      suspendedPending = null; owner = currentOwner; publish(currentOwner);
      return () => {
        if (currentOwner.flight && currentOwner.pending?.command.operation === "content-follow") invalidateFollowing();
        currentOwner.active = false; currentOwner.lease?.gate.close();
        if (owner === currentOwner) {
          suspendedPending = currentOwner.pending;
          if (suspendedPending && currentOwner.flight) suspendedPending.uncertain = true;
          owner = null; snapshot = initialSnapshot; notify();
        }
      };
    },
    observe(active: boolean) {
      const currentOwner = owner;
      if (!currentOwner?.active || !active) return;
      const lease: MutationLease = { owner: currentOwner, gate: createScreenRequestGate(upstream), active: true };
      currentOwner.lease = lease; lease.gate.open(); publish(currentOwner);
      return () => {
        if (currentOwner.flight && currentOwner.pending?.command.operation === "content-follow") invalidateFollowing();
        lease.active = false; lease.gate.close();
        if (!currentOwner.active || currentOwner !== owner || currentOwner.lease !== lease) return;
        currentOwner.lease = null; currentOwner.flight = null;
        if (currentOwner.pending) { currentOwner.pending.uncertain = true; currentOwner.feedback = interrupted(currentOwner.pending.command); }
        publish(currentOwner);
      };
    },
    execute<T>(lease: MutationLease | null, command: MutationCommand<T>, retry: boolean): Promise<ContentMutationOutcome> {
      if (!current(lease) || !binding || binding.length < 16 || lease.owner.flight) return Promise.resolve("failure");
      const previous = lease.owner.pending;
      if (previous || retry) return previous && retry && previous.source === command ? run(lease, previous) : Promise.resolve("failure");
      return run(lease, { source: command, command: captureCommand(command),
        idempotencyKey: createSessionBoundIdempotencyKey(binding, command.operation), receipt: null, uncertain: false });
    },
    retry(lease: MutationLease | null) {
      return current(lease) && lease.owner.pending ? run(lease, lease.owner.pending) : Promise.resolve<ContentMutationOutcome>("failure");
    },
    reset(lease: MutationLease | null) {
      if (!current(lease) || lease.owner.flight || lease.owner.pending) return;
      lease.owner.feedback = { status: "idle" }; publish(lease.owner);
    },
  };
}

export function useContentMutationController(sessionBinding: string | null, targetScope = "", visible = true) {
  const activity = useScreenRequestGate(visible);
  const invalidate = useInvalidateMarket();
  const identity = useMemo(() => ({ sessionBinding, targetScope }), [sessionBinding, targetScope]);
  const store = useMemo(() => createMutationStore(identity.sessionBinding, activity.client, () => invalidate("following")), [activity.client, identity, invalidate]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => store.connect(), [store]);
  useLayoutEffect(() => store.observe(activity.active), [activity.active, activity.revision, store]);
  const lease = activity.active && snapshot.lease?.active && snapshot.lease.owner.active ? snapshot.lease : null;
  return { feedback: snapshot.feedback, busy: snapshot.feedback.status === "submitting",
    execute: <T,>(command: MutationCommand<T>, retry = false) => store.execute(lease, command, retry),
    reset: () => store.reset(lease), retry: () => store.retry(lease) };
}
