import type { MobileApiResponse } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { AiGenerationJob } from "./aiTypes.ts";

type ReceiptOptions = {
  readonly code: string;
  readonly message: string;
  readonly freshStatus: 200 | 201 | 202;
};

export function assertAiMutationReceipt(
  response: MobileApiResponse<unknown>,
  idempotencyKey: string,
  options: ReceiptOptions,
): boolean {
  const replayed = response.idempotencyReplayed;
  const expectedStatus = replayed === null ? null : replayed ? 200 : options.freshStatus;
  if (response.idempotencyKey !== idempotencyKey || replayed === null || response.status !== expectedStatus) {
    throw new MobileApiError({
      kind: "protocol",
      code: options.code,
      message: options.message,
      status: response.status,
      traceId: response.traceId,
      details: {
        expectedKey: idempotencyKey,
        receivedKey: response.idempotencyKey,
        replayed,
        expectedStatus,
        receivedStatus: response.status,
      },
    });
  }
  return replayed;
}

export function assertInitialAiGenerationReceipt(
  job: AiGenerationJob,
  code: string,
  message: string,
  traceId: string | null,
): void {
  if (
    job.status !== "queued"
    || job.attemptCount !== 0
    || job.createdAt !== job.updatedAt
    || job.startedAt !== null
    || job.cancelRequestedAt !== null
    || job.completedAt !== null
  ) {
    throw new MobileApiError({ kind: "protocol", code, message, traceId });
  }
}
