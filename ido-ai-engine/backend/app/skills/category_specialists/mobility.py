from app.skills.category_specialists.base import (
    CategorySpecialistInput,
    CategorySpecialistSkill,
)


class BicycleSkill(CategorySpecialistSkill):
    family = "mobility"
    subcategory = "bicycle"
    priority = 200
    match_terms = ("自行车", "单车", "bicycle", "bike", "e-bike")

    def capability_updates(self, skill_input: CategorySpecialistInput) -> dict[str, object]:
        del skill_input
        return {
            "product_form": "自行车",
            "functional_defaults": [
                "保持转向、制动、车架承重、传动与骑行姿态安全可用",
                "轮组、曲柄、链路、车把和座管关系应匹配真实人体与机械尺度",
            ],
            "manufacturability_checks": [
                "核对车架接头、前叉、轮组、刹车、传动和轴承连接",
                "核对骑行间隙、转向范围、重心、载荷与维护路径",
            ],
            "composition_guidance": [
                "用车架比例、轮组、传动和受力路径建立识别，不以装饰遮挡安全部件"
            ],
            "material_guidance": [
                "车架金属或复合材料、轮胎和传动部件需呈现真实厚度、连接与受力状态"
            ],
            "abstract_form_guidance": ["把主题节奏嵌入车架分段、管径变化、轮组间距和传动路径"],
            "abstract_form_exclusions": [
                "禁止牺牲转向、制动、传动、骑行间隙或车架强度形成主题轮廓"
            ],
            "visual_risk_checks": [
                "拒绝断裂或悬空车架、错误前叉转向、缺失制动和不可运行的传动关系",
                "拒绝轮组错位、曲柄链条冲突、骑行间隙不足或明显不可信的连接",
            ],
        }
