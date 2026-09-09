from app.skills.category_specialists.base import (
    CategorySpecialistInput,
    CategorySpecialistSkill,
)


def _unique(*groups: list[str]) -> list[str]:
    return list(dict.fromkeys(item for group in groups for item in group if item))


class _DeviceCaseSkill(CategorySpecialistSkill):
    """Design intelligence for a device case, independent of supplier routing."""

    family = "device_accessory"
    priority = 340
    product_form: str

    def _functional(self) -> list[str]:
        raise NotImplementedError

    def _manufacturing(self) -> list[str]:
        raise NotImplementedError

    def _composition(self) -> list[str]:
        raise NotImplementedError

    def _abstract_guidance(self) -> list[str]:
        raise NotImplementedError

    def _abstract_exclusions(self) -> list[str]:
        raise NotImplementedError

    def _risks(self) -> list[str]:
        raise NotImplementedError

    def _presentation(self) -> list[str]:
        raise NotImplementedError

    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        current = skill_input.capability
        return {
            "product_form": self.product_form,
            "functional_defaults": _unique(current.functional_defaults, self._functional()),
            "manufacturability_checks": _unique(
                current.manufacturability_checks, self._manufacturing()
            ),
            "composition_guidance": _unique(
                current.composition_guidance, self._composition()
            ),
            "material_guidance": _unique(
                current.material_guidance,
                [
                    "把颜色、表面光泽、透明度、触感和可见起伏定义为设计结果，不在创作阶段替用户选择生产工艺",
                    "供应链系统在设计确认后，根据目标壳体SKU、材料、批量、预算和供应商打样能力匹配实现路线",
                    "概念图只承诺可见设计意图；精确适配、耐磨、附着、跌落和无线充电表现必须由目标设备样件验证",
                ],
            ),
            "abstract_form_guidance": _unique(
                current.abstract_form_guidance, self._abstract_guidance()
            ),
            "abstract_form_exclusions": _unique(
                current.abstract_form_exclusions, self._abstract_exclusions()
            ),
            "visual_risk_checks": _unique(current.visual_risk_checks, self._risks()),
            "presentation_preferences": self._presentation(),
        }


class PhoneCaseSkill(_DeviceCaseSkill):
    subcategory = "phone_case"
    match_terms = ("手机壳", "手机保护壳", "phone case", "smartphone case")
    product_form = "手机壳"

    def _functional(self) -> list[str]:
        return [
            "锁定同一目标手机或同一供应商空白模板；所有视图的机身比例、摄像头模组和孔位必须完全一致",
            "定制内容只出现在壳体背面外表面或供应商批准的侧面安全区；手机正面始终是正常亮屏或纯黑熄屏，屏幕上绝不复制壳体图案",
            "保持摄像头、闪光灯、传感器、按键、麦克风、扬声器、充电口、无线充电区、包边和抬高保护真实可用",
            "未提供具体机型时只做供应商模板候选，不宣称精确适配；生产前必须绑定具体机型模板",
        ]

    def _manufacturing(self) -> list[str]:
        return [
            "先锁定手机型号、年款、摄像头模组和供应商壳体SKU，再展开背板、侧边、镜头岛与功能开孔安全区",
            "核对壳体材料组合、壁厚、软硬连接、包边公差、装拆路径、屏幕与镜头抬高量",
            "把最终视觉稿交给供应链系统做材料、颜色、表面效果与可制造路线匹配；创作Agent不输出自动选工艺结论",
        ]

    def _composition(self) -> list[str]:
        return [
            "把摄像头岛当作既有的不对称构图锚点：主视觉与它建立留白、对齐或方向关系，不围成廉价装饰框",
            "建立主次层级：一个清晰的主节奏、一层克制的次级细节和至多一个强调色，避免全背板平均铺满",
            "让图形沿壳体长向、握持路径或边缘转折自然生长，使设计像属于产品本体而不是贴上去的矩形图片",
            "给镜头岛、底部握持区和品牌空白区保留呼吸感；远看有完整轮廓，近看才出现细节",
        ]

    def _abstract_guidance(self) -> list[str]:
        return [
            "把画画、城市、记忆或声音等来源转译为线条压力、密度变化、停顿、叠色边界和负空间，不默认画成惯用图标",
            "需要安静日常感时用低对比大留白与局部精细线；需要鲜明个性时用一处强方向运动而不是增加更多元素",
            "用户只要简单作品时忠实做简洁图形、配色和版面，不强行补写故事或象征意义",
        ]

    def _abstract_exclusions(self) -> list[str]:
        return [
            "避免居中徽章、孤立贴纸、模板化大圆环、满版壁纸和与摄像头岛毫无关系的矩形画面",
            "避免把用户兴趣直接变成画笔、调色盘、音符、爱心或其他素材库图标，除非用户明确要求",
            "避免用随机噪点、无意义渐变或过多装饰填满留白来伪装设计感",
        ]

    def _risks(self) -> list[str]:
        return [
            "拒绝把背壳图案复制到手机正面屏幕、正面玻璃或相机镜片；正面视图只能显示真实屏幕与壳体包边",
            "拒绝同一设计板出现不同手机型号、不同摄像头数量或布局、不同按键与接口，以及正背面互相矛盾",
            "拒绝摄像头、闪光灯、传感器、按键、扬声器、麦克风或充电接口被遮挡，拒绝错误机型孔位",
            "拒绝手机悬浮、壳体穿插机身、边框断裂、无法装拆、镜头或屏幕无抬高保护",
            "拒绝凭空增加磁吸环、支架、挂绳孔、卡槽或其他用户未要求且供应商模板未提供的组件",
            "拒绝主图像普通海报缩小后贴在壳背：必须在镜头岛、边缘、留白与握持尺度上体现手机壳专属构图",
            "标准模式拒绝把常规全包覆手机壳改成镂空背板、保险杠壳、骨架壳、笼式壳、四角独立框或大面积装饰开孔；即使创意机制明确授权外层造型变化，也必须保留完整背板、连续侧墙、装拆路径与全部功能安全区",
        ]

    def _presentation(self) -> list[str]:
        return [
            "installed_phone_back",
            "installed_phone_three_quarter",
            "installed_phone_front_screen_clear",
            "camera_button_port_macro",
            "hand_scale",
        ]


class EarbudCaseSkill(_DeviceCaseSkill):
    subcategory = "earbud_case"
    match_terms = (
        "耳机保护壳",
        "耳机盒保护套",
        "耳机壳",
        "airpods保护壳",
        "airpods case",
        "earbud case",
        "earphone case",
    )
    product_form = "耳机保护壳"

    def _functional(self) -> list[str]:
        return [
            "锁定同一目标充电盒型号；所有视图的盒体比例、上盖、下壳、分件线和铰链方向必须一致",
            "保护壳是包覆在原充电盒外部的独立上下盖组件；开盖时应看见原充电盒内腔与耳机，定制图案不得复制到耳机或内腔",
            "保持铰链净空、开盖角度、充电口、指示灯、配对键、扬声器孔和无线充电真实可用",
            "未提供具体型号时只做供应商模板候选，不宣称精确适配；生产前必须绑定具体充电盒模板",
        ]

    def _manufacturing(self) -> list[str]:
        return [
            "先锁定品牌型号、代际和供应商壳体SKU，再展开上盖、下壳、分件线、铰链、指示灯与充电口安全区",
            "核对上下盖卡扣、材料厚度、开合净空、视觉跨分件线对位、可选挂环受力和装拆公差",
            "把最终视觉稿交给供应链系统做材料、颜色、表面效果与可制造路线匹配；创作Agent不输出自动选工艺结论",
        ]

    def _composition(self) -> list[str]:
        return [
            "把上盖和下壳设计成同一视觉句子的两个片段：跨分件线保持方向连续，但保留真实缝隙和独立分件关系",
            "利用小体量圆角盒的尺度，只设置一个主运动方向、一个次级触感层和一处安静焦点，避免缩小版手机壳构图",
            "以指示灯和开盖前缘周围的负空间组织正面层级，背面围绕铰链净空收束，不用图案掩盖结构",
            "闭合状态先形成完整身份，打开状态仍能读出同一设计；细节在手持距离可见但不过密",
        ]

    def _abstract_guidance(self) -> list[str]:
        return [
            "把声音、秩序、陪伴或情绪转译为线距、疏密、节奏断点、柔和层次和负空间，不默认使用音符或声波图标",
            "标准模式用上下盖之间的节奏接续表达变化关系；只有创意机制明确授权时，才允许在独立保护壳外层增加受控拟物轮廓或圆润触感，并始终禁止悬浮装饰件、第二层盖板和功能区侵占",
            "用户只要简单作品时优先给出清楚配色、一个耐看的主图形和克制细节，不强行增加隐喻",
        ]

    def _abstract_exclusions(self) -> list[str]:
        return [
            "避免把手机壳版式等比例缩小、把一个大图标居中、把上下盖当成无关的两张贴纸",
            "避免用音符、耳朵、声波、爱心或卡通耳机直接替代设计，除非用户明确要求",
            "避免正弦波、水纹、浪头、随机山脊、尖锐高起伏、满版颗粒或密线穿过指示灯、铰链和开盖边缘",
        ]

    def _risks(self) -> list[str]:
        return [
            "拒绝把保护壳画成原充电盒本体，拒绝开盖后缺少原充电盒内腔、耳机或上下盖包覆关系",
            "拒绝同一设计板出现不同充电盒代际、不同盒体比例、不同铰链方向或上下盖分件线漂移",
            "拒绝上下盖粘连、铰链被挡、无法开盖、无法取出耳机、充电口、指示灯、配对键或扬声器被覆盖",
            "拒绝图案在上下盖之间无故错位、壳体互穿、挂环悬浮、耳机数量错误或产品尺度失真",
            "拒绝凭空增加挂环、锁扣、屏幕、支架或用户未要求且供应商模板未提供的组件；已批准的创意外层不等于新增设备功能组件",
            "拒绝把设计画成普通图标贴纸或缩小版手机壳；必须利用上下盖分件、圆角小体量和指示灯负空间形成品类专属构图",
            "拒绝改色或装饰原充电盒内腔、充电槽和耳机；AirPods请求中这些部件保持原厂白色，设计仅位于独立外保护壳",
        ]

    def _presentation(self) -> list[str]:
        return [
            "closed_installed_charging_case",
            "open_installed_case_with_earbuds",
            "split_line_hinge_port_indicator_macro",
            "hand_scale",
        ]
