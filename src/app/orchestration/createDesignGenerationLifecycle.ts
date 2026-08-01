import {
  ApiRequestError,
  cancelConstrainedProductDesign,
  generateConstrainedProductDesign,
  retryConstrainedProductDesign,
  type CompletedConstrainedDesignResult,
  type QueuedDesignResult,
} from "../services/api";
import {
  describeApiError,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";

export type DesignGenerationLifecycleServices = {
  start: typeof generateConstrainedProductDesign;
  retry: typeof retryConstrainedProductDesign;
  cancel: typeof cancelConstrainedProductDesign;
};

type StartGenerationAction = {
  type: "start";
  sessionId: string;
  strategyId: string;
  referenceImage?: string;
  billingPriceVersion?: string;
  idempotencyKey: string;
};

type RetryGenerationAction = {
  type: "retry";
  sessionId: string;
  generationId: string;
  billingPriceVersion?: string;
};

export type DesignGenerationAction =
  | StartGenerationAction
  | RetryGenerationAction;

export type DesignGenerationOutcome =
  | {
      state: "completed";
      result: CompletedConstrainedDesignResult;
    }
  | {
      state: "queued";
      generationId: string;
      result: QueuedDesignResult;
    };

export type DesignGenerationFailure = {
  message: string;
  generationId?: string;
  retryable: boolean;
  outcomeUncertain: boolean;
};

export type DesignGenerationCancellation = {
  state: "cancelled" | "cancel_requested";
  response: Awaited<ReturnType<typeof cancelConstrainedProductDesign>>;
};

type DesignGenerationExecutionHandlers = {
  fallbackMessage: string;
  onCompleted: (result: CompletedConstrainedDesignResult) => void;
  onQueued: (generationId: string, result: QueuedDesignResult) => void;
  onFailed: (failure: DesignGenerationFailure) => void;
};

type DesignGenerationCancellationHandlers = {
  fallbackMessage: string;
  onCancelled: (cancellation: DesignGenerationCancellation) => void;
  onCancelRequested: (cancellation: DesignGenerationCancellation) => void;
  onFailed: (failure: DesignGenerationFailure) => void;
};

const defaultServices: DesignGenerationLifecycleServices = {
  start: generateConstrainedProductDesign,
  retry: retryConstrainedProductDesign,
  cancel: cancelConstrainedProductDesign,
};

export async function runCreateDesignGeneration(
  action: DesignGenerationAction,
  services: DesignGenerationLifecycleServices = defaultServices,
): Promise<DesignGenerationOutcome> {
  const result = action.type === "start"
    ? action.billingPriceVersion
      ? await services.start(
          action.sessionId,
          action.strategyId,
          action.referenceImage,
          action.billingPriceVersion,
          action.idempotencyKey,
        )
      : await services.start(
          action.sessionId,
          action.strategyId,
          action.referenceImage,
          undefined,
          action.idempotencyKey,
        )
    : action.billingPriceVersion
      ? await services.retry(
          action.sessionId,
          action.generationId,
          action.billingPriceVersion,
        )
      : await services.retry(
          action.sessionId,
          action.generationId,
        );

  return result.status === "completed"
    ? { state: "completed", result }
    : {
        state: "queued",
        generationId: result.generationId,
        result,
      };
}

export async function requestCreateDesignGenerationCancellation(
  sessionId: string,
  services: DesignGenerationLifecycleServices = defaultServices,
): Promise<DesignGenerationCancellation> {
  const response = await services.cancel(sessionId);
  return {
    state: response.generationJob.status === "cancelled"
      ? "cancelled"
      : "cancel_requested",
    response,
  };
}

export async function executeCreateDesignGeneration(
  action: DesignGenerationAction,
  handlers: DesignGenerationExecutionHandlers,
  services: DesignGenerationLifecycleServices = defaultServices,
): Promise<"completed" | "queued" | "failed"> {
  try {
    const outcome = await runCreateDesignGeneration(action, services);
    if (outcome.state === "completed") {
      handlers.onCompleted(outcome.result);
    } else {
      handlers.onQueued(outcome.generationId, outcome.result);
    }
    return outcome.state;
  } catch (error) {
    handlers.onFailed(describeCreateDesignGenerationFailure(
      error,
      handlers.fallbackMessage,
    ));
    return "failed";
  }
}

export async function executeCreateDesignGenerationCancellation(
  sessionId: string,
  handlers: DesignGenerationCancellationHandlers,
  services: DesignGenerationLifecycleServices = defaultServices,
): Promise<"cancelled" | "cancel_requested" | "failed"> {
  try {
    const cancellation = await requestCreateDesignGenerationCancellation(
      sessionId,
      services,
    );
    if (cancellation.state === "cancelled") {
      handlers.onCancelled(cancellation);
    } else {
      handlers.onCancelRequested(cancellation);
    }
    return cancellation.state;
  } catch (error) {
    handlers.onFailed(describeCreateDesignGenerationFailure(
      error,
      handlers.fallbackMessage,
    ));
    return "failed";
  }
}

export function describeCreateDesignGenerationFailure(
  error: unknown,
  fallbackMessage: string,
): DesignGenerationFailure {
  const descriptor = describeApiError(error, fallbackMessage);
  const outcomeUncertain = isApiMutationOutcomeUncertain(descriptor)
    && descriptor.recoveryAction === "retry";
  if (error instanceof ApiRequestError) {
    return {
      message: descriptor.message,
      generationId: error.generationId,
      retryable: Boolean(error.retryable && error.generationId),
      outcomeUncertain,
    };
  }
  return {
    message: descriptor.message,
    retryable: false,
    outcomeUncertain,
  };
}
