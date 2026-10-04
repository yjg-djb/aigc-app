import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import {
  classifyCommerceMutationFailure,
  type CommerceMutationFailure,
} from "../../shared/commerce/commerceMutationState.ts";
import { refreshCommerceMutationAuthority } from "../../shared/commerce/commerceMutationRecovery.ts";
import type { CommerceReadFailure } from "../../shared/commerce/commerceReadState.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createSessionBoundCommerceMutationRepository, type CommerceMutationRepository } from "../../shared/commerce/commerceSessionRepository.ts";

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
  mutate(idempotencyKey: string, repository: CommerceMutationRepository): Promise<void>;
  readAuthority(repository: CommerceMutationRepository): Promise<T>;
  acceptAuthority(value: T): void;
  verifyAuthority(value: T): void;
};

export function useCommerceMutationController(sessionBinding: string | null) {
  const [boundFeedback, setBoundFeedback] = useState<BoundFeedback>(() => ({ sessionBinding, value: { status: "idle" } }));
  const pending = useRef<PendingOperation | null>(null);
  const retryCommand = useRef<MutationCommand<unknown> | null>(null);
  const inFlight = useRef<object | null>(null);
  const mounted = useRef(true);
  const binding = useRef(sessionBinding);
  const lifetime = useRef(0);
  const [scope, setScope] = useState<{ readonly binding: string | null; readonly lifetime: number } | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    const effectLifetime = lifetime.current + 1;
    lifetime.current = effectLifetime;
    setScope({ binding: sessionBinding, lifetime: effectLifetime });
    binding.current = sessionBinding;
    pending.current = null;
    retryCommand.current = null;
    inFlight.current = null;
    setBoundFeedback({ sessionBinding, value: { status: "idle" } });
    // Cleanup invalidates this committed scope, including retained reset/retry callbacks.
    return () => { mounted.current = false; lifetime.current = effectLifetime + 1; binding.current = null; pending.current = null; retryCommand.current = null; };
  }, [sessionBinding]);

  const publishFeedback = useCallback((value: CommerceMutationFeedback) => {
    setBoundFeedback({ sessionBinding, value });
  }, [sessionBinding]);

  const reset = useCallback(() => {
    if (!scope || scope.lifetime !== lifetime.current || inFlight.current || pending.current || retryCommand.current) return false;
    pending.current = null;
    retryCommand.current = null;
    publishFeedback({ status: "idle" });
    return true;
  }, [publishFeedback, scope]);

  const executeCommand = useCallback(async <T,>(command: MutationCommand<T>, retrying: boolean): Promise<CommerceMutationOutcome> => {
    if (inFlight.current || !mounted.current || !sessionBinding || sessionBinding.length < 16 || binding.current !== sessionBinding
      || !scope || scope.binding !== sessionBinding || scope.lifetime !== lifetime.current
      || (pending.current !== null && (!retrying || retryCommand.current !== command))) return "failure";
    const ticket = {};
    inFlight.current = ticket;
    const targetId = command.targetId ?? null;
    const currentBinding = sessionBinding;
    const currentLifetime = lifetime.current;
    const isCurrent = () => mounted.current && binding.current === currentBinding && lifetime.current === currentLifetime;
    const repository = createSessionBoundCommerceMutationRepository(mobileApi, currentBinding, () => isCurrent() ? currentBinding : null, {
      publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
    });
    let receiptVerified = false;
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
      if (!isCurrent()) return "failure";
      await command.mutate(idempotencyKey, repository);
      if (!isCurrent()) return "failure";
      receiptVerified = true;
      const authoritative = await command.readAuthority(repository);
      if (!isCurrent()) return "failure";
      command.verifyAuthority(authoritative);
      if (!isCurrent()) return "failure";
      command.acceptAuthority(authoritative);
      if (!isCurrent()) return "failure";
      pending.current = null;
      retryCommand.current = null;
      publishFeedback({ status: "success", message: command.successMessage, operation: command.operation, targetId });
      return "success";
    } catch (error) {
      if (!isCurrent()) return "failure";
      const classified = classifyCommerceMutationFailure(error);
      const failure = receiptVerified && classified.retryPolicy === "none"
        ? { ...classified, retryPolicy: "same-key" as const } : classified;
      if (failure.retryPolicy !== "same-key") {
        pending.current = null;
        retryCommand.current = null;
      }
      let authorityRefreshed = false;
      let authorityRefreshFailure: CommerceReadFailure | null = null;
      if (failure.retryPolicy === "refresh") {
        const refresh = await refreshCommerceMutationAuthority(() => command.readAuthority(repository));
        if (!isCurrent()) return "failure";
        if (refresh.status === "success") {
          if (isCurrent()) {
            command.acceptAuthority(refresh.authority);
            if (!isCurrent()) return "failure";
            authorityRefreshed = true;
          }
        } else {
          authorityRefreshFailure = refresh.failure;
        }
      }
      if (isCurrent()) {
        publishFeedback({ status: "failure", operation: command.operation, targetId, authorityRefreshed, authorityRefreshFailure, ...failure });
      }
      return authorityRefreshed ? "conflict-refreshed" : "failure";
    } finally {
      if (inFlight.current === ticket) inFlight.current = null;
    }
  }, [publishFeedback, sessionBinding, scope]);

  const execute = useCallback(<T,>(command: MutationCommand<T>) => executeCommand(command, false), [executeCommand]);

  const retry = useCallback(async (): Promise<CommerceMutationOutcome> => {
    const command = retryCommand.current;
    return command ? executeCommand(command, true) : "failure";
  }, [executeCommand]);

  const feedback: CommerceMutationFeedback = boundFeedback.sessionBinding === sessionBinding
    ? boundFeedback.value
    : { status: "idle" };
  return { feedback, busy: feedback.status === "submitting", canRetrySameKey: feedback.status === "failure" && feedback.retryPolicy === "same-key", execute, retry, reset };
}
