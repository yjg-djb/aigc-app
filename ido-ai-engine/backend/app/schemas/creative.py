from __future__ import annotations

from datetime import UTC, datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID, uuid4

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, HttpUrl


class CreativeProjectStatus(StrEnum):
    DRAFT = "draft"
    READY = "ready"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class CollaborationStrategy(StrEnum):
    """Internal collaboration policy; it is never exposed as a mode picker."""

    AUTO_DELEGATE = "auto_delegate"
    RESULT_COLLABORATION = "result_collaboration"
    PRECISION_EXECUTION = "precision_execution"


class InterpretationMode(StrEnum):
    """Silent complexity routing; users never choose this mode themselves."""

    DIRECT = "direct"
    STANDARD = "standard"
    HIGH_CONCEPT = "high_concept"


class CapabilityStatus(StrEnum):
    """Release state of one subcategory; only APP_READY is public by default."""

    EXPERIMENTAL = "experimental"
    INTERNAL_TEST = "internal_test"
    RELEASE_CANDIDATE = "release_candidate"
    APP_READY = "app_ready"


class ProductRiskTier(StrEnum):
    LOW = "low"
    STANDARD = "standard"
    CONTROLLED = "controlled"
    HIGH_SAFETY = "high_safety"


class ProductionReadiness(StrEnum):
    """What the current visual output may truthfully claim."""

    CONCEPT = "concept"
    SAMPLE_TEMPLATE_REQUIRED = "sample_template_required"
    ENGINEERING_REQUIRED = "engineering_required"


class CustomizationMode(StrEnum):
    SURFACE_GRAPHIC = "surface_graphic"
    CMF = "cmf"
    COMPONENT = "component"
    STRUCTURAL = "structural"
    BESPOKE_FIT = "bespoke_fit"


class CreativeExpressionMode(StrEnum):
    """Orthogonal creative character; independent from semantic interpretation depth."""

    STANDARD = "standard"
    PERSONALIZED = "personalized"
    INVENTIVE = "inventive"


class CreativeMechanism(StrEnum):
    """Reusable ways to create surprise without encoding one reference product."""

    MOTIF_SCALE_RHYTHM = "motif_scale_rhythm"
    TROMPE_LOEIL = "trompe_loeil"
    OBJECT_METAPHOR = "object_metaphor"
    CATEGORY_HYBRID = "category_hybrid"
    ANTHROPOMORPHIC_DETAIL = "anthropomorphic_detail"
    REVEAL_SURPRISE = "reveal_surprise"
    STATE_TRANSFORM = "state_transform"
    MODULAR_COMPOSITION = "modular_composition"
    MATERIAL_CONTRAST = "material_contrast"
    NEGATIVE_SPACE_ILLUSION = "negative_space_illusion"
    KINETIC_DETAIL = "kinetic_detail"
    ANAMORPHIC_VIEWPOINT = "anamorphic_viewpoint"
    LIGHT_SHADOW_REVEAL = "light_shadow_reveal"
    NARRATIVE_SEQUENCE = "narrative_sequence"


class CreativeExpressionPolicy(BaseModel):
    """Server-selected expression lane; ordinary users never choose it manually."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    mode: CreativeExpressionMode = CreativeExpressionMode.STANDARD
    novelty_target: Literal["restrained", "distinctive", "surprising"] = "restrained"
    inventive_skills_enabled: bool = False
    confidence: float = Field(default=0.8, ge=0, le=1)
    signals: list[str] = Field(default_factory=list, max_length=20)
    rationale: str = Field(default="", max_length=1_000)


class CreativeUserProfile(BaseModel):
    """Minimal, non-sensitive creative preferences owned by the APP backend."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    collaboration_tendency: Literal["delegate", "balanced", "direct"] = "balanced"
    design_literacy: float = Field(default=0.0, ge=0, le=1)
    decision_tolerance: Literal["low", "medium", "high"] = "low"
    preferred_styles: list[str] = Field(default_factory=list, max_length=20)
    preferred_colors: list[str] = Field(default_factory=list, max_length=20)
    accepted_elements: list[str] = Field(default_factory=list, max_length=30)
    rejected_elements: list[str] = Field(default_factory=list, max_length=30)
    confidence: float = Field(default=0.0, ge=0, le=1)


class CreativeSessionSignals(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prior_revision_count: int = Field(default=0, ge=0, le=100)
    uses_professional_terms: bool = False
    requests_preservation: bool = False
    has_reference_image: bool = False


class InteractionPolicy(BaseModel):
    """Server-selected behavior for one request, inferred without a user-facing picker."""

    model_config = ConfigDict(extra="forbid")

    strategy: CollaborationStrategy
    question_budget: int = Field(default=0, ge=0, le=1)
    candidate_count: int = Field(default=3, ge=1, le=4)
    initial_result_count: int = Field(default=1, ge=1, le=3)
    auto_assumption_level: Literal["low", "medium", "high"] = "high"
    explanation_level: Literal["minimal", "brief", "detailed"] = "brief"
    max_auto_refine: int = Field(default=1, ge=0, le=2)
    confidence: float = Field(ge=0, le=1)
    signals: list[str] = Field(default_factory=list, max_length=20)


class ConstraintAnalysis(BaseModel):
    """Hard requirements extracted from both free text and structured controls."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    hard_constraints: list[str] = Field(default_factory=list, max_length=40)
    mandatory_requirements: list[str] = Field(default_factory=list, max_length=30)
    avoid_requirements: list[str] = Field(default_factory=list, max_length=30)
    functional_requirements: list[str] = Field(default_factory=list, max_length=30)
    preservation_requirements: list[str] = Field(default_factory=list, max_length=20)
    sources: dict[str, list[str]] = Field(default_factory=dict)


class InterpretationPolicy(BaseModel):
    """Controls whether advanced concept reasoning is warranted for this request."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    mode: InterpretationMode
    advanced_concept_skills_enabled: bool = False
    confidence: float = Field(ge=0, le=1)
    signals: list[str] = Field(default_factory=list, max_length=20)
    rationale: str = Field(default="", max_length=1_000)


class ConceptGraph(BaseModel):
    """Relationship-level meaning used only when high-concept routing is enabled."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool = False
    theme: str = Field(default="", max_length=500)
    relationship_sequence: list[str] = Field(default_factory=list, max_length=12)
    emotional_tone: list[str] = Field(default_factory=list, max_length=12)
    design_dimensions: list[str] = Field(default_factory=list, max_length=12)
    prohibited_shortcuts: list[str] = Field(default_factory=list, max_length=20)


class SemanticEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    semantic_unit: str = Field(min_length=1, max_length=300)
    product_expression: str = Field(min_length=1, max_length=500)
    visible_evidence: str = Field(min_length=1, max_length=500)
    validation_check: str = Field(min_length=1, max_length=500)


class SemanticProductMapping(BaseModel):
    """Maps a concept graph into category-native structure, material and interaction."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool = False
    family: str = Field(default="general", min_length=1, max_length=120)
    structural_operations: list[str] = Field(default_factory=list, max_length=20)
    material_operations: list[str] = Field(default_factory=list, max_length=20)
    interaction_operations: list[str] = Field(default_factory=list, max_length=20)
    evidence: list[SemanticEvidence] = Field(default_factory=list, max_length=20)


class ConceptTranslation(BaseModel):
    """How a user's idea becomes product language without accidental literalism."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    strategy: Literal["literal_allowed", "stylized", "abstract_required"]
    source_concepts: list[str] = Field(default_factory=list, max_length=20)
    semantic_anchors: list[str] = Field(default_factory=list, max_length=20)
    render_anchors: list[str] = Field(default_factory=list, max_length=20)
    allowed_form_language: list[str] = Field(default_factory=list, max_length=20)
    geometric_exclusions: list[str] = Field(default_factory=list, max_length=30)
    forbidden_literal_forms: list[str] = Field(default_factory=list, max_length=30)
    design_operations: list[str] = Field(default_factory=list, max_length=20)
    validation_checks: list[str] = Field(default_factory=list, max_length=20)
    rationale: str = Field(default="", max_length=1_000)


class CustomizationProfile(BaseModel):
    """Where customization is allowed without weakening product function."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    modes: list[CustomizationMode] = Field(default_factory=list, max_length=5)
    design_zones: list[str] = Field(default_factory=list, max_length=20)
    protected_zones: list[str] = Field(default_factory=list, max_length=30)
    critical_dimensions: list[str] = Field(default_factory=list, max_length=20)
    supplier_inputs: list[str] = Field(default_factory=list, max_length=20)


class CreativeAffordanceProfile(BaseModel):
    """How far reusable creative mechanisms may alter one product category."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    allowed_mechanisms: list[CreativeMechanism] = Field(default_factory=list, max_length=20)
    preferred_mechanisms: list[CreativeMechanism] = Field(default_factory=list, max_length=10)
    max_change_depth: CustomizationMode = CustomizationMode.CMF
    immutable_core: list[str] = Field(default_factory=list, max_length=30)
    mutable_zones: list[str] = Field(default_factory=list, max_length=30)
    required_state_views: list[str] = Field(default_factory=list, max_length=20)
    creative_risks: list[str] = Field(default_factory=list, max_length=30)


class CreativeMechanismPlan(BaseModel):
    """Auditable creative move selected after intersecting intent and category affordances."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool = False
    mechanisms: list[CreativeMechanism] = Field(default_factory=list, max_length=3)
    change_depth: CustomizationMode = CustomizationMode.CMF
    design_operations: list[str] = Field(default_factory=list, max_length=20)
    product_native_evidence: list[str] = Field(default_factory=list, max_length=20)
    interaction_states: list[str] = Field(default_factory=list, max_length=20)
    hard_rejections: list[str] = Field(default_factory=list, max_length=30)
    rationale: str = Field(default="", max_length=1_000)


class ProductionProfile(BaseModel):
    """Honest supply-chain boundary carried with every generated concept."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    readiness: ProductionReadiness = ProductionReadiness.SAMPLE_TEMPLATE_REQUIRED
    processes: list[str] = Field(default_factory=list, max_length=20)
    supplier_template_required: bool = True
    sample_validation_required: bool = True
    handoff_artifacts: list[str] = Field(default_factory=list, max_length=20)
    claims_not_allowed: list[str] = Field(default_factory=list, max_length=20)


class VisualIdentityProfile(BaseModel):
    """Category-native identity fields that generation and display must preserve."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    silhouette_locks: list[str] = Field(default_factory=list, max_length=20)
    construction_locks: list[str] = Field(default_factory=list, max_length=30)
    motif_locks: list[str] = Field(default_factory=list, max_length=20)
    required_views: list[str] = Field(default_factory=list, max_length=12)


def _default_presentation_output_kinds() -> list[Literal["model_display", "scene", "poster"]]:
    return ["scene", "poster"]


class CategoryPresentationProfile(BaseModel):
    """One subcategory's display package; users never choose it manually."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    profile_id: str | None = Field(default=None, max_length=180)
    output_kinds: list[Literal["model_display", "scene", "poster"]] = Field(
        default_factory=_default_presentation_output_kinds, min_length=1, max_length=3
    )
    primary_kind: Literal["model_display", "scene", "poster"] = "scene"
    model_direction: str = Field(default="Show truthful human scale when useful.", max_length=1_000)
    scene_direction: str = Field(
        default="Use a believable premium use context at realistic scale.", max_length=1_000
    )
    poster_direction: str = Field(
        default="Keep the exact product dominant and reserve clean copy space outside it.",
        max_length=1_000,
    )
    fidelity_rules: list[str] = Field(default_factory=list, max_length=30)
    allowed_changes: list[str] = Field(default_factory=list, max_length=20)
    forbidden_changes: list[str] = Field(default_factory=list, max_length=30)


class CategoryReviewProfile(BaseModel):
    """Auditable release gate shared by creative, image and presentation agents."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    min_creative_score: float = Field(default=0.85, ge=0, le=1)
    min_user_intent_score: float = Field(default=0.90, ge=0, le=1)
    min_aesthetic_score: float = Field(default=0.85, ge=0, le=1)
    min_presentation_fidelity: float = Field(default=0.93, ge=0, le=1)
    hard_constraints_must_pass: bool = True
    structure_must_pass: bool = True
    visible_rejection_cues: list[str] = Field(default_factory=list, max_length=30)


class ProfessionalCapabilityContract(BaseModel):
    """Single source of truth for creation, making, display and review."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    contract_version: str = Field(default="1.0", max_length=20)
    status: CapabilityStatus = CapabilityStatus.INTERNAL_TEST
    risk_tier: ProductRiskTier = ProductRiskTier.STANDARD
    customization: CustomizationProfile = Field(default_factory=CustomizationProfile)
    creative_affordance: CreativeAffordanceProfile = Field(
        default_factory=CreativeAffordanceProfile
    )
    production: ProductionProfile = Field(default_factory=ProductionProfile)
    visual_identity: VisualIdentityProfile = Field(default_factory=VisualIdentityProfile)
    presentation: CategoryPresentationProfile = Field(default_factory=CategoryPresentationProfile)
    review: CategoryReviewProfile = Field(default_factory=CategoryReviewProfile)


class ProductIdentityFingerprint(BaseModel):
    """Immutable visual hand-off from an approved creative design to display generation."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    fingerprint_version: str = Field(default="1.0", max_length=20)
    specialist_skill_id: str = Field(min_length=1, max_length=180)
    product_form: str = Field(min_length=1, max_length=120)
    locked_requirements: list[str] = Field(default_factory=list, max_length=40)
    silhouette_locks: list[str] = Field(default_factory=list, max_length=20)
    construction_locks: list[str] = Field(default_factory=list, max_length=30)
    palette: list[str] = Field(default_factory=list, max_length=20)
    materials: list[str] = Field(default_factory=list, max_length=20)
    design_elements: list[str] = Field(default_factory=list, max_length=30)
    placements: list[str] = Field(default_factory=list, max_length=20)
    protected_zones: list[str] = Field(default_factory=list, max_length=30)
    required_views: list[str] = Field(default_factory=list, max_length=12)
    allowed_presentation_changes: list[str] = Field(default_factory=list, max_length=20)
    forbidden_presentation_changes: list[str] = Field(default_factory=list, max_length=30)


class CategoryCapability(BaseModel):
    """Extensible category knowledge shared by creation, generation and display."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    family: str = Field(min_length=1, max_length=120)
    product_form: str = Field(min_length=1, max_length=120)
    specialist_skill_id: str | None = Field(default=None, max_length=160)
    subcategory: str | None = Field(default=None, max_length=120)
    specialist_confidence: float | None = Field(default=None, ge=0, le=1)
    functional_defaults: list[str] = Field(default_factory=list, max_length=20)
    manufacturability_checks: list[str] = Field(default_factory=list, max_length=20)
    composition_guidance: list[str] = Field(default_factory=list, max_length=20)
    material_guidance: list[str] = Field(default_factory=list, max_length=20)
    abstract_form_guidance: list[str] = Field(default_factory=list, max_length=20)
    abstract_form_exclusions: list[str] = Field(default_factory=list, max_length=20)
    visual_risk_checks: list[str] = Field(default_factory=list, max_length=20)
    presentation_preferences: list[str] = Field(default_factory=list, max_length=10)
    professional_contract: ProfessionalCapabilityContract = Field(
        default_factory=ProfessionalCapabilityContract
    )


class DesignSpec(BaseModel):
    """Lossless design intent shared by every downstream skill."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    original_request: str = Field(min_length=1, max_length=5_000)
    product_type: str = Field(min_length=1, max_length=120)
    core_intent: str = Field(min_length=1, max_length=1_000)
    must_have: list[str] = Field(default_factory=list, max_length=30)
    must_not_lose: list[str] = Field(default_factory=list, max_length=20)
    must_avoid: list[str] = Field(default_factory=list, max_length=30)
    functional_requirements: list[str] = Field(default_factory=list, max_length=30)
    locked_aspects: list[str] = Field(default_factory=list, max_length=20)
    assumptions: dict[str, list[str]] = Field(default_factory=dict)
    assumption_reasons: dict[str, str] = Field(default_factory=dict)
    explicit_fields: list[str] = Field(default_factory=list, max_length=30)
    revision_history: list[str] = Field(default_factory=list, max_length=30)
    current_revision: str | None = Field(default=None, max_length=2_000)


class DesignBrief(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=160)
    user_request: str = Field(min_length=1, max_length=5_000)
    product_type: str | None = Field(default=None, max_length=120)
    target_audience: str | None = Field(default=None, max_length=500)
    style_keywords: list[str] = Field(default_factory=list, max_length=20)
    color_palette: list[str] = Field(default_factory=list, max_length=20)
    materials: list[str] = Field(default_factory=list, max_length=20)
    design_elements: list[str] = Field(default_factory=list, max_length=30)
    scenes: list[str] = Field(default_factory=list, max_length=20)
    creative_direction: str | None = Field(default=None, max_length=2_000)
    constraints: list[str] = Field(default_factory=list, max_length=30)
    reference_urls: list[HttpUrl] = Field(default_factory=list, max_length=20)
    design_spec: DesignSpec | None = None
    constraint_analysis: ConstraintAnalysis | None = None
    interpretation_policy: InterpretationPolicy | None = None
    creative_expression_policy: CreativeExpressionPolicy | None = None
    creative_mechanism_plan: CreativeMechanismPlan | None = None
    concept_graph: ConceptGraph | None = None
    semantic_mapping: SemanticProductMapping | None = None
    concept_translation: ConceptTranslation | None = None
    category_capability: CategoryCapability | None = None
    identity_fingerprint: ProductIdentityFingerprint | None = None
    recommended_direction_id: str | None = Field(default=None, max_length=120)
    selected_direction: DesignDirection | None = None


class CreativePreferences(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    styles: list[str] = Field(default_factory=list, max_length=20)
    colors: list[str] = Field(default_factory=list, max_length=20)
    materials: list[str] = Field(default_factory=list, max_length=20)
    elements: list[str] = Field(default_factory=list, max_length=30)
    scenes: list[str] = Field(default_factory=list, max_length=20)


class CreativeAgentInput(BaseModel):
    """Structured Phase 2 input accepted by the Creative Agent."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True, str_strip_whitespace=True)

    text: str = Field(
        min_length=1,
        max_length=5_000,
        validation_alias=AliasChoices("text", "request"),
    )
    title: str | None = Field(default=None, max_length=160)
    product_type: str | None = Field(default=None, max_length=120)
    target_audience: str | None = Field(default=None, max_length=500)
    images: list[HttpUrl] = Field(default_factory=list, max_length=20)
    preferences: CreativePreferences = Field(default_factory=CreativePreferences)
    constraints: list[str] = Field(default_factory=list, max_length=30)
    profile: CreativeUserProfile = Field(default_factory=CreativeUserProfile)
    session_signals: CreativeSessionSignals = Field(default_factory=CreativeSessionSignals)
    source_task_id: UUID | None = None
    base_brief: DesignBrief | None = None
    revision_instruction: str | None = Field(default=None, min_length=1, max_length=2_000)
    revision_mode: Literal["lightweight", "cumulative"] = "lightweight"


class IntentAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    objective: str
    title: str
    product_type: str
    target_audience: str
    constraints: list[str] = Field(default_factory=list)
    reference_urls: list[HttpUrl] = Field(default_factory=list)


class StyleAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    style_keywords: list[str]
    color_palette: list[str]
    materials: list[str]
    design_elements: list[str]
    scenes: list[str]


class DesignDirection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    direction_id: str = Field(default="direction-1", min_length=1, max_length=120)
    title: str = Field(default="Recommended direction", min_length=1, max_length=160)
    summary: str = Field(default="", max_length=1_000)
    concept: str
    composition: str
    mood: str
    visual_language: list[str] = Field(default_factory=list, max_length=20)
    palette: list[str] = Field(default_factory=list, max_length=20)
    materials: list[str] = Field(default_factory=list, max_length=20)
    placements: list[str] = Field(default_factory=list, max_length=20)
    design_moves: list[str] = Field(default_factory=list, max_length=20)
    manufacturing_notes: list[str] = Field(default_factory=list, max_length=20)
    semantic_evidence_map: list[SemanticEvidence] = Field(default_factory=list, max_length=20)
    recommended: bool = False


class DesignRevisionPatch(BaseModel):
    """Machine-readable explanation of a low-friction natural-language revision."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    instruction: str = Field(min_length=1, max_length=2_000)
    changed_aspects: list[str] = Field(default_factory=list, max_length=20)
    preserved_aspects: list[str] = Field(default_factory=list, max_length=20)
    placement: list[str] = Field(default_factory=list, max_length=20)
    scale: str | None = Field(default=None, max_length=120)
    palette: list[str] = Field(default_factory=list, max_length=20)


class PreparedPrompt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str
    negative_prompt: str
    parameters: dict[str, str | int | float | bool] = Field(default_factory=dict)
    requirement_trace: dict[str, str] = Field(default_factory=dict)


class CreativeAgentOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    intent: IntentAnalysis
    interaction_policy: InteractionPolicy
    constraint_analysis: ConstraintAnalysis
    interpretation_policy: InterpretationPolicy
    creative_expression_policy: CreativeExpressionPolicy
    creative_mechanism_plan: CreativeMechanismPlan
    concept_graph: ConceptGraph
    semantic_mapping: SemanticProductMapping
    design_spec: DesignSpec
    concept_translation: ConceptTranslation
    category_capability: CategoryCapability
    style: StyleAnalysis
    design_brief: DesignBrief
    direction: DesignDirection
    directions: list[DesignDirection] = Field(default_factory=list, min_length=1, max_length=4)
    prompt_preparation: PreparedPrompt
    profile_used: CreativeUserProfile = Field(default_factory=CreativeUserProfile)
    revision_patch: DesignRevisionPatch | None = None


class CreativeBriefRequest(CreativeAgentInput):
    project_id: UUID
    user_id: UUID


class CreativeBriefResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: UUID
    project_id: UUID
    output: CreativeAgentOutput
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class CreativeProject(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    id: UUID = Field(default_factory=uuid4)
    brief: DesignBrief
    status: CreativeProjectStatus = CreativeProjectStatus.DRAFT
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
