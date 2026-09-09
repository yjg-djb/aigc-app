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
    priority: int = 240,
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


def build_market_priority_p0b_catalog() -> tuple[DeclarativeCategorySpecialistSkill, ...]:
    """Low-MOQ, template-based products suited to visual personalization."""

    return (
        _skill(
            "device_accessory",
            "laptop_sleeve",
            ("电脑保护套", "笔记本电脑包", "内胆包", "laptop sleeve"),
            "电脑保护套",
            functional=[
                "匹配目标电脑尺寸、开口、缓冲、边角保护、装取净空和随身携带",
                "拉链、磁吸或翻盖不得刮伤设备并应在装入后可靠闭合",
            ],
            manufacturing=[
                "核对设备长宽厚、内衬、缓冲层、拉链防刮条、接缝和包边公差",
                "核对印花或刺绣区域、材料伸缩、装入余量和不同设备模板",
            ],
            risks=[
                "拒绝设备无法装入、开口过小、拉链直接摩擦设备、缓冲层中断和边角裸露",
                "拒绝图案因接缝或折边严重错位、套体悬浮和展示设备尺寸不匹配",
            ],
            presentation=["front_back_side", "device_inserted", "open_state", "padding_detail"],
        ),
        _skill(
            "device_accessory",
            "tablet_case",
            ("平板保护壳", "平板电脑壳", "tablet case", "tablet cover"),
            "平板保护壳",
            functional=[
                "匹配目标平板型号、摄像头、按键、接口、扬声器、笔槽和屏幕开合",
                "支架角度、磁吸唤醒、握持和保护边框必须真实可用",
            ],
            manufacturing=[
                "核对设备模板、开孔、转轴、磁铁、笔槽、边框卡扣和支架受力",
                "核对表面印刷、包覆、折线寿命和不同角度的稳定性",
            ],
            risks=[
                "拒绝错误孔位、屏幕或镜头遮挡、转轴悬浮、支架无法站立和磁吸位置错误",
                "拒绝设备比例失真、壳体穿插、笔槽不可用和开合后图案方向错误",
            ],
            presentation=["front_back_side", "installed_device", "stand_state", "cutout_detail"],
        ),
        _skill(
            "drinkware",
            "mug",
            ("马克杯", "陶瓷杯", "咖啡杯", "mug", "ceramic mug"),
            "马克杯",
            functional=[
                "保持真实饮用容量、稳定杯底、舒适杯口、可握持杯把和清洁路径",
                "图案和釉色不得侵入口沿饮用区、杯底接触区或破坏食物接触安全",
            ],
            manufacturing=[
                "核对杯体容量、壁厚、杯把连接、釉面、热转印或贴花展开和烧成色差",
                "核对环绕图案接缝、杯把避让、口沿留白和洗碗机耐久打样",
            ],
            risks=[
                "拒绝杯把悬浮或无法握持、杯底不稳、杯口变形、壁厚失真和液体穿模",
                "拒绝图案跨杯把错误连接、文字镜像、环绕接缝错位和装饰覆盖饮用口沿",
            ],
            presentation=["front_back_wrap", "hand_scale", "filled_scene", "glaze_print_macro"],
            priority=280,
        ),
        _skill(
            "drinkware",
            "tumbler",
            ("随行杯", "保温杯", "吸管杯", "tumbler", "travel mug"),
            "随行杯",
            functional=[
                "保持容量、杯盖密封、饮口或吸管、握持、车载杯架和清洁拆装真实可用",
                "图案不得覆盖螺纹、密封、饮口、握持防滑或产品安全标识区域",
            ],
            manufacturing=[
                "核对杯体锥度、杯盖和密封圈、螺纹、吸管、喷涂或环绕印刷展开",
                "核对真空层或内胆边界、图案接缝、耐磨和不同批次色差",
            ],
            risks=[
                "拒绝杯盖无法闭合、吸管或饮口悬浮、密封结构缺失、杯底倾覆和手握比例错误",
                "拒绝图案在锥形曲面严重变形、接缝错位或覆盖螺纹和饮用部件",
            ],
            presentation=[
                "front_back_wrap",
                "lid_exploded",
                "hand_cupholder_scale",
                "lifestyle_scene",
            ],
            priority=275,
        ),
        _skill(
            "drinkware",
            "water_bottle",
            ("水瓶", "运动水壶", "随身水壶", "water bottle", "sports bottle"),
            "水瓶",
            functional=[
                "保持真实容量、密封、饮水方式、携带、握持、防滑和清洁路径",
                "图案不得覆盖瓶口、螺纹、密封、刻度、握持区和必要安全标识",
            ],
            manufacturing=[
                "核对瓶体材料、壁厚、瓶盖、密封圈、提环和环绕印刷或喷涂展开",
                "核对锥度变形、图案接缝、耐磨、耐温和食物接触材料验证项",
            ],
            risks=[
                "拒绝瓶盖无法闭合、密封缺失、提环悬浮、瓶底不稳和瓶口尺度错误",
                "拒绝图案覆盖螺纹或刻度、环绕接缝错位和材料表现不符合真实瓶体",
            ],
            presentation=["front_back_wrap", "lid_detail", "hand_scale", "activity_scene"],
            priority=270,
        ),
        _skill(
            "packaging",
            "jewelry_box",
            ("珠宝盒", "首饰盒", "戒指盒", "jewelry box", "ring box"),
            "珠宝礼盒",
            functional=[
                "匹配目标首饰的尺寸、数量、固定、取放、闭合、保护和仪式化展示",
                "内托不得挤压、刮伤或让首饰在运输中翻转和碰撞",
            ],
            manufacturing=[
                "核对盒体、铰链或抽拉、磁吸、内托开槽、面料包覆和首饰公差",
                "核对批量装配、首饰放取角度、运输闭合和材料耐磨",
            ],
            risks=[
                "拒绝首饰无法放入、内托悬浮、盒盖无法关闭、铰链中断和首饰数量错误",
                "拒绝只展示空盒外观、内外尺寸矛盾和开盒后首饰被遮挡",
            ],
            presentation=["closed_open_sequence", "jewelry_insert", "hand_scale", "material_macro"],
            priority=285,
        ),
        _skill(
            "packaging",
            "wedding_favor_box",
            ("伴手礼盒", "婚礼礼盒", "婚礼伴手礼", "wedding favor box"),
            "婚礼伴手礼盒",
            functional=[
                "匹配多件内容物的尺寸、重量、开盒顺序、固定、取出、复位和运输保护",
                "礼盒视觉关系应承载婚礼主题，但不牺牲闭合、提拿和批量组装效率",
            ],
            manufacturing=[
                "核对盒型、提手、磁吸或插舌、内托分区、折线、粘口和装配公差",
                "核对内容物重量、堆叠运输、批量装盒顺序、印刷与表面工艺",
            ],
            risks=[
                "拒绝内容物无空间、内托悬浮、盒体无法关闭、提手无受力和折线互穿",
                "拒绝装饰遮挡开口、内容物数量错误和只像场景摆件而无法批量生产",
            ],
            presentation=[
                "closed_open_sequence",
                "contents_layout",
                "carrying_scale",
                "wedding_scene",
            ],
            priority=290,
        ),
    )
