import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { AiConversationItem } from "../components/AiDesignConversation";
import {
  updatePipelineStage,
  type DesignPipelineStage,
  type ManufacturingProfile,
  type ManufacturingValidation,
  type ProductTemplateIntelligence,
  type TemplateMatchResult,
} from "../domain/productDesign";
import { getProductDesignSession } from "../services/api";
import { createClientId } from "../utils/clientId";

type DesignResult = {
  imageUrl: string;
  generationId: string;
  mode: "live" | "demo";
};

type RecoverySetters = {
  setTemplateIntelligence: Dispatch<SetStateAction<ProductTemplateIntelligence>>;
  setManufacturingProfile: Dispatch<SetStateAction<ManufacturingProfile>>;
  setTemplateMatch: Dispatch<SetStateAction<TemplateMatchResult | null>>;
  setAiConversation: Dispatch<SetStateAction<AiConversationItem[]>>;
  setGenerating: Dispatch<SetStateAction<boolean>>;
  setAiStage: Dispatch<SetStateAction<"idle" | "understanding" | "generating">>;
  setPipelineStages: Dispatch<SetStateAction<DesignPipelineStage[]>>;
  setFailedGenerationId: Dispatch<SetStateAction<string>>;
  setFailedStrategyId: Dispatch<SetStateAction<string>>;
  setActiveGenerationId: Dispatch<SetStateAction<string>>;
  setGenerationError: Dispatch<SetStateAction<string>>;
  setManufacturingValidation: Dispatch<SetStateAction<ManufacturingValidation | null>>;
  setGeneratedDesign: Dispatch<SetStateAction<DesignResult | null>>;
};

type RecoveryOptions = RecoverySetters & {
  designSessionId: string;
  watchGenerationId: string;
};

function completedPipeline(current: DesignPipelineStage[]) {
  return current.map(stage => (
    stage.id === "visual_generation" || stage.id === "manufacturing_validation"
      ? {
          ...stage,
          status:"completed" as const,
          detail:stage.id === "visual_generation"
            ? "商品效果已持久保存"
            : "已通过制造规则复核",
        }
      : stage
  ));
}

export function useDesignSessionRecovery({
  designSessionId,
  watchGenerationId,
  setTemplateIntelligence,
  setManufacturingProfile,
  setTemplateMatch,
  setAiConversation,
  setGenerating,
  setAiStage,
  setPipelineStages,
  setFailedGenerationId,
  setFailedStrategyId,
  setActiveGenerationId,
  setGenerationError,
  setManufacturingValidation,
  setGeneratedDesign,
}: RecoveryOptions) {
  useEffect(() => {
    if (!designSessionId || designSessionId.startsWith("demo-session-")) return;
    let cancelled = false;
    let pollTimer: number | undefined;

    const syncSession = async () => {
      try {
        const detail = await getProductDesignSession(designSessionId);
        if (cancelled) return;
        setTemplateIntelligence(detail.template);
        setManufacturingProfile(detail.manufacturingProfile);
        setTemplateMatch(detail.templateMatch);

        const versions = detail.finalDesign.versions ?? [];
        setAiConversation(previous => {
          let next = previous.map(item => {
            const version = item.generationId
              ? versions.find(candidate => candidate.generationId === item.generationId)
              : null;
            return version ? {...item, imageUrl:version.imageUrl} : item;
          });
          if (detail.strategies.length && !next.some(item => item.concepts?.length)) {
            next = [
              ...next,
              {
                id:createClientId("restored-strategies"),
                role:"assistant",
                content:"已恢复上次生成的三个可制造设计方向。",
                concepts:detail.strategies,
                templateMatch:detail.templateMatch,
              } satisfies AiConversationItem,
            ];
          }
          const generationId = detail.finalDesign.generationId;
          const strategy = detail.strategies.find(
            item => item.id === detail.finalDesign.strategyId,
          );
          if (
            detail.finalDesign.status === "completed"
            && generationId
            && detail.finalDesign.imageUrl
            && strategy
            && !next.some(item => item.generationId === generationId)
          ) {
            next = [
              ...next,
              {
                id:createClientId("restored-candidate"),
                role:"assistant",
                content:`已恢复「${strategy.title}」商品效果和制造复核结果。`,
                imageUrl:detail.finalDesign.imageUrl,
                generationId,
                mode:detail.finalDesign.mode ?? "demo",
                manufacturingValidation:detail.manufacturingValidation,
              } satisfies AiConversationItem,
            ];
          }
          return next.slice(-14);
        });

        if (
          detail.finalDesign.status === "generating"
          || detail.finalDesign.status === "cancelling"
          || detail.generationJob?.status === "queued"
          || detail.generationJob?.status === "processing"
          || detail.generationJob?.status === "cancel_requested"
        ) {
          const activeId = detail.finalDesign.activeGenerationId
            || detail.generationJob?.generationId
            || watchGenerationId;
          if (activeId) setActiveGenerationId(activeId);
          setGenerating(true);
          setAiStage("generating");
          setPipelineStages(current => updatePipelineStage(
            current,
            "visual_generation",
            detail.generationJob?.status === "queued"
              ? "生成任务已排队，可安全离开后返回"
              : detail.generationJob?.status === "cancel_requested"
                ? "已请求取消，当前模型调用结束后停止保存"
                : "生成任务处理中，刷新页面也不会丢失",
          ));
          pollTimer = window.setTimeout(syncSession, 1800);
          return;
        }

        setGenerating(false);
        setAiStage("idle");
        setActiveGenerationId("");
        if (
          detail.finalDesign.status === "cancelled"
          || detail.generationJob?.status === "cancelled"
        ) {
          setFailedGenerationId("");
          setFailedStrategyId("");
          setGenerationError("已取消本次效果图生成，设计方案仍然保留");
          setPipelineStages(current => current.map(stage => (
            stage.id === "visual_generation"
              ? {...stage, status:"pending", detail:"已取消，可重新选择方案生成"}
              : stage
          )));
          return;
        }
        if (detail.finalDesign.status === "failed") {
          const failedId = detail.finalDesign.failedGenerationId
            || detail.generationJob?.generationId
            || "";
          const canRetry = Boolean(
            failedId
            && detail.finalDesign.retryable
            && detail.generationJob?.retryable !== false,
          );
          setFailedGenerationId(canRetry ? failedId : "");
          setFailedStrategyId(
            canRetry ? detail.finalDesign.pendingStrategyId || "" : "",
          );
          setGenerationError(
            detail.generationJob?.errorMessage
              || (canRetry
                ? "上次效果图生成未完成，可以安全重试"
                : "上次生成输入未通过检查，请调整后重新生成"),
          );
          setPipelineStages(current => current.map(stage => (
            stage.id === "visual_generation"
              ? {...stage, status:"blocked", detail:"失败任务已保留，可继续处理"}
              : stage
          )));
          return;
        }

        if (
          detail.finalDesign.status === "completed"
          && detail.finalDesign.generationId
          && detail.finalDesign.imageUrl
        ) {
          const completedGenerationId = detail.finalDesign.generationId;
          const completedImageUrl = detail.finalDesign.imageUrl;
          setManufacturingValidation(detail.manufacturingValidation);
          setFailedGenerationId("");
          setFailedStrategyId("");
          setPipelineStages(completedPipeline);
          setGeneratedDesign(current => (
            current?.generationId === completedGenerationId
              ? {...current, imageUrl:completedImageUrl}
              : {
                  generationId: completedGenerationId,
                  imageUrl: completedImageUrl,
                  mode: detail.finalDesign.mode ?? "demo",
                }
          ));
        }
      } catch (error) {
        if (!cancelled) {
          setGenerationError(
            error instanceof Error
              ? error.message
              : "设计任务恢复失败，请稍后重试",
          );
          if (watchGenerationId) {
            pollTimer = window.setTimeout(syncSession, 2500);
          }
        }
      }
    };

    void syncSession();
    return () => {
      cancelled = true;
      if (pollTimer) window.clearTimeout(pollTimer);
    };
  }, [
    designSessionId,
    watchGenerationId,
    setAiConversation,
    setAiStage,
    setFailedGenerationId,
    setFailedStrategyId,
    setActiveGenerationId,
    setGeneratedDesign,
    setGenerating,
    setGenerationError,
    setManufacturingProfile,
    setManufacturingValidation,
    setPipelineStages,
    setTemplateIntelligence,
    setTemplateMatch,
  ]);
}
