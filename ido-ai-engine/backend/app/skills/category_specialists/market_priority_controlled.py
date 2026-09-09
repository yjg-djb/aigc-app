from app.skills.category_specialists.base import DeclarativeCategorySpecialistSkill


def _skill(
    family: str,
    subcategory: str,
    terms: tuple[str, ...],
    product_form: str,
    *,
    functional: list[str],
    manufacturing: list[str],
    risks: list[str],
    presentation: list[str],
    priority: int = 250,
) -> DeclarativeCategorySpecialistSkill:
    return DeclarativeCategorySpecialistSkill(
        family=family,
        subcategory=subcategory,
        match_terms=terms,
        product_form=product_form,
        updates={
            "functional_defaults": functional,
            "manufacturability_checks": manufacturing,
            "visual_risk_checks": risks,
            "presentation_preferences": presentation,
        },
        priority=priority,
    )


def build_market_priority_controlled_catalog() -> tuple[DeclarativeCategorySpecialistSkill, ...]:
    """Controlled products that require exact fit, structure or safety validation."""

    return (
        _skill(
            "wearable_accessory",
            "watch",
            ("手表", "腕表", "watch", "wristwatch"),
            "手表",
            functional=[
                "保持表壳、表盘、指针、表冠、镜面、表耳、表带和扣具组成完整且可佩戴",
                "时间可读性、腕部尺度、操作净空和长期皮肤接触需真实合理",
            ],
            manufacturing=[
                "核对供应商机芯、表壳、表盘、指针、表冠、镜面、表耳和防水密封接口",
                "核对表面工艺、装配公差、表带兼容、耐磨和样表验证",
            ],
            risks=[
                "拒绝指针或刻度缺失、表冠悬浮、镜面穿插、表耳断裂、表带无连接和腕部尺度错误",
                "拒绝从概念图声称走时、防水、耐压、认证或机芯性能",
            ],
            presentation=["front_side_back_board", "on_wrist_scale", "crown_lug_clasp_macro"],
            priority=290,
        ),
        _skill(
            "wearable_accessory",
            "watch_strap",
            ("表带", "手表带", "watch strap", "watch band"),
            "表带",
            functional=[
                "匹配目标手表表耳宽度、连接方式、腕围、调节范围、扣具和皮肤接触舒适",
                "表带两段方向、孔位、快拆杆和尾端收纳需真实可用",
            ],
            manufacturing=[
                "核对表耳宽度、弹簧杆或专用接口、长短带尺寸、孔距、扣具和最小弯曲半径",
                "核对皮革、织物、硅胶或金属链节的厚度、连接、耐汗和边缘处理",
            ],
            risks=[
                "拒绝表带与表耳不匹配、连接杆悬浮、长短带装反、扣具不可闭合或孔位不可调节",
                "拒绝锐边贴肤、材料厚度失真和仅展示平铺却无法证明佩戴连接",
            ],
            presentation=["laid_flat_both_halves", "installed_watch", "on_wrist_clasp_detail"],
        ),
        _skill(
            "wearable_accessory",
            "eyeglass_frame",
            ("眼镜", "眼镜框", "光学镜架", "eyeglass frame", "optical frame", "glasses"),
            "眼镜框",
            functional=[
                "匹配目标脸宽、瞳距、鼻梁、镜腿长度、耳位、视野和镜片装配边界",
                "镜框、鼻托、铰链和镜腿需对称、可折叠并适合长期佩戴",
            ],
            manufacturing=[
                "核对镜圈、梁宽、镜腿、铰链、鼻托、镜片槽、材料截面和装配公差",
                "核对板材切削、金属焊接、抛光、镜片加工模板和样架校准",
            ],
            risks=[
                "拒绝镜片悬浮、左右镜圈不对称、鼻梁错位、镜腿无铰链、无法折叠或压迫眼鼻耳",
                "拒绝用概念图声称光学矫正、镜片处方、耐冲击或医疗效果",
            ],
            presentation=["front_side_folded_board", "correct_face_fit", "hinge_nose_macro"],
        ),
        _skill(
            "wearable_accessory",
            "sunglasses",
            ("太阳镜", "墨镜", "sunglasses", "sun glasses"),
            "太阳镜",
            functional=[
                "保持镜框适配、视野、鼻梁和耳部支撑，同时匹配目标镜片颜色与透光视觉",
                "镜片、镜圈、铰链和镜腿必须完整对称并可折叠佩戴",
            ],
            manufacturing=[
                "核对镜片曲率、镜框槽、梁宽、镜腿、铰链、鼻托和镜片加工模板",
                "核对染色、镀膜、偏光或反射外观，并以供应商检测验证真实性能",
            ],
            risks=[
                "拒绝镜片不透明到无法视物、左右透光差异、镜片悬浮、镜腿无连接和脸部尺度错误",
                "拒绝从渲染图声称UV防护、偏光、驾驶安全、耐冲击或合规认证",
            ],
            presentation=["front_side_folded_board", "correct_face_fit", "lens_hinge_macro"],
            priority=285,
        ),
        _skill(
            "wearable_accessory",
            "baseball_cap",
            ("棒球帽", "鸭舌帽", "baseball cap", "cap"),
            "棒球帽",
            functional=[
                "匹配真实头围、帽深、帽檐视野、透气、调节和长期佩戴舒适",
                "图案需服从前片弧度、六片接缝、帽檐、气眼和后部调节结构",
            ],
            manufacturing=[
                "核对帽片、帽檐芯、汗带、气眼、调节扣、刺绣框和接缝避让",
                "核对刺绣密度、印花变形、面料缩水和弧面样帽",
            ],
            risks=[
                "拒绝帽檐悬浮、帽体无法套头、后扣缺失、接缝错乱和刺绣跨帽檐或调节结构",
                "拒绝帽体比例失真、耳部穿插和仅靠正面贴图形成设计",
            ],
            presentation=["front_back_side_board", "on_head_scale", "embroidery_closure_macro"],
        ),
        _skill(
            "wearable_accessory",
            "beanie",
            ("针织帽", "毛线帽", "冷帽", "beanie", "knit cap"),
            "针织帽",
            functional=[
                "匹配头围、帽深、弹性、翻边、耳部覆盖和保暖使用需求",
                "图案和织纹需在拉伸、翻边和头顶收针后保持可识别与舒适",
            ],
            manufacturing=[
                "核对针数、纱支、罗纹、提花循环、翻边、收针、标签和拉伸回复",
                "核对颜色数量、织造分辨率、洗后尺寸和样帽头围",
            ],
            risks=[
                "拒绝帽体无开口、头顶收针悬浮、翻边断裂、织纹方向错误和头围比例失真",
                "拒绝细节超过针织分辨率或硬装饰形成头部压点和勾挂风险",
            ],
            presentation=["front_back_flat", "on_head_scale", "knit_fold_macro"],
        ),
        _skill(
            "furniture",
            "coffee_table",
            ("茶几", "咖啡桌", "coffee table"),
            "茶几",
            functional=[
                "保持真实低桌高度、沙发关系、腿部与行走净空、稳定和日常取放",
                "桌面、桌腿、横撑、抽屉或层板形成连续承重与使用路径",
            ],
            manufacturing=[
                "核对桌面厚度、跨距、腿桌连接、五金、边角、地面调平和搬运装配",
                "核对木纹、石材、玻璃或金属的真实厚度与支撑方式",
            ],
            risks=[
                "拒绝桌腿悬浮、桌面过薄无支撑、玻璃无连接、抽屉碰撞或重心明显倾覆",
                "拒绝沙发和人体尺度错误、尖锐行走边角和承重构件中断",
            ],
            presentation=["front_side_three_quarter", "sofa_human_scale", "joint_material_macro"],
        ),
        _skill(
            "furniture",
            "bookshelf",
            ("书架", "书柜", "bookshelf", "bookcase"),
            "书架",
            functional=[
                "保持书籍尺寸、层板跨距、载荷、取放、地面稳定和高柜防倾固定",
                "立板、层板、背板、底座和连接需形成连续抗侧向与承重结构",
            ],
            manufacturing=[
                "核对板厚、层板跨距、五金、背板、底座、墙体防倾件和装配顺序",
                "核对模块运输、门或抽屉净空、封边和层板载荷",
            ],
            risks=[
                "拒绝层板悬浮、跨距过大无支撑、背板或防倾缺失、书籍无净空和柜体倾覆",
                "拒绝板件互穿、无法装配、层板数量或落地点错误",
            ],
            presentation=["front_side_three_quarter", "loaded_room_scale", "joint_antitip_macro"],
        ),
        _skill(
            "furniture",
            "bedside_table",
            ("床头柜", "床边柜", "bedside table", "nightstand"),
            "床头柜",
            functional=[
                "保持床边真实高度、取物触达、抽屉或柜门净空、稳定和线缆管理",
                "桌面、柜体、底座、背板与五金构成完整可使用结构",
            ],
            manufacturing=[
                "核对柜体板厚、抽屉滑轨、铰链、背板、底座、把手和线孔",
                "核对床边开合净空、地面调平、装配维护和批量门缝",
            ],
            risks=[
                "拒绝抽屉或柜门互撞、柜体悬浮、底座不稳、五金缺失和床边尺度错误",
                "拒绝线孔无路径、储物空间被造型侵占和板件无法装配",
            ],
            presentation=["closed_open_board", "bedside_scale", "drawer_hardware_macro"],
        ),
        _skill(
            "mobility",
            "ebike",
            ("电动自行车", "电助力自行车", "e-bike", "ebike", "electric bicycle"),
            "电动自行车",
            functional=[
                "保持车架、轮组、转向、制动、传动、电池、电机、线束和骑行人体尺度完整",
                "定制不得遮挡车灯、反光、制动、显示、充电、锁止和法定识别区域",
            ],
            manufacturing=[
                "核对认证基础车型、车架和轮径、电池安装、线束、控制器、制动和热管理",
                "核对表面定制模板、拆装维护、安全标识和整车验证边界",
            ],
            risks=[
                "拒绝制动、灯具、线束、电池锁止或充电口缺失，拒绝车架中断、轮组悬浮和骑行尺度错误",
                "拒绝从概念图声称续航、速度、电池安全、防水、法规或整车认证",
            ],
            presentation=["drive_side_profile", "rider_scale", "battery_brake_control_detail"],
            priority=300,
        ),
        _skill(
            "mobility",
            "kick_scooter",
            ("滑板车", "成人滑板车", "儿童滑板车", "kick scooter", "scooter"),
            "滑板车",
            functional=[
                "保持车把、立管、转向、踏板、轮组、制动、折叠锁止和骑行人体尺度完整",
                "装饰不得遮挡刹车、反光、锁止、脚部防滑和活动间隙",
            ],
            manufacturing=[
                "核对车架、立管、转向轴承、折叠铰链、双重锁止、踏板、轮组和制动",
                "核对表面工艺耐磨、折叠避让、载荷和整车样件验证",
            ],
            risks=[
                "拒绝车把或轮组悬浮、刹车缺失、折叠锁止不清、踏板无防滑和明显倾覆风险",
                "拒绝人体尺度错误、脚部或手部穿插和从概念图声称载荷或安全认证",
            ],
            presentation=["side_three_quarter", "rider_scale", "fold_brake_lock_detail"],
            priority=295,
        ),
    )
