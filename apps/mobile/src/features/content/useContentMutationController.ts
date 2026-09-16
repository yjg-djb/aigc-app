import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { createSessionBoundIdempotencyKey, type MobileMutationOperation } from "../../platform/network/idempotencyKey.ts";
import { refreshContentMutationAuthority, type ContentAuthorityRefreshFailure } from "../../shared/content/contentMutationRecovery.ts";
import { classifyContentMutationFailure, type ContentMutationFailure } from "../../shared/content/contentMutationState.ts";
import type { PublicContentAuthorityEvidence } from "../../shared/content/publicContentTypes.ts";

export type ContentMutationOperation = Extract<MobileMutationOperation,
  | "content-follow"
  | "content-like"
  | "content-save"
  | "content-comment-create"
  | "content-comment-delete"
>;

export type ContentMutationFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting"; readonly operation: ContentMutationOperation; readonly targetId: string }
  | {
      readonly status: "success";
      readonly message: string;
      readonly operation: ContentMutationOperation;
      readonly targetId: string;
      readonly requestId: string;
      readonly traceId: string | null;
      readonly replayed: boolean;
      readonly authorityReads: readonly PublicContentAuthorityEvidence[];
    }
  | ({
      readonly status: "failure";
      readonly operation: ContentMutationOperation;
      readonly targetId: string;
      readonly authorityReads: readonly PublicContentAuthorityEvidence[];
      readonly authorityRefreshed: boolean;
      readonly authorityRefreshReads: readonly PublicContentAuthorityEvidence[];
      readonly authorityRefreshFailure: ContentAuthorityRefreshFailure | null;
    } & ContentMutationFailure);

type MutationCommand<T> = {
  readonly fingerprint: string;
  readonly operation: ContentMutationOperation;
  readonly targetId: string;
  readonly successMessage: string;
  mutate(idempotencyKey: string): Promise<{
    readonly requestId: string;
    readonly traceId: string | null;
    readonly replayed: boolean;
  }>;
  readAuthority(): Promise<T>;
  authorityEvidence(value: T): readonly PublicContentAuthorityEvidence[];
  acceptAuthority(value: T): void;
  verifyAuthority(value: T): void;
};

type PendingOperation = {
  readonly command: MutationCommand<unknown>;
  readonly idempotencyKey: string;
};

type BoundFeedback = {
  readonly token: symbol;
  readonly value: ContentMutationFeedback;
};

type MutationScope = {
  readonly token: symbol;
  active: boolean;
  inFlight: boolean;
  pending: PendingOperation | null;
};

export type ContentMutationOutcome = "success" | "conflict-refreshed" | "failure";

export function useContentMutationController(sessionBinding: string | null,targetScope="") {
  const owner=JSON.stringify([sessionBinding,targetScope]);
  // A new visit to the same account/target gets a new identity too (A → B → A).
  const token = useMemo(() => Symbol(owner), [owner]);
  const scopeRef = useRef<MutationScope | null>(null);
  const [boundFeedback, setBoundFeedback] = useState<BoundFeedback>({ token, value: { status: "idle" } });
  useLayoutEffect(() => {
    const scope: MutationScope = { token, active: true, inFlight: false, pending: null };
    scopeRef.current = scope;
    return () => { scope.active = false; scope.pending = null; };
  }, [token]);

  const publish = useCallback((value: ContentMutationFeedback) => {
    if (scopeRef.current?.active && scopeRef.current.token === token) setBoundFeedback({ token, value });
  }, [token]);

  const reset = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope?.active || scope.token !== token || scope.inFlight || scope.pending) return;
    publish({ status: "idle" });
  }, [publish, token]);

  const execute = useCallback(async <T,>(command: MutationCommand<T>, retry = false): Promise<ContentMutationOutcome> => {
    const scope = scopeRef.current;
    if (!scope?.active || scope.token !== token || scope.inFlight) return "failure";
    const previous = scope.pending;
    const reuse = retry && previous?.command.fingerprint === command.fingerprint
      && previous.command.operation === command.operation && previous.command.targetId === command.targetId;
    // An unresolved write must not be overwritten by another button or a stale callback.
    if ((previous && !reuse) || (retry && !reuse)) return "failure";
    scope.inFlight = true;
    let authorityReads: readonly PublicContentAuthorityEvidence[] = [];
    try {
      const idempotencyKey = reuse
        ? previous.idempotencyKey
        : createSessionBoundIdempotencyKey(sessionBinding, command.operation);
      scope.pending = { command: command as MutationCommand<unknown>, idempotencyKey };
      publish({ status: "submitting", operation: command.operation, targetId: command.targetId });
      const receipt = await command.mutate(idempotencyKey);
      if (!scope.active) return "failure";
      const authoritative = await command.readAuthority();
      if (!scope.active) return "failure";
      authorityReads = command.authorityEvidence(authoritative);
      command.verifyAuthority(authoritative);
      command.acceptAuthority(authoritative);
      scope.pending = null;
      publish({
        status: "success",
        message: command.successMessage,
        operation: command.operation,
        targetId: command.targetId,
        requestId: receipt.requestId,
        traceId: receipt.traceId,
        replayed: receipt.replayed,
        authorityReads,
      });
      return "success";
    } catch (error) {
      if (!scope.active) return "failure";
      const failure = classifyContentMutationFailure(error);
      if (failure.retryPolicy !== "same-key") scope.pending = null;
      let authorityRefreshed = false;
      let authorityRefreshReads: readonly PublicContentAuthorityEvidence[] = [];
      let authorityRefreshFailure: ContentAuthorityRefreshFailure | null = null;
      if (failure.retryPolicy === "refresh") {
        const refresh = await refreshContentMutationAuthority(command.readAuthority);
        if (refresh.status === "success") {
          if (scope.active) {
            command.acceptAuthority(refresh.authority);
            authorityRefreshReads = command.authorityEvidence(refresh.authority);
            authorityRefreshed = true;
          }
        } else {
          authorityRefreshFailure = refresh.failure;
        }
      }
      if (scope.active) {
        publish({
          status: "failure",
          operation: command.operation,
          targetId: command.targetId,
          authorityReads,
          authorityRefreshed,
          authorityRefreshReads,
          authorityRefreshFailure,
          ...failure,
        });
      }
      return authorityRefreshed ? "conflict-refreshed" : "failure";
    } finally {
      scope.inFlight = false;
    }
  }, [token, publish, sessionBinding]);

  const retry = useCallback((): Promise<ContentMutationOutcome> => {
    const scope = scopeRef.current;
    const current = scope?.active && scope.token === token ? scope.pending : null;
    return current ? execute(current.command, true) : Promise.resolve("failure");
  }, [execute, token]);

  const feedback = boundFeedback.token === token ? boundFeedback.value : { status: "idle" } as const;
  return { feedback, busy: feedback.status === "submitting", execute, reset, retry };
}
