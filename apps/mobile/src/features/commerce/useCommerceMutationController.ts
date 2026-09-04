import { useCallback, useEffect, useRef, useState } from "react";

import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import {
  classifyCommerceMutationFailure,
  type CommerceMutationFailure,
} from "../../shared/commerce/commerceMutationState.ts";
import { refreshCommerceMutationAuthority } from "../../shared/commerce/commerceMutationRecovery.ts";
import type { CommerceReadFailure } from "../../shared/commerce/commerceReadState.ts";

export type CommerceMutationOperation =
  | "commerce-address-create"
  | "commerce-address-update"
  | "commerce-address-delete"
  | "commerce-cart-add"
  | "commerce-cart-update"
  | "commerce-cart-delete";

export type CommerceMutationFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting"; readonly operation: CommerceMutationOperation; readonly targetId: string | null }
  | { readonly status: "success"; readonly message: string; readonly operation: CommerceMutationOperation; readonly targetId: string | null }
  | ({
      readonly status: "failure";
      readonly operation: CommerceMutationOperation;
      readonly targetId: string | null;
      readonly authorityRefreshed: boolean;
      readonly authorityRefreshFailure: CommerceReadFailure | null;
    } & CommerceMutationFailure);

export type CommerceMutationOutcome = "success" | "conflict-refreshed" | "failure";

type PendingOperation = {
  readonly fingerprint: string;
  readonly idempotencyKey: string;
  readonly operation: CommerceMutationOperation;
};

type BoundFeedback = {
  readonly sessionBinding: string | null;
  readonly value: CommerceMutationFeedback;
};

type MutationCommand<T> = {
  readonly fingerprint: string;
  readonly operation: CommerceMutationOperation;
  readonly targetId?: string | null;
  readonly successMessage: string;
  mutate(idempotencyKey: string): Promise<void>;
  readAuthority(): Promise<T>;
  acceptAuthority(value: T): void;
  verifyAuthority(value: T): void;
};

export function useCommerceMutationController(sessionBinding: string | null) {
  const [boundFeedback, setBoundFeedback] = useState<BoundFeedback>(() => ({ sessionBinding, value: { status: "idle" } }));
  const pending = useRef<PendingOperation | null>(null);
  const retryCommand = useRef<MutationCommand<unknown> | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const binding = useRef(sessionBinding);

  useEffect(() => {
    binding.current = sessionBinding;
    pending.current = null;
    retryCommand.current = null;
  }, [sessionBinding]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const publishFeedback = useCallback((value: CommerceMutationFeedback) => {
    setBoundFeedback({ sessionBinding, value });
  }, [sessionBinding]);

  const reset = useCallback(() => {
    pending.current = null;
    retryCommand.current = null;
    publishFeedback({ status: "idle" });
  }, [publishFeedback]);

  const execute = useCallback(async <T,>(command: MutationCommand<T>): Promise<CommerceMutationOutcome> => {
    if (inFlight.current) return "failure";
    inFlight.current = true;
    const targetId = command.targetId ?? null;
    const currentBinding = sessionBinding;
    try {
      const previous = pending.current;
      const createLike = command.operation === "commerce-address-create" || command.operation === "commerce-cart-add";
      const idempotencyKey = previous?.fingerprint === command.fingerprint && previous.operation === command.operation
        ? previous.idempotencyKey
        : createLike
          ? createSessionBoundIdempotencyKey(currentBinding, command.operation)
          : createSessionBoundFingerprintIdempotencyKey(currentBinding, command.operation, command.fingerprint);
      pending.current = { fingerprint: command.fingerprint, idempotencyKey, operation: command.operation };
      retryCommand.current = command as unknown as MutationCommand<unknown>;
      publishFeedback({ status: "submitting", operation: command.operation, targetId });
      await command.mutate(idempotencyKey);
      const authoritative = await command.readAuthority();
      command.verifyAuthority(authoritative);
      if (!mounted.current || binding.current !== currentBinding) return "failure";
      command.acceptAuthority(authoritative);
      pending.current = null;
      retryCommand.current = null;
      publishFeedback({ status: "success", message: command.successMessage, operation: command.operation, targetId });
      return "success";
    } catch (error) {
      const failure = classifyCommerceMutationFailure(error);
      if (failure.retryPolicy !== "same-key") {
        pending.current = null;
        retryCommand.current = null;
      }
      let authorityRefreshed = false;
      let authorityRefreshFailure: CommerceReadFailure | null = null;
      if (failure.retryPolicy === "refresh") {
        const refresh = await refreshCommerceMutationAuthority(command.readAuthority);
        if (refresh.status === "success") {
          if (mounted.current && binding.current === currentBinding) {
            command.acceptAuthority(refresh.authority);
            authorityRefreshed = true;
          }
        } else {
          authorityRefreshFailure = refresh.failure;
        }
      }
      if (mounted.current && binding.current === currentBinding) {
        publishFeedback({ status: "failure", operation: command.operation, targetId, authorityRefreshed, authorityRefreshFailure, ...failure });
      }
      return authorityRefreshed ? "conflict-refreshed" : "failure";
    } finally {
      inFlight.current = false;
    }
  }, [publishFeedback, sessionBinding]);

  const retry = useCallback(async (): Promise<CommerceMutationOutcome> => {
    const command = retryCommand.current;
    return command ? execute(command) : "failure";
  }, [execute]);

  const feedback: CommerceMutationFeedback = boundFeedback.sessionBinding === sessionBinding
    ? boundFeedback.value
    : { status: "idle" };
  return { feedback, busy: feedback.status === "submitting", canRetrySameKey: feedback.status === "failure" && feedback.retryPolicy === "same-key", execute, retry, reset };
}
