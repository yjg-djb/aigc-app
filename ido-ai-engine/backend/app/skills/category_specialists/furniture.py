from app.skills.category_specialists.base import (
    CategorySpecialistInput,
    CategorySpecialistSkill,
)


class DiningChairSkill(CategorySpecialistSkill):
    family = "furniture"
    subcategory = "dining_chair"
    priority = 220
    match_terms = ("餐椅", "dining chair")

    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        del skill_input
        return {
            "product_form": "餐椅",
            "functional_defaults": [
                "座高、座深、座面倾角、靠背角度和腰背支撑需匹配真实就餐姿态",
                "四点落地、侧向稳定、后倾稳定与重复挪动必须安全可靠",
            ],
            "manufacturability_checks": [
                "核对前后腿、座框、靠背与横撑的榫接或五金连接和受力方向",
                "核对木纹方向、弯曲半径、最小截面、堆叠或收纳需求与批量加工公差",
            ],
            "composition_guidance": [
                "让靠背节奏、座框和腿部支撑形成同一结构语言，不以装饰遮盖连接",
                "识别点应在正侧四分之三视角下成立，并保留坐靠净空",
            ],
            "visual_risk_checks": [
                "拒绝椅腿不接地、座框悬浮、靠背无连接、后倾明显不稳或构件穿插",
                "拒绝座面过窄过深、靠背尖锐、腿部净空不足或无法真实坐入的比例",
            ],
            "presentation_preferences": [
                "dining_room_scene",
                "human_scale",
                "joinery_detail",
            ],
        }
