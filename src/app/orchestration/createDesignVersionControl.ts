import type { ManufacturingValidation } from "../domain/productDesign";
import {
  applyProductDesignCandidate,
  resetProductDesignCandidate,
  type AppliedDesignResult,
  type DesignSessionDetail,
} from "../services/api";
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
};

function designResultFromApplied(
  applied: AppliedDesignResult,
): CreateDesignResult {
  return {
    imageUrl: applied.finalDesign.imageUrl,
    generationId: applied.finalDesign.generationId,
    mode: applied.finalDesign.mode,
  };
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
  const applied = await services.applyCandidate(sessionId, generationId);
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
    design: designResultFromApplied(applied),
    manufacturingValidation: applied.manufacturingValidation,
    appliedConversationId: conversationId,
    notice: "方案已应用并保存，可随时回退",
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
      throw new Error("设计会话已失效，无法同步回到初始模板");
    }
    await services.resetCandidate(sessionId);
    return {
      design: null,
      manufacturingValidation: null,
      appliedConversationId: "",
      notice: "已回到初始模板",
      source: "initial_template",
    };
  }
  if (!sessionId) {
    throw new Error("设计会话已失效，无法同步回退版本");
  }

  const applied = await services.applyCandidate(
    sessionId,
    previousVersion.generationId,
  );
  const appliedConversationId = conversationItems.find(
    item => item.generationId === applied.finalDesign.generationId,
  )?.id ?? "";
  return {
    design: designResultFromApplied(applied),
    manufacturingValidation: applied.manufacturingValidation,
    appliedConversationId,
    notice: "已回到上一版，服务端应用版本已同步",
    source: "generated_version",
  };
}
