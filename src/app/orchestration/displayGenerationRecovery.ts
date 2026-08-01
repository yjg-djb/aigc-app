import type { DisplayGenerationSession } from "../services/api";
import {
  describeApiError,
  formatApiErrorMessage,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";

export type DisplayTaskFailure = {
  message: string;
  recoveryRequired: boolean;
};

export type PendingDisplaySubmission = {
  workId: number;
  previousSessionId: string;
  subjectKind: DisplayGenerationSession["subjectKind"];
  scenePreset: string;
};

export class DisplayTaskError extends Error {
  recoveryRequired: boolean;

  constructor(message: string, recoveryRequired = false) {
    super(message);
    this.name = "DisplayTaskError";
    this.recoveryRequired = recoveryRequired;
  }
}

export function describeDisplayTaskFailure(
  error: unknown,
  fallbackMessage: string,
  afterSubmission: boolean,
): DisplayTaskFailure {
  if (error instanceof DisplayTaskError) {
    return {
      message: error.message,
      recoveryRequired: error.recoveryRequired,
    };
  }
  const descriptor = describeApiError(error, fallbackMessage);
  const existingTaskMayStillBeRunning = descriptor.code
    === "AI_ACTIVE_LIMIT_EXCEEDED";
  return {
    message: formatApiErrorMessage(descriptor),
    recoveryRequired: afterSubmission
      && (
        isApiMutationOutcomeUncertain(descriptor)
        || existingTaskMayStillBeRunning
      ),
  };
}

export function displayRecoveryMessage(message: string) {
  return `${message}；生成状态待核验，请勿重复生成`;
}

export function matchesPendingDisplaySubmission(
  session: DisplayGenerationSession,
  pending: PendingDisplaySubmission,
  workId: number,
) {
  return pending.workId === workId
    && session.sessionId !== pending.previousSessionId
    && session.subjectKind === pending.subjectKind
    && session.scenePreset === pending.scenePreset;
}
