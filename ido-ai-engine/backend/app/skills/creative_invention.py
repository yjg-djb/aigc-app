import re
from dataclasses import dataclass

from app.schemas.creative import (
    CategoryCapability,
    ConstraintAnalysis,
    CreativeAgentInput,
    CreativeExpressionMode,
    CreativeExpressionPolicy,
    CreativeMechanism,
    CreativeMechanismPlan,
    CustomizationMode,
    DesignSpec,
    InterpretationMode,
    InterpretationPolicy,
)
from app.skills.base import BaseSkill, SkillContext


def _unique(values: list[str]) -> list[str]:
    return list(dict.fromkeys(value for value in values if value))


def _positive_marker(source: str, marker: str) -> bool:
    """Ignore obvious negative requests such as '不要搞怪' or 'not playful'."""

    normalized = source.casefold()
    marker_normalized = marker.casefold()
    start = 0
    while True:
        index = normalized.find(marker_normalized, start)
        if index < 0:
            return False
        prefix = normalized[max(0, index - 10) : index]
        if not any(
            negation in prefix
            for negation in ("不要", "不想", "避免", "拒绝", "无需", "no ", "not ", "without ")
        ):
            return True
        start = index + len(marker_normalized)


@dataclass(frozen=True, slots=True)
class CreativeExpressionRoutingSkillInput:
    creative_input: CreativeAgentInput
    constraints: ConstraintAnalysis
    interpretation: InterpretationPolicy


class CreativeExpressionRoutingSkill(
    BaseSkill[CreativeExpressionRoutingSkillInput, CreativeExpressionPolicy]
):
    """Select creative character silently without confusing novelty with semantic depth."""

    _INVENTIVE_MARKERS = (
        "有趣",
        "趣味",
        "好玩",
        "有创意",
        "脑洞",
        "搞怪",
        "反差",
        "惊喜",
        "意想不到",
        "拟物",
        "拟人",
        "视觉错觉",
        "错觉",
        "错视",
        "伪装成",
        "变形成",
        "变成",
        "隐藏机关",
        "打开后",
        "开灯后",
        "影子出现",
        "投影出现",
        "翻开后",
        "反转",
        "会动",
        "可变形",
        "跨界融合",
        "某个角度",
        "侧角度",
        "指定角度",
        "指定视角",
        "一物两用",
        "可替换模块",
        "悬浮感",
        "悬浮错觉",
        "重组",
        "潮玩",
        "夸张造型",
        "playful",
        "whimsical",
        "unexpected",
        "surprising",
        "humorous",
        "trompe",
        "illusion",
        "object metaphor",
        "transform",
        "reveal",
        "category hybrid",
    )
    _PERSONAL_MARKERS = (
        "定制",
        "专属",
        "纪念",
        "名字",
        "姓名",
        "日期",
        "我们的",
        "个人",
        "主题",
        "参考这个",
        "参考图",
        "有设计感",
        "独特",
        "signature",
        "personalized",
        "custom",
        "meaningful",
    )
    _RESTRAINED_MARKERS = (
        "简单",
        "简洁",
        "基础款",
        "普通",
        "克制",
        "低调",
        "不要发挥",
        "不用发挥",
        "simple",
        "basic",
        "plain",
        "restrained",
    )

    @property
    def name(self) -> str:
        return "creative_expression_routing"

    async def execute(
        self, skill_input: CreativeExpressionRoutingSkillInput, context: SkillContext
    ) -> CreativeExpressionPolicy:
        del context
        source = " ".join(
            [
                skill_input.creative_input.text,
                *skill_input.constraints.mandatory_requirements,
                *skill_input.constraints.avoid_requirements,
            ]
        )
        inventive_signals = [
            marker for marker in self._INVENTIVE_MARKERS if _positive_marker(source, marker)
        ]
        if re.search(
            r"(?:做成|设计成|像).{1,24}(?:一样|似的|造型|版本)",
            source,
            flags=re.IGNORECASE,
        ):
            inventive_signals.append("explicit object or category metaphor")
        personal_signals = [
            marker for marker in self._PERSONAL_MARKERS if _positive_marker(source, marker)
        ]
        restrained = any(
            marker.casefold() in source.casefold() for marker in self._RESTRAINED_MARKERS
        )

        if inventive_signals:
            return CreativeExpressionPolicy(
                mode=CreativeExpressionMode.INVENTIVE,
                novelty_target="distinctive" if restrained else "surprising",
                inventive_skills_enabled=True,
                confidence=0.94,
                signals=_unique(inventive_signals)[:20],
                rationale=(
                    "用户明确要求趣味、反差、拟物、机关或跨品类表达；后台启用受品类约束的创意机制，"
                    "但不增加用户选择步骤。"
                ),
            )
        if (
            personal_signals
            or skill_input.interpretation.mode is InterpretationMode.HIGH_CONCEPT
            or skill_input.creative_input.session_signals.has_reference_image
            or bool(skill_input.creative_input.images)
        ):
            signals = [*personal_signals]
            if skill_input.interpretation.mode is InterpretationMode.HIGH_CONCEPT:
                signals.append("semantic depth requires personalized expression")
            if skill_input.creative_input.session_signals.has_reference_image or bool(
                skill_input.creative_input.images
            ):
                signals.append("reference image present without assumed novelty")
            return CreativeExpressionPolicy(
                mode=CreativeExpressionMode.PERSONALIZED,
                novelty_target="distinctive",
                inventive_skills_enabled=False,
                confidence=0.9,
                signals=_unique(signals)[:20],
                rationale="保留个性化和语义转译，但不自动把参考图或私人意义升级为夸张趣味造型。",
            )
        return CreativeExpressionPolicy(
            mode=CreativeExpressionMode.STANDARD,
            novelty_target="restrained",
            inventive_skills_enabled=False,
            confidence=0.92,
            signals=["no explicit inventive or personalization request"],
            rationale="用户没有要求趣味或高辨识创意，保持简洁、专业和低决策负担。",
        )


@dataclass(frozen=True, slots=True)
class MechanismDefinition:
    change_depth: CustomizationMode
    cues: tuple[str, ...]
    operations: tuple[str, ...]
    evidence: tuple[str, ...]
    states: tuple[str, ...] = ()


MECHANISM_DEFINITIONS: dict[CreativeMechanism, MechanismDefinition] = {
    CreativeMechanism.MOTIF_SCALE_RHYTHM: MechanismDefinition(
        change_depth=CustomizationMode.SURFACE_GRAPHIC,
        cues=("图案", "纹样", "蝴蝶", "重复", "放大", "节奏", "motif", "pattern"),
        operations=(
            "只保留一个主图形家族，通过大小、疏密、裁切和跨部位呼应建立节奏",
            "让图形顺应产品分区、接缝、握持或运动方向，避免平均满版",
        ),
        evidence=("远看先读出产品轮廓和主节奏，近看才出现次级细节",),
    ),
    CreativeMechanism.TROMPE_LOEIL: MechanismDefinition(
        change_depth=CustomizationMode.CMF,
        cues=("错觉", "错视", "伪装", "看起来", "真假", "trompe", "illusion"),
        operations=(
            "用透视、阴影、边界或材质差异制造可读错觉，但保持真实产品结构不受骗术影响",
            "让错觉在主要观看角度成立，在其他视角仍能看清真实开合和功能",
        ),
        evidence=("视觉反转可被一眼理解，同时产品依然可使用且不依赖说明文字",),
        states=("primary illusion viewpoint", "truth-revealing alternate viewpoint"),
    ),
    CreativeMechanism.OBJECT_METAPHOR: MechanismDefinition(
        change_depth=CustomizationMode.STRUCTURAL,
        cues=("拟物", "做成", "设计成", "变成", "迷你", "object metaphor"),
        operations=(
            "提取目标物件最少且最强的轮廓、分区和触感特征，重新组织到产品可变外层",
            "保留原产品核心身份，不复制目标物件的品牌、Logo、完整商品外观或无关零件",
        ),
        evidence=("第一眼感到熟悉的跨品类联想，第二眼仍能确认真实产品和使用方式",),
    ),
    CreativeMechanism.CATEGORY_HYBRID: MechanismDefinition(
        change_depth=CustomizationMode.STRUCTURAL,
        cues=("融合", "跨界", "混合", "结合", "跨品类", "hybrid", "fusion"),
        operations=(
            "只借用另一品类的一到两个结构语法或材料特征，与原品类功能骨架融合",
            "统一圆角、比例、材料和细节尺度，避免把两个完整产品生硬拼接",
        ),
        evidence=("两种品类语言形成一个完整产品，而不是拼贴或道具组合",),
    ),
    CreativeMechanism.ANTHROPOMORPHIC_DETAIL: MechanismDefinition(
        change_depth=CustomizationMode.COMPONENT,
        cues=("拟人", "表情", "小手", "小脚", "角色感", "anthropomorphic", "character"),
        operations=(
            "用极少量姿态、比例或软性附属细节建立性格，不默认添加五官和卡通贴纸",
            "附属细节必须避开功能、受力、活动和清洁区域，并与主体材料统一",
        ),
        evidence=("产品有可感知性格，但仍是成熟商品而不是随意粘贴的玩偶",),
    ),
    CreativeMechanism.REVEAL_SURPRISE: MechanismDefinition(
        change_depth=CustomizationMode.COMPONENT,
        cues=("隐藏", "打开后", "翻开后", "揭示", "反转", "口袋", "reveal", "surprise"),
        operations=(
            "把惊喜放进真实开合、翻转、抽取或双面使用路径，静止状态保持完整",
            "揭示前后共享同一视觉线索，使反转有铺垫而不是随机彩蛋",
        ),
        evidence=("初始状态和揭示状态都完整可用，变化过程能被连续验证",),
        states=("before reveal", "interaction in progress", "after reveal"),
    ),
    CreativeMechanism.STATE_TRANSFORM: MechanismDefinition(
        change_depth=CustomizationMode.STRUCTURAL,
        cues=("变形", "折叠", "展开", "组合", "重组", "拆装", "一物两用", "transform"),
        operations=(
            "通过可验证的折叠、滑动、旋转或重组改变使用状态，不依赖悬浮和不可能结构",
            "每个状态都保留明确锁止、受力、收纳和恢复路径",
        ),
        evidence=("至少两个状态具有不同但真实的使用价值，结构关系在各视图一致",),
        states=("initial state", "transformation path", "secondary locked state"),
    ),
    CreativeMechanism.MODULAR_COMPOSITION: MechanismDefinition(
        change_depth=CustomizationMode.COMPONENT,
        cues=("模块", "可替换", "组合", "拼装", "积木", "modular"),
        operations=(
            "用统一比例、接口和圆角组织有限模块，主体在拆除模块后仍完整可用",
            "模块数量服从真实尺度和重心，不用无功能零件制造复杂感",
        ),
        evidence=("模块关系、接口和使用收益在产品本体上可指出",),
        states=("base configuration", "alternate approved configuration"),
    ),
    CreativeMechanism.MATERIAL_CONTRAST: MechanismDefinition(
        change_depth=CustomizationMode.CMF,
        cues=("软硬", "透明", "毛绒", "羽绒", "金属", "磨砂", "反光", "material"),
        operations=(
            "用软硬、哑亮、透明实体、冷暖触感等一组主反差建立记忆点",
            "材料反差服从接触、弯折、散热、清洁和耐磨位置，不做无根据的材质替换",
        ),
        evidence=("材料差异既构成视觉识别，也与触摸或使用区域相关",),
    ),
    CreativeMechanism.NEGATIVE_SPACE_ILLUSION: MechanismDefinition(
        change_depth=CustomizationMode.STRUCTURAL,
        cues=("负空间", "镂空", "悬浮感", "消失", "空隙", "negative space"),
        operations=(
            "用受控空隙、遮挡和连续边界形成轻盈错觉，真实支撑路径必须可见且可信",
            "负空间不得侵入承重、密封、防护、人体接触或设备功能区",
        ),
        evidence=("视觉上产生消失或悬浮感，但结构支撑和安全边界仍可被审核",),
    ),
    CreativeMechanism.KINETIC_DETAIL: MechanismDefinition(
        change_depth=CustomizationMode.COMPONENT,
        cues=("会动", "摆动", "旋转", "随动作", "动态", "kinetic"),
        operations=(
            "让轻量细节随真实动作、气流或操作产生有限运动，并设置回位和防缠绕边界",
            "动态部件不进入视野、关节、设备接口、受力和高摩擦区域",
        ),
        evidence=("静止和运动状态都保持产品识别、功能与审美秩序",),
        states=("rest state", "natural motion state"),
    ),
    CreativeMechanism.ANAMORPHIC_VIEWPOINT: MechanismDefinition(
        change_depth=CustomizationMode.SURFACE_GRAPHIC,
        cues=(
            "某个角度",
            "侧角度",
            "指定角度",
            "指定视角",
            "透视",
            "变形图",
            "两侧",
            "不同角度",
            "anamorphic",
        ),
        operations=(
            "把图形分配到真实连续表面，使指定观看角度形成完整识别，其他角度仍保持有序",
            "严格服从接缝、开启部件、反射、曲率和安全区，不制造结构变化假象",
        ),
        evidence=("指定角度形成清晰合成图形，多视图表面映射连续且不漂移",),
        states=("primary composite viewpoint", "side or alternate viewpoint"),
    ),
    CreativeMechanism.LIGHT_SHADOW_REVEAL: MechanismDefinition(
        change_depth=CustomizationMode.COMPONENT,
        cues=("光影", "投影", "影子", "开灯", "熄灯", "shadow", "light reveal"),
        operations=(
            "让光孔、遮光、漫射或反射结构在开灯后出现第二层图形，不用文字说明代替效果",
            "关灯时产品造型完整，开灯时光分布可用且不产生危险眩光和热积聚",
        ),
        evidence=("开灯前后形成可验证的双状态设计，光效来自真实产品结构",),
        states=("light off", "light on", "projected or reflected detail"),
    ),
    CreativeMechanism.NARRATIVE_SEQUENCE: MechanismDefinition(
        change_depth=CustomizationMode.SURFACE_GRAPHIC,
        cues=("故事", "连续", "前后", "阶段", "系列", "sequence", "narrative"),
        operations=(
            "把内容拆成有限的先后关系，并沿产品真实阅读、穿着、展开或移动路径组织",
            "每一段都用视觉关系承接，避免依赖大段文字解释",
        ),
        evidence=("无需说明文字也能从产品顺序读出起点、转折和结束",),
        states=("sequence overview",),
    ),
}


@dataclass(frozen=True, slots=True)
class CreativeMechanismPlanningSkillInput:
    creative_input: CreativeAgentInput
    design_spec: DesignSpec
    expression: CreativeExpressionPolicy
    category: CategoryCapability


_DEPTH_RANK = {
    CustomizationMode.SURFACE_GRAPHIC: 0,
    CustomizationMode.CMF: 1,
    CustomizationMode.COMPONENT: 2,
    CustomizationMode.BESPOKE_FIT: 2,
    CustomizationMode.STRUCTURAL: 3,
}


class CreativeMechanismPlanningSkill(
    BaseSkill[CreativeMechanismPlanningSkillInput, CreativeMechanismPlan]
):
    """Intersect reusable mechanisms with one category's professional affordances."""

    @property
    def name(self) -> str:
        return "creative_mechanism_planning"

    async def execute(
        self, skill_input: CreativeMechanismPlanningSkillInput, context: SkillContext
    ) -> CreativeMechanismPlan:
        del context
        affordance = skill_input.category.professional_contract.creative_affordance
        if not skill_input.expression.inventive_skills_enabled:
            return CreativeMechanismPlan(
                enabled=False,
                mechanisms=[],
                change_depth=CustomizationMode.CMF,
                rationale="标准或个性化表达不自动启用趣味创意机制。",
            )

        source = " ".join(
            [
                skill_input.creative_input.text,
                skill_input.design_spec.original_request,
                *skill_input.design_spec.must_have,
                *skill_input.design_spec.must_not_lose,
            ]
        ).casefold()
        requested: list[CreativeMechanism] = []
        for mechanism, definition in MECHANISM_DEFINITIONS.items():
            if any(_positive_marker(source, cue) for cue in definition.cues):
                requested.append(mechanism)
        allowed = affordance.allowed_mechanisms
        selected = [mechanism for mechanism in requested if mechanism in allowed]
        if not selected:
            selected = [
                mechanism for mechanism in affordance.preferred_mechanisms if mechanism in allowed
            ]
        if not selected and allowed:
            selected = allowed[:1]
        selected = list(dict.fromkeys(selected))[:2]
        if not selected:
            return CreativeMechanismPlan(
                enabled=False,
                mechanisms=[],
                change_depth=CustomizationMode.CMF,
                hard_rejections=affordance.creative_risks,
                rationale="该品类尚未开放可审核的趣味创意机制，保持专业标准设计。",
            )

        requested_depth = max(
            (MECHANISM_DEFINITIONS[item].change_depth for item in selected),
            key=lambda item: _DEPTH_RANK[item],
        )
        max_depth = affordance.max_change_depth
        change_depth = (
            requested_depth
            if _DEPTH_RANK[requested_depth] <= _DEPTH_RANK[max_depth]
            else max_depth
        )
        definitions = [MECHANISM_DEFINITIONS[item] for item in selected]
        operations = _unique(
            [
                f"所有创意变化限制在 {change_depth.value} 深度，不突破品类核心功能",
                *[operation for definition in definitions for operation in definition.operations],
            ]
        )[:20]
        evidence = _unique(
            [
                "可变区域：" + "；".join(affordance.mutable_zones[:6]),
                "不可改变核心：" + "；".join(affordance.immutable_core[:8]),
                *[item for definition in definitions for item in definition.evidence],
            ]
        )[:20]
        states = _unique(
            [
                *affordance.required_state_views,
                *[state for definition in definitions for state in definition.states],
            ]
        )[:20]
        capped = requested_depth != change_depth
        return CreativeMechanismPlan(
            enabled=True,
            mechanisms=selected,
            change_depth=change_depth,
            design_operations=operations,
            product_native_evidence=evidence,
            interaction_states=states,
            hard_rejections=affordance.creative_risks,
            rationale=(
                "创意机制由用户意图与品类可承载边界的交集产生；"
                + ("原始机制深度已被品类安全边界降级。" if capped else "未突破品类允许深度。")
            ),
        )
