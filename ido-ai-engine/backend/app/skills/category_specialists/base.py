from abc import abstractmethod
from collections.abc import Sequence
from dataclasses import dataclass

from app.schemas.creative import CategoryCapability
from app.skills.apparel_composition import SKI_TWO_PIECE_FORM
from app.skills.base import BaseSkill, SkillContext
from app.skills.category_specialists.contracts import build_professional_contract

MULTI_VIEW_IDENTITY_RISK = (
    "拒绝同一设计板或展示组中不同视角的产品数量、廓形、结构、配色、材料、图案或位置不一致，"
    "拒绝任一视角凭空增删或替换组件"
)


@dataclass(frozen=True, slots=True)
class CategorySpecialistInput:
    """Stable hand-off from broad family routing to one professional subcategory skill."""

    source: str
    capability: CategoryCapability


class CategorySpecialistSkill(BaseSkill[CategorySpecialistInput, CategoryCapability]):
    """One auditable, independently testable professional product capability."""

    family: str
    subcategory: str
    match_terms: tuple[str, ...]
    priority: int = 100

    @property
    def name(self) -> str:
        return f"category.{self.family}.{self.subcategory}"

    def match_score(self, skill_input: CategorySpecialistInput) -> int:
        if skill_input.capability.family != self.family:
            return 0
        source = skill_input.source.casefold()
        matched_lengths = [len(term) for term in self.match_terms if term.casefold() in source]
        if not matched_lengths:
            return 0
        return self.priority + max(matched_lengths)

    @abstractmethod
    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        """Return only the professional fields owned by this subcategory skill."""

    async def execute(
        self, skill_input: CategorySpecialistInput, context: SkillContext
    ) -> CategoryCapability:
        del context
        capability = skill_input.capability.model_copy(
            update={
                "specialist_skill_id": self.name,
                "subcategory": self.subcategory,
                "specialist_confidence": min(0.99, 0.88 + self.match_score(skill_input) / 10_000),
                **self.capability_updates(skill_input),
            },
            deep=True,
        )
        capability = capability.model_copy(
            update={
                "visual_risk_checks": list(
                    dict.fromkeys([*capability.visual_risk_checks, MULTI_VIEW_IDENTITY_RISK])
                )
            },
            deep=True,
        )
        return capability.model_copy(
            update={"professional_contract": build_professional_contract(capability)},
            deep=True,
        )


class DeclarativeCategorySpecialistSkill(CategorySpecialistSkill):
    """Compact professional skill for subcategories that need no custom algorithm."""

    def __init__(
        self,
        *,
        family: str,
        subcategory: str,
        match_terms: tuple[str, ...],
        product_form: str,
        updates: dict[str, object],
        priority: int = 160,
    ) -> None:
        self.family = family
        self.subcategory = subcategory
        self.match_terms = match_terms
        self.priority = priority
        self._product_form = product_form
        self._updates = updates

    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        # A specialist may add ski construction rules, but cannot collapse an explicit pair.
        product_form = skill_input.capability.product_form
        updates: dict[str, object] = {
            "product_form": product_form
            if product_form == SKI_TWO_PIECE_FORM
            else self._product_form
        }
        for field_name, value in self._updates.items():
            current = getattr(skill_input.capability, field_name, None)
            if isinstance(current, list) and isinstance(value, list):
                updates[field_name] = list(dict.fromkeys([*current, *value]))
            else:
                updates[field_name] = value
        return updates


class CategorySpecialistRegistry:
    """Resolve exactly one highest-confidence specialist without user decisions."""

    def __init__(self, skills: Sequence[CategorySpecialistSkill]) -> None:
        names = [skill.name for skill in skills]
        if len(names) != len(set(names)):
            raise ValueError("category specialist skill names must be unique")
        self._skills = tuple(skills)

    @property
    def skills(self) -> tuple[CategorySpecialistSkill, ...]:
        """Expose an immutable catalogue for release-manifest verification."""

        return self._skills

    def resolve(self, skill_input: CategorySpecialistInput) -> CategorySpecialistSkill | None:
        eligible = self._skills
        if skill_input.capability.product_form == SKI_TWO_PIECE_FORM:
            eligible = tuple(skill for skill in eligible if skill.subcategory == "ski_apparel")
        ranked = sorted(
            ((skill.match_score(skill_input), skill.name, skill) for skill in eligible),
            key=lambda item: (item[0], item[1]),
            reverse=True,
        )
        if not ranked or ranked[0][0] <= 0:
            return None
        return ranked[0][2]

    async def apply(
        self, skill_input: CategorySpecialistInput, context: SkillContext
    ) -> CategoryCapability:
        specialist = self.resolve(skill_input)
        if specialist is None:
            return skill_input.capability
        return await specialist.execute(skill_input, context)
