from typing import Literal, cast

from pydantic import JsonValue

from app.agents.base import BaseAgent
from app.agents.context import AgentContext
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.presentation import PresentationAgentOutput
from app.schemas.validation import DesignValidationCheck, DesignValidationReport

VALIDATION_AGENT_NAME = "validation_agent"


class DesignValidationAgent(BaseAgent):
    """Hard gate for lossless intent and structurally complete creative delivery."""

    def __init__(
        self,
        gateway: ModelGateway,
        *,
        require_visual_review: bool = True,
        min_visual_score: float = 0.80,
        min_aesthetic_score: float = 0.80,
    ) -> None:
        super().__init__(gateway)
        if not 0 <= min_visual_score <= 1:
            raise ValueError("min_visual_score must be between 0 and 1")
        if not 0 <= min_aesthetic_score <= 1:
            raise ValueError("min_aesthetic_score must be between 0 and 1")
        self._require_visual_review = require_visual_review
        self._min_visual_score = min_visual_score
        self._min_aesthetic_score = min_aesthetic_score

    @property
    def name(self) -> str:
        return VALIDATION_AGENT_NAME

    def _check(
        self,
        key: str,
        passed: bool,
        message: str,
        *,
        severity: Literal["blocker", "warning"] = "blocker",
    ) -> DesignValidationCheck:
        return DesignValidationCheck(key=key, passed=passed, severity=severity, message=message)

    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        creative_raw = context.intermediate_results.get("creative_agent")
        creative = CreativeAgentOutput.model_validate(creative_raw)
        spec = creative.design_spec
        prompt = creative.prompt_preparation.prompt
        checks: list[DesignValidationCheck] = [
            self._check(
                "original_request_preserved",
                spec.original_request in prompt,
                "最终 Prompt 必须保留用户原始需求",
            ),
            self._check(
                "core_requirements_traced",
                all(
                    item in creative.prompt_preparation.requirement_trace for item in spec.must_have
                ),
                "核心要求必须全部可追踪到 Prompt 区段",
            ),
            self._check(
                "never_omit_present",
                all(item.casefold() in prompt.casefold() for item in spec.must_not_lose),
                "不可丢失的主题必须全部进入最终 Prompt",
            ),
            self._check(
                "avoid_rules_present",
                all(item.casefold() in prompt.casefold() for item in spec.must_avoid),
                "明确禁用项必须全部进入最终 Prompt",
            ),
        ]

        image_raw = context.intermediate_results.get("image_agent")
        if image_raw is not None:
            image = ImageAgentOutput.model_validate(image_raw)
            review = image.visual_review
            visual_not_required = not self._require_visual_review
            # Every asset delivered, at least one with its review's deviations recorded: the
            # user, who sees the image, judges the intent; a broken product still blocks.
            deviations = (
                bool(image.asset_reviews)
                and all(item.deliverable for item in image.asset_reviews)
                and any(item.delivery is not None for item in image.asset_reviews)
            )
            intent: Literal["blocker", "warning"] = "warning" if deviations else "blocker"
            checks.extend(
                [
                    self._check(
                        "image_assets_available",
                        bool(image.images),
                        "图片模型必须返回设计候选",
                    ),
                    self._check(
                        "image_quality_gate",
                        image.quality.passed,
                        "图片结果必须通过意图与输出完整性门禁",
                    ),
                    self._check(
                        "visual_review_executed",
                        review.reviewed or visual_not_required,
                        "生成图片必须完成像素级视觉复核",
                    ),
                    self._check(
                        "visual_review_passed",
                        (review.reviewed and review.passed) or visual_not_required,
                        "视觉复核必须明确判定通过",
                        severity=intent,
                    ),
                    self._check(
                        "visual_score_threshold",
                        (review.reviewed and review.score >= self._min_visual_score)
                        or visual_not_required,
                        f"整体视觉评分低于建议值 {self._min_visual_score:.0%}，可继续润色",
                        severity="warning",
                    ),
                    self._check(
                        "aesthetic_score_threshold",
                        (
                            review.reviewed
                            and review.aesthetic_coherence >= self._min_aesthetic_score
                        )
                        or visual_not_required,
                        f"审美协调度低于建议值 {self._min_aesthetic_score:.0%}，可继续润色",
                        severity="warning",
                    ),
                    self._check(
                        "visual_core_intent_preserved",
                        review.core_intent_preserved or visual_not_required,
                        "核心创意必须在最终图片中清晰保留",
                        severity=intent,
                    ),
                    self._check(
                        "visual_product_structure_valid",
                        review.product_structure_valid or visual_not_required,
                        "最终图片中的产品结构必须合理",
                    ),
                    self._check(
                        "visual_requirements_complete",
                        not review.missing_requirements or visual_not_required,
                        "最终图片不得遗漏明确设计要求",
                        severity=intent,
                    ),
                    self._check(
                        "visual_avoid_rules_respected",
                        not review.violations or visual_not_required,
                        "最终图片不得出现明确禁用项",
                        severity=intent,
                    ),
                ]
            )

        presentation_raw = context.intermediate_results.get("presentation_agent")
        if presentation_raw is not None:
            presentation = PresentationAgentOutput.model_validate(presentation_raw)
            checks.extend(
                [
                    self._check(
                        "presentation_assets_available",
                        bool(presentation.generated_assets),
                        "展示 Agent 必须返回商业展示素材",
                    ),
                    self._check(
                        "presentation_reviews_complete",
                        len(presentation.reviews) == len(presentation.generated_assets),
                        "每张展示图都必须与定稿设计图完成一致性复核",
                    ),
                    self._check(
                        "presentation_fidelity_gate",
                        bool(presentation.reviews)
                        and all(review.passed for review in presentation.reviews),
                        "展示图不得改变已定稿产品的结构、颜色、材质或图案",
                    ),
                    self._check(
                        "presentation_primary_asset",
                        any(
                            asset.asset_id == presentation.decision.primary_asset_id
                            for asset in presentation.generated_assets
                        ),
                        "展示结果必须自动推荐一个有效的主展示图",
                    ),
                ]
            )

        blockers = [
            check.message for check in checks if not check.passed and check.severity == "blocker"
        ]
        warnings = [
            check.message for check in checks if not check.passed and check.severity != "blocker"
        ]
        passed_count = sum(check.passed for check in checks)
        passed = not blockers
        report = DesignValidationReport(
            passed=passed,
            score=passed_count / len(checks),
            checks=checks,
            blockers=blockers,
            warnings=warnings,
            recommendations=(
                [] if passed else ["修复视觉审核与核心要求问题后重新生成，不得交付当前结果"]
            ),
            requires_visual_review=self._require_visual_review,
            outcome="design_gate_passed" if passed else "design_gate_blocked",
        )
        return cast(dict[str, JsonValue], report.model_dump(mode="json"))
