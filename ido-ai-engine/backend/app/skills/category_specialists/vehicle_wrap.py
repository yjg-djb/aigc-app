from app.skills.category_specialists.base import (
    CategorySpecialistInput,
    CategorySpecialistSkill,
)


class VehicleBodyWrapSkill(CategorySpecialistSkill):
    """Professional paint-wrap, livery and paint-protection-film capability."""

    family = "vehicle_wrap"
    subcategory = "body_wrap"
    priority = 200
    match_terms = (
        "汽车贴膜",
        "车身贴膜",
        "车身改色膜",
        "改色膜",
        "汽车拉花",
        "车身拉花",
        "全车贴膜",
        "隐形车衣",
        "vehicle wrap",
        "car wrap",
        "automotive wrap",
        "vehicle livery",
        "car livery",
        "paint protection film",
        "ppf",
    )

    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        del skill_input
        return {"product_form": "汽车车身贴膜"}


class VehicleWindowFilmSkill(CategorySpecialistSkill):
    """Professional automotive glazing, tint and thermal-film capability."""

    family = "vehicle_wrap"
    subcategory = "window_film"
    priority = 300
    match_terms = (
        "车窗膜",
        "汽车窗膜",
        "前挡膜",
        "隔热膜",
        "太阳膜",
        "window tint",
        "window film",
    )

    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        del skill_input
        return {
            "product_form": "汽车车窗膜",
            "functional_defaults": [
                "保持驾驶员前向、侧向和后视镜视野清晰，不以概念效果牺牲可见度",
                "车窗升降、除雾线、天线、ETC、摄像头、雨量和光线传感器必须正常工作",
                "可见光透过、眩光、隔热、隐私与夜间识别需按目标销售地区法规验证",
            ],
            "manufacturability_checks": [
                "核对每块玻璃版型、黑色陶瓷点阵、边缘留量、热收缩方向与升降摩擦区",
                "核对膜层光学均匀性、排气排水、除雾线兼容与无气泡无折痕施工",
            ],
            "composition_guidance": [
                "用透过率和反射率的克制层级建立整体感，不在驾驶视区制造图案焦点",
                "前挡、前侧、后侧和后挡应按使用与法规差异形成有依据的透明度系统",
            ],
            "material_guidance": [
                "多层PET、陶瓷隔热或安全膜应呈现真实透明度、低雾度、反射与综合色偏"
            ],
            "abstract_form_guidance": [
                "只通过透明度、反射率和综合色温的细微层级表达概念，不形成具象图案"
            ],
            "abstract_form_exclusions": [
                "禁止在前挡驾驶视区、前侧观察区、摄像头和传感器窗口放置图案或高反射膜",
                "禁止用不透明、镜面炫光或明显色偏制造概念效果",
            ],
            "visual_risk_checks": [
                "拒绝前挡不透明、夜间视野不可判断、后视镜观察区受阻或传感器窗口被覆盖",
                "拒绝玻璃边缘大面积翘边、气泡、折痕、明显综合色偏或各窗透明度无逻辑冲突",
                "概念图不得宣称法规合格；必须保留目标地区透过率实测和认证验证项",
            ],
            "presentation_preferences": [
                "daylight_exterior",
                "night_visibility",
                "cabin_view",
            ],
        }
