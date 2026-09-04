import { useCallback, useEffect, useRef, useState } from "react";

import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { refreshContentMutationAuthority, type ContentAuthorityRefreshFailure } from "../../shared/content/contentMutationRecovery.ts";
import { classifyContentMutationFailure, contentMutationFingerprint, type ContentMutationFailure } from "../../shared/content/contentMutationState.ts";
import { ownedContent } from "../../shared/content/ownedContent.ts";
import type {
  CreateOwnedDraftInput,
  OwnedContentMutationReceipt,
  OwnedContentPublication,
  PublishOwnedContentInput,
  WithdrawOwnedContentInput,
} from "../../shared/content/ownedContentTypes.ts";

export type OwnedContentMutationOperation = "content-draft-create" | "content-publication-publish" | "content-publication-withdraw";

type MutationCommand =
  | { readonly operation: "content-draft-create"; readonly input: CreateOwnedDraftInput; readonly fingerprint: string }
  | { readonly operation: "content-publication-publish"; readonly input: PublishOwnedContentInput; readonly fingerprint: string }
  | { readonly operation: "content-publication-withdraw"; readonly input: WithdrawOwnedContentInput; readonly fingerprint: string };

type PendingMutation = { readonly command: MutationCommand; readonly idempotencyKey: string };

export type OwnedContentMutationFeedback =
  | { readonly status: "idle" }
  | { readonly status: "submitting"; readonly operation: OwnedContentMutationOperation }
  | {
      readonly status: "success";
      readonly operation: OwnedContentMutationOperation;
      readonly message: string;
      readonly requestId: string;
      readonly traceId: string | null;
      readonly replayed: boolean;
    }
  | ({
      readonly status: "failure";
      readonly operation: OwnedContentMutationOperation;
      readonly authorityRefreshed: boolean;
      readonly authorityRefreshFailure: ContentAuthorityRefreshFailure | null;
      readonly collectionRefreshRequested: boolean;
    } & ContentMutationFailure);

function commandForCreate(input: CreateOwnedDraftInput): MutationCommand {
  return { operation: "content-draft-create", input, fingerprint: contentMutationFingerprint(input) };
}

function commandForPublish(input: PublishOwnedContentInput): MutationCommand {
  return { operation: "content-publication-publish", input, fingerprint: contentMutationFingerprint(input) };
}

function commandForWithdraw(input: WithdrawOwnedContentInput): MutationCommand {
  return { operation: "content-publication-withdraw", input, fingerprint: contentMutationFingerprint(input) };
}

async function mutate(command: MutationCommand, key: string): Promise<OwnedContentMutationReceipt> {
  if (command.operation === "content-draft-create") return ownedContent.createDraft(command.input, key);
  if (command.operation === "content-publication-publish") return ownedContent.publish(command.input, key);
  return ownedContent.withdraw(command.input, key);
}

function verifyAuthority(command: MutationCommand, receipt: OwnedContentMutationReceipt, authority: OwnedContentPublication): void {
  if (authority.id !== receipt.publication.id) {
    throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_AUTHORITY_ID_MISMATCH", message: "服务端作品标识不一致，已停止确认成功。" });
  }
  if (command.operation === "content-draft-create") {
    if (authority.publicationStatus !== "draft") throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_DRAFT_STATE_MISMATCH", message: "草稿权威状态与写入回执不一致。" });
    return;
  }
  const expectedVersion = command.input.expectedVersion + 1;
  if (authority.publicationVersion !== expectedVersion) {
    throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_VERSION_MISMATCH", message: "作品权威版本与写入回执不一致。" });
  }
  if (command.operation === "content-publication-withdraw" && authority.publicationStatus !== "deleted") {
    throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_WITHDRAW_STATE_MISMATCH", message: "作品尚未进入已撤回状态。" });
  }
  if (command.operation === "content-publication-publish" && !["published", "pending_review"].includes(authority.publicationStatus)) {
    throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_PUBLISH_STATE_MISMATCH", message: "作品尚未进入已发布或待审核状态。" });
  }
}

function successMessage(command: MutationCommand, authority: OwnedContentPublication): string {
  if (command.operation === "content-draft-create") return "草稿已保存，并已从服务端重新读取。";
  if (command.operation === "content-publication-withdraw") return "作品已撤回，并已从服务端重新读取。";
  return authority.publicationStatus === "pending_review"
    ? "作品已进入平台审核队列，并已从服务端重新读取。"
    : "作品已公开发布，并已从服务端重新读取。";
}

export function useOwnedContentMutationController(input: {
  readonly sessionBinding: string | null;
  acceptAuthority(publication: OwnedContentPublication): void;
  refreshAuthority(): void;
}) {
  const [boundFeedback, setBoundFeedback] = useState<{ readonly binding: string | null; readonly value: OwnedContentMutationFeedback }>({ binding: input.sessionBinding, value: { status: "idle" } });
  const [pendingState, setPendingState] = useState<{ readonly binding: string | null; readonly active: boolean }>({ binding: input.sessionBinding, active: false });
  const pending = useRef<PendingMutation | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const binding = useRef(input.sessionBinding);

  useEffect(() => {
    binding.current = input.sessionBinding;
    pending.current = null;
  }, [input.sessionBinding]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const publishFeedback = useCallback((value: OwnedContentMutationFeedback) => {
    if (mounted.current) setBoundFeedback({ binding: input.sessionBinding, value });
  }, [input.sessionBinding]);

  const execute = useCallback(async (command: MutationCommand, retry = false) => {
    if (inFlight.current || !input.sessionBinding) return;
    inFlight.current = true;
    const expectedBinding = input.sessionBinding;
    const previous = pending.current;
    const reuse = retry && previous?.command.operation === command.operation && previous.command.fingerprint === command.fingerprint;
    const key = reuse ? previous.idempotencyKey : createSessionBoundIdempotencyKey(expectedBinding, command.operation);
    pending.current = { command, idempotencyKey: key };
    setPendingState({ binding: expectedBinding, active: true });
    publishFeedback({ status: "submitting", operation: command.operation });
    try {
      const receipt = await mutate(command, key);
      const authority = await ownedContent.getPublication(receipt.publication.id);
      verifyAuthority(command, receipt, authority);
      if (!mounted.current || binding.current !== expectedBinding) return;
      input.acceptAuthority(authority);
      pending.current = null;
      setPendingState({ binding: expectedBinding, active: false });
      publishFeedback({
        status: "success",
        operation: command.operation,
        message: successMessage(command, authority),
        requestId: receipt.requestId,
        traceId: receipt.traceId,
        replayed: receipt.replayed,
      });
    } catch (error) {
      const failure = classifyContentMutationFailure(error);
      if (failure.retryPolicy !== "same-key") {
        pending.current = null;
        setPendingState({ binding: expectedBinding, active: false });
      }
      let authorityRefreshed = false;
      let authorityRefreshFailure: ContentAuthorityRefreshFailure | null = null;
      let collectionRefreshRequested = false;
      if (failure.retryPolicy === "refresh") {
        if (command.operation === "content-draft-create") {
          if (mounted.current && binding.current === expectedBinding) {
            input.refreshAuthority();
            collectionRefreshRequested = true;
          }
        } else {
          const refresh = await refreshContentMutationAuthority(() => ownedContent.getPublication(command.input.creationId));
          if (refresh.status === "success") {
            if (mounted.current && binding.current === expectedBinding) {
              input.acceptAuthority(refresh.authority);
              authorityRefreshed = true;
            }
          } else {
            authorityRefreshFailure = refresh.failure;
          }
        }
      }
      if (mounted.current && binding.current === expectedBinding) {
        publishFeedback({
          status: "failure",
          operation: command.operation,
          authorityRefreshed,
          authorityRefreshFailure,
          collectionRefreshRequested,
          ...failure,
        });
      }
    } finally {
      inFlight.current = false;
    }
  }, [input, publishFeedback]);

  const createDraft = useCallback((draft: CreateOwnedDraftInput) => execute(commandForCreate(draft)), [execute]);
  const publish = useCallback((publication: PublishOwnedContentInput) => execute(commandForPublish(publication)), [execute]);
  const withdraw = useCallback((withdrawal: WithdrawOwnedContentInput) => execute(commandForWithdraw(withdrawal)), [execute]);
  const retry = useCallback(() => pending.current ? execute(pending.current.command, true) : Promise.resolve(), [execute]);
  const reset = useCallback(() => { if (!inFlight.current) { pending.current = null; setPendingState({ binding: input.sessionBinding, active: false }); publishFeedback({ status: "idle" }); } }, [input.sessionBinding, publishFeedback]);
  const feedback = boundFeedback.binding === input.sessionBinding ? boundFeedback.value : { status: "idle" } as const;

  return { feedback, busy: feedback.status === "submitting", payloadLocked: pendingState.binding === input.sessionBinding && pendingState.active, createDraft, publish, withdraw, retry, reset };
}
