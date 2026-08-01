import type { ManufacturingValidation } from "../domain/productDesign";
import {
  applyProductDesignCandidate,
  getProductDesignSession,
  resetProductDesignCandidate,
  type AppliedDesignResult,
  type DesignSessionDetail,
} from "../services/api";
import {
  describeApiError,
  formatApiErrorMessage,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";
import { createClientId } from "../utils/clientId";

export type CreateDesignResult = {
  imageUrl: string;
  generationId: string;
  mode: "live" | "demo";
};

export type CreateDesignVersion = CreateDesignResult & {
  id: string;
  createdAt: number;
  label: string;
};

type VersionControlServices = {
  applyCandidate: typeof applyProductDesignCandidate;
  resetCandidate: typeof resetProductDesignCandidate;
  getSession?: typeof getProductDesignSession;
};

type ApplyCandidateInput = {
  sessionId: string;
  generationId: string;
  conversationId: string;
  currentDesign: CreateDesignResult | null;
  template: {
    id: string;
    imageUrl: string;
  };
  versionId?: string;
  createdAt?: number;
};

type UndoVersionInput = {
  sessionId?: string;
  previousVersion: CreateDesignVersion;
  conversationItems: Array<{
    id: string;
    generationId?: string;
  }>;
};

export type AppliedCreateDesignVersion = {
  previousVersion: CreateDesignVersion;
  design: CreateDesignResult;
  manufacturingValidation: ManufacturingValidation;
  appliedConversationId: string;
  notice: string;
};

export type UndoneCreateDesignVersion = {
  design: CreateDesignResult | null;
  manufacturingValidation: ManufacturingValidation | null;
  appliedConversationId: string;
  notice: string;
  source: "generated_version" | "initial_template";
};

export type ResolvedAppliedCreateDesign = {
  design: CreateDesignResult;
  manufacturingValidation: ManufacturingValidation;
};

const defaultServices: VersionControlServices = {
  applyCandidate: applyProductDesignCandidate,
  resetCandidate: resetProductDesignCandidate,
  getSession: getProductDesignSession,
};

export class CreateVersionControlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreateVersionControlError";
  }
}

export function formatCreateVersionControlFailure(
  error: unknown,
  fallbackMessage: string,
) {
  if (error instanceof CreateVersionControlError) return error.message;
  return formatApiErrorMessage(describeApiError(error, fallbackMessage));
}

function designResultFromApplied(
  applied: AppliedDesignResult,
): CreateDesignResult {
  return {
    imageUrl: applied.finalDesign.imageUrl,
    generationId: applied.finalDesign.generationId,
    mode: applied.finalDesign.mode,
  };
}

async function loadSessionAfterUncertainMutation(
  sessionId: string,
  originalError: unknown,
  actionLabel: string,
  services: VersionControlServices,
) {
  const failure = describeApiError(originalError, `${actionLabel}失败，请稍后重试`);
  if (!isApiMutationOutcomeUncertain(failure)) throw originalError;
  try {
    return await (services.getSession ?? getProductDesignSession)(sessionId);
  } catch {
    throw new CreateVersionControlError(
      `${formatApiErrorMessage(failure)}；${actionLabel}结果暂时无法确认，请勿重复操作，稍后重新同步设计会话`,
    );
  }
}

async function applyCandidateWithRecovery(
  sessionId: string,
  generationId: string,
  actionLabel: string,
  services: VersionControlServices,
): Promise<{
  design: CreateDesignResult;
  manufacturingValidation: ManufacturingValidation;
  recovered: boolean;
}> {
  try {
    const applied = await services.applyCandidate(sessionId, generationId);
    return {
      design: designResultFromApplied(applied),
      manufacturingValidation: applied.manufacturingValidation,
      recovered: false,
    };
  } catch (error) {
    const detail = await loadSessionAfterUncertainMutation(
      sessionId,
      error,
      actionLabel,
      services,
    );
    const resolved = resolveAppliedCreateDesign(detail);
    if (resolved?.design.generationId !== generationId) throw error;
    return { ...resolved, recovered: true };
  }
}

async function resetCandidateWithRecovery(
  sessionId: string,
  services: VersionControlServices,
) {
  try {
    await services.resetCandidate(sessionId);
    return { recovered:false };
  } catch (error) {
    const detail = await loadSessionAfterUncertainMutation(
      sessionId,
      error,
      "回退初始模板",
      services,
    );
    if (detail.finalDesign.appliedGenerationId) throw error;
    return { recovered:true };
  }
}

export function resolveAppliedCreateDesign(
  detail: Pick<DesignSessionDetail, "finalDesign" | "manufacturingValidation">,
): ResolvedAppliedCreateDesign | null {
  const appliedGenerationId = detail.finalDesign.appliedGenerationId;
  if (!appliedGenerationId) return null;

  const appliedVersion = detail.finalDesign.versions?.find(
    version => version.generationId === appliedGenerationId,
  );
  if (appliedVersion) {
    return {
      design: {
        imageUrl: appliedVersion.imageUrl,
        generationId: appliedVersion.generationId,
        mode: appliedVersion.mode,
      },
      manufacturingValidation: appliedVersion.manufacturingValidation,
    };
  }
  if (
    detail.finalDesign.generationId === appliedGenerationId
    && detail.finalDesign.imageUrl
    && detail.finalDesign.mode
  ) {
    return {
      design: {
        imageUrl: detail.finalDesign.imageUrl,
        generationId: appliedGenerationId,
        mode: detail.finalDesign.mode,
      },
      manufacturingValidation: detail.manufacturingValidation,
    };
  }
  return null;
}

export async function applyCreateDesignCandidateVersion(
  {
    sessionId,
    generationId,
    conversationId,
    currentDesign,
    template,
    versionId = createClientId("version"),
    createdAt = Date.now(),
  }: ApplyCandidateInput,
  services: VersionControlServices = defaultServices,
): Promise<AppliedCreateDesignVersion> {
  const applied = await applyCandidateWithRecovery(
    sessionId,
    generationId,
    "应用设计版本",
    services,
  );
  const previousVersion: CreateDesignVersion = currentDesign
    ? {
        ...currentDesign,
        id: versionId,
        createdAt,
        label: "上一版设计",
      }
    : {
        imageUrl: template.imageUrl,
        generationId: `template:${template.id}`,
        mode: "demo",
        id: versionId,
        createdAt,
        label: "初始模板",
      };

  return {
    previousVersion,
    design: applied.design,
    manufacturingValidation: applied.manufacturingValidation,
    appliedConversationId: conversationId,
    notice: applied.recovered
      ? "方案已应用，状态已从服务端恢复，可随时回退"
      : "方案已应用并保存，可随时回退",
  };
}

export async function undoCreateDesignVersion(
  {
    sessionId,
    previousVersion,
    conversationItems,
  }: UndoVersionInput,
  services: VersionControlServices = defaultServices,
): Promise<UndoneCreateDesignVersion> {
  if (previousVersion.generationId.startsWith("template:")) {
    if (!sessionId) {
      throw new CreateVersionControlError("设计会话已失效，无法同步回到初始模板");
    }
    const reset = await resetCandidateWithRecovery(sessionId, services);
    return {
      design: null,
      manufacturingValidation: null,
      appliedConversationId: "",
      notice: reset.recovered
        ? "已回到初始模板，状态已从服务端恢复"
        : "已回到初始模板",
      source: "initial_template",
    };
  }
  if (!sessionId) {
    throw new CreateVersionControlError("设计会话已失效，无法同步回退版本");
  }

  const applied = await applyCandidateWithRecovery(
    sessionId,
    previousVersion.generationId,
    "回退设计版本",
    services,
  );
  const appliedConversationId = conversationItems.find(
    item => item.generationId === applied.design.generationId,
  )?.id ?? "";
  return {
    design: applied.design,
    manufacturingValidation: applied.manufacturingValidation,
    appliedConversationId,
    notice: applied.recovered
      ? "已回到上一版，状态已从服务端恢复"
      : "已回到上一版，服务端应用版本已同步",
    source: "generated_version",
  };
}
