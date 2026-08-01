import {
  isValidCreationPayload,
  requireValidCreationPayload,
  type CreatedProductPayload,
} from "../domain/creation";
import { listCreations, saveCreation } from "../services/api";
import {
  describeApiError,
  formatApiErrorMessage,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";

type CreationSaveServices = {
  save: (payload: CreatedProductPayload) => Promise<CreatedProductPayload>;
  list: () => Promise<CreatedProductPayload[]>;
};

const defaultServices: CreationSaveServices = {
  save: saveCreation<CreatedProductPayload>,
  list: listCreations<CreatedProductPayload>,
};

export class CreationSaveRecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreationSaveRecoveryError";
  }
}

export function formatCreationSaveFailure(
  error: unknown,
  fallbackMessage = "作品保存失败，请稍后重试",
) {
  if (error instanceof CreationSaveRecoveryError) return error.message;
  return formatApiErrorMessage(describeApiError(error, fallbackMessage));
}

function validSavedCreation(value: unknown) {
  try {
    return requireValidCreationPayload(value);
  } catch (error) {
    throw new CreationSaveRecoveryError(
      error instanceof Error
        ? error.message
        : "服务器未返回有效作品，请稍后重试",
    );
  }
}

function matchesSavedCreation(
  candidate: CreatedProductPayload,
  input: CreatedProductPayload,
) {
  return Boolean(
    input.designSessionId
    && candidate.designSessionId === input.designSessionId
    && candidate.generationId === input.generationId,
  );
}

export async function saveCreationWithRecovery(
  payload: CreatedProductPayload,
  services: CreationSaveServices = defaultServices,
) {
  try {
    return {
      payload: validSavedCreation(await services.save(payload)),
      recovered: false,
    };
  } catch (error) {
    if (error instanceof CreationSaveRecoveryError) throw error;
    const failure = describeApiError(error, "作品保存失败，请稍后重试");
    if (!isApiMutationOutcomeUncertain(failure)) throw error;
    let creations: CreatedProductPayload[];
    try {
      creations = await services.list();
    } catch {
      throw new CreationSaveRecoveryError(
        `${formatApiErrorMessage(failure)}；作品保存结果暂时无法确认，请勿重复提交，稍后重新同步“我的创作”`,
      );
    }
    const recovered = creations
      .filter(isValidCreationPayload)
      .find(candidate => matchesSavedCreation(candidate, payload));
    if (!recovered) throw error;
    return {
      payload: recovered,
      recovered: true,
    };
  }
}
