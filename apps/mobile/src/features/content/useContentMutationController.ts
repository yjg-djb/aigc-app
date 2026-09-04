import { useCallback, useEffect, useRef, useState } from "react";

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
  readonly sessionBinding: string | null;
  readonly value: ContentMutationFeedback;
};

export type ContentMutationOutcome = "success" | "conflict-refreshed" | "failure";

export function useContentMutationController(sessionBinding: string | null) {
  const [boundFeedback, setBoundFeedback] = useState<BoundFeedback>({ sessionBinding, value: { status: "idle" } });
  const pending = useRef<PendingOperation | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const binding = useRef(sessionBinding);

  useEffect(() => {
    binding.current = sessionBinding;
    pending.current = null;
  }, [sessionBinding]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const publish = useCallback((value: ContentMutationFeedback) => {
    setBoundFeedback({ sessionBinding, value });
  }, [sessionBinding]);

  const reset = useCallback(() => {
    pending.current = null;
    publish({ status: "idle" });
  }, [publish]);

  const execute = useCallback(async <T,>(command: MutationCommand<T>, retry = false): Promise<ContentMutationOutcome> => {
    if (inFlight.current) return "failure";
    inFlight.current = true;
    const currentBinding = sessionBinding;
    let authorityReads: readonly PublicContentAuthorityEvidence[] = [];
    try {
      const previous = pending.current;
      const reuse = retry && previous?.command.fingerprint === command.fingerprint && previous.command.operation === command.operation;
      const idempotencyKey = reuse
        ? previous.idempotencyKey
        : createSessionBoundIdempotencyKey(currentBinding, command.operation);
      pending.current = { command: command as MutationCommand<unknown>, idempotencyKey };
      publish({ status: "submitting", operation: command.operation, targetId: command.targetId });
      const receipt = await command.mutate(idempotencyKey);
      const authoritative = await command.readAuthority();
      authorityReads = command.authorityEvidence(authoritative);
      command.verifyAuthority(authoritative);
      if (!mounted.current || binding.current !== currentBinding) return "failure";
      command.acceptAuthority(authoritative);
      pending.current = null;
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
      const failure = classifyContentMutationFailure(error);
      if (failure.retryPolicy !== "same-key") pending.current = null;
      let authorityRefreshed = false;
      let authorityRefreshReads: readonly PublicContentAuthorityEvidence[] = [];
      let authorityRefreshFailure: ContentAuthorityRefreshFailure | null = null;
      if (failure.retryPolicy === "refresh") {
        const refresh = await refreshContentMutationAuthority(command.readAuthority);
        if (refresh.status === "success") {
          if (mounted.current && binding.current === currentBinding) {
            command.acceptAuthority(refresh.authority);
            authorityRefreshReads = command.authorityEvidence(refresh.authority);
            authorityRefreshed = true;
          }
        } else {
          authorityRefreshFailure = refresh.failure;
        }
      }
      if (mounted.current && binding.current === currentBinding) {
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
      inFlight.current = false;
    }
  }, [publish, sessionBinding]);

  const retry = useCallback((): Promise<ContentMutationOutcome> => {
    const current = pending.current;
    return current ? execute(current.command, true) : Promise.resolve("failure");
  }, [execute]);

  const feedback = boundFeedback.sessionBinding === sessionBinding ? boundFeedback.value : { status: "idle" } as const;
  return { feedback, busy: feedback.status === "submitting", execute, reset, retry };
}
