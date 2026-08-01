import {
  getStoreApplication,
  submitStoreApplication,
  type StoreApplication,
  type StoreApplicationInput,
} from "../services/api";
import {
  describeApiError,
  formatApiErrorMessage,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";

type StoreApplicationServices = {
  getApplication: typeof getStoreApplication;
  submitApplication: typeof submitStoreApplication;
};

const defaultServices: StoreApplicationServices = {
  getApplication: getStoreApplication,
  submitApplication: submitStoreApplication,
};

export type StoreApplicationSubmissionResult = {
  application: StoreApplication;
  recovered: boolean;
};

export class StoreApplicationSubmissionError extends Error {
  requiresVerification: boolean;

  constructor(message: string, requiresVerification = false) {
    super(message);
    this.name = "StoreApplicationSubmissionError";
    this.requiresVerification = requiresVerification;
  }
}

export function formatStoreApplicationFailure(
  error: unknown,
  fallbackMessage: string,
): string {
  if (error instanceof StoreApplicationSubmissionError) return error.message;
  return formatApiErrorMessage(describeApiError(error, fallbackMessage));
}

function isAuthoritativeApplication(
  application: StoreApplication | null,
): application is StoreApplication {
  return Boolean(
    application
    && (application.status === "pending" || application.status === "active"),
  );
}

export async function submitStoreApplicationWithRecovery(
  input: StoreApplicationInput,
  services: StoreApplicationServices = defaultServices,
): Promise<StoreApplicationSubmissionResult> {
  try {
    return {
      application: await services.submitApplication(input),
      recovered: false,
    };
  } catch (error) {
    const failure = describeApiError(error, "店铺申请提交失败");
    if (!isApiMutationOutcomeUncertain(failure)) throw error;

    let current: StoreApplication | null;
    try {
      current = await services.getApplication();
    } catch {
      throw new StoreApplicationSubmissionError(
        "申请提交结果暂时无法确认，请先核验申请状态，不要重复提交",
        true,
      );
    }

    if (isAuthoritativeApplication(current)) {
      return { application: current, recovered: true };
    }

    throw error;
  }
}
