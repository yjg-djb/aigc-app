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
    priority: int = 220,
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


def build_market_priority_catalog() -> tuple[DeclarativeCategorySpecialistSkill, ...]:
    """First market-led expansion: high-demand forms with realistic custom supply chains."""

    return (
        _skill(
            "jewelry",
            "wedding_ring",
            ("婚戒", "对戒", "结婚戒指", "wedding ring", "couple ring"),
            "定制婚戒",
            functional=[
                "两枚婚戒必须各自完整可佩戴，同时通过比例、结构或细节形成明确关系",
                "圈口、内壁、日常握持净空与长期佩戴舒适度必须真实可靠",
            ],
            manufacturing=[
                "分别核对两枚戒指的圈号、最小壁厚、圈臂连续性、焊点与表面工艺",
                "姓名、日期或关系语义应转译为可铸造、可雕刻、可抛光的结构或纹理",
            ],
            risks=[
                "拒绝把两枚戒指复制成同一件、数量错误、关系不清或必须拼合才可佩戴",
                "拒绝不可佩戴圈口、过高易勾挂结构、悬浮镶嵌、锐边和无法清洁死角",
            ],
            presentation=["paired_board", "two_hand_scale", "macro_detail", "ring_box_scene"],
            priority=280,
        ),
        _skill(
            "apparel",
            "chinese_wedding",
            ("中式婚服", "秀禾服", "龙凤褂", "中式嫁衣", "chinese wedding dress"),
            "中式婚服",
            functional=[
                "明确上衣、下装或袍裙的服制关系、穿着层次、开合方式和真实活动量",
                "纹样必须服从衣片、领型、袖型、门襟、腰线和摆量，不以贴图替代服装设计",
            ],
            manufacturing=[
                "核对版型、净体尺寸、放量、衬里、门襟、袖窿、下摆和刺绣定位套版",
                "核对刺绣密度、金银线重量、接缝避让、前后片对位和手工工时边界",
            ],
            risks=[
                "拒绝前后服制矛盾、左右衣襟错误、袖口无法穿戴、裙摆结构断裂或人体穿插",
                "拒绝纹样跨门襟和高活动接缝严重错位、满身贴图或无依据混用服制元素",
            ],
            presentation=[
                "front_back_board",
                "full_body_model",
                "ceremony_scene",
                "embroidery_macro",
            ],
            priority=280,
        ),
        _skill(
            "apparel",
            "formalwear",
            ("礼服", "晚礼服", "宴会礼服", "西装礼服", "formalwear", "evening gown", "tuxedo"),
            "礼服",
            functional=[
                "保持目标场合所需的站立、行走、入座、抬臂和开合活动量",
                "廓形、支撑、垂坠、领口、腰线和下摆必须适合真实人体与穿着时长",
            ],
            manufacturing=[
                "核对立体裁剪、胸腰臀放量、内衬、支撑层、拉链或扣合与下摆处理",
                "核对亮片、刺绣、褶裥和装饰重量对面料垂坠、接缝和重心的影响",
            ],
            risks=[
                "拒绝人体无法穿入、领口或开衩走光、支撑悬浮、下摆断裂和前后版型矛盾",
                "拒绝装饰锁死关节、面料表现与厚度冲突或展示姿势掩盖结构错误",
            ],
            presentation=[
                "front_back_board",
                "full_body_model",
                "event_scene",
                "construction_macro",
            ],
            priority=240,
        ),
        _skill(
            "apparel",
            "daily_apparel",
            ("日常服装", "日常穿搭", "休闲服", "衬衫", "连衣裙", "casual wear", "daily apparel"),
            "日常服装",
            functional=[
                "保持通勤与日常活动所需的舒适放量、穿脱、口袋、开合和可清洁性",
                "设计识别应来自廓形、分割、材料和细节，而不是牺牲耐穿性的大面积装饰",
            ],
            manufacturing=[
                "核对基础尺码、衣长、袖长、领围、肩宽、接缝、门襟和批量车缝路径",
                "核对印花或刺绣的色牢度、洗涤、接缝避让和不同尺码套版",
            ],
            risks=[
                "拒绝袖窿、领口或门襟不可用，口袋悬浮，人体穿插和不同视图版型冲突",
                "拒绝图案因尺码变化被关键接缝切断，或装饰覆盖开合与高摩擦区域",
            ],
            presentation=["front_back_board", "daily_model", "lifestyle_scene", "fabric_detail"],
        ),
        _skill(
            "apparel",
            "fashion_outerwear",
            ("潮流外套", "时装外套", "夹克", "大衣", "bomber jacket", "fashion outerwear", "coat"),
            "潮流外套",
            functional=[
                "保持叠穿空间、肩袖活动量、前中开合、口袋与保暖或防护需求",
                "潮流表达应落在廓形、结构分割、材料对比和可生产细节中",
            ],
            manufacturing=[
                "核对肩袖结构、里布、领口、门襟、拉链、口袋、下摆与厚料转角处理",
                "核对拼接材料厚度、缩率、色牢度、接缝强度和批量裁片利用率",
            ],
            risks=[
                "拒绝袖子或衣身无法穿入、拉链错位、口袋不可用、领口悬浮和前后结构矛盾",
                "拒绝硬装饰锁死肩肘活动、材料厚度冲突和图案跨接缝严重断裂",
            ],
            presentation=["front_back_board", "layered_model", "street_scene", "material_macro"],
            priority=250,
        ),
        _skill(
            "apparel",
            "personalized_top",
            ("定制T恤", "定制卫衣", "T恤", "卫衣", "连帽衫", "t-shirt", "hoodie", "sweatshirt"),
            "个性化上装",
            functional=[
                "保持领口、袖窿、下摆、口袋与穿着活动量，不让图案破坏基础版型",
                "图案、文字或刺绣必须适配不同尺码和正背面实际可印制区域",
            ],
            manufacturing=[
                "核对DTF、丝印、数码直喷或刺绣的最大区域、色数、底色和接缝避让",
                "核对不同尺码套版、洗涤色牢度、刺绣背衬和批量打样色差",
            ],
            risks=[
                "拒绝图案覆盖领口、腋下、拉链或口袋，正背位置冲突和人体穿插",
                "拒绝印花像悬浮贴纸、刺绣缺少真实针迹厚度或图案在接缝处无逻辑中断",
            ],
            presentation=["front_back_board", "model_display", "print_macro", "lifestyle_scene"],
            priority=260,
        ),
        _skill(
            "bag",
            "crossbody_bag",
            ("斜挎包", "肩背包", "crossbody bag", "shoulder bag"),
            "斜挎包",
            functional=[
                "保持肩带调节、斜挎净空、开合取物、身体贴合和装载后重心合理",
                "主仓、内袋、外袋和肩带锚点必须匹配目标日常容量",
            ],
            manufacturing=[
                "核对肩带长度范围、锚点加固、拉链或翻盖、侧围、包底和内衬连接",
                "核对贴身摩擦、五金重量、包边厚度与装载变形",
            ],
            risks=[
                "拒绝肩带悬浮或无法调节、开口不可用、包体翻转和肩带锚点无受力路径",
                "拒绝真人展示时肩带穿插身体、尺度失真或包体因装饰失去容量",
            ],
            presentation=["front_back_side", "crossbody_scale", "open_capacity", "hardware_detail"],
            priority=250,
        ),
        _skill(
            "bag",
            "handbag",
            ("手提包", "手袋", "handbag", "top handle bag"),
            "手提包",
            functional=[
                "保持提手握持净空、主仓开合、装载容量、站立稳定和随身携带舒适",
                "提手、包口、侧围和包底形成连续承重关系",
            ],
            manufacturing=[
                "核对提手芯材和根部加固、包口五金、侧围转角、包底脚钉与内衬",
                "核对皮革或织物厚度、包边、油边、车缝和装载后变形",
            ],
            risks=[
                "拒绝提手不对称或无握持空间、主仓不可开启、包底悬浮和结构重心倾覆",
                "拒绝五金悬浮、皮片互穿、正背结构冲突和展示比例失真",
            ],
            presentation=["front_back_side", "hand_carry_scale", "open_capacity", "craft_macro"],
            priority=245,
        ),
        _skill(
            "bag",
            "travel_bag",
            ("旅行包", "行李袋", "周末包", "travel bag", "duffel bag", "weekender"),
            "旅行包",
            functional=[
                "保持旅行容量、宽口装卸、提手与肩带双携带、底部承重和行李通行尺度",
                "主仓、鞋仓或湿物分区不得互相侵占并应方便清洁",
            ],
            manufacturing=[
                "核对大开口拉链、提手环抱受力、肩带锚点、包底加固和耐磨脚位",
                "核对满载重心、缝线强度、防泼水路径、折叠收纳与运输体积",
            ],
            risks=[
                "拒绝满载后提手断裂逻辑、开口过小、包底无承重和肩带连接冲突",
                "拒绝容量尺度失真、分仓悬浮、拉链无终点和真人携带姿势不可能",
            ],
            presentation=["front_back_side", "loaded_capacity", "human_scale", "travel_scene"],
            priority=240,
        ),
        _skill(
            "bag",
            "small_leather_goods",
            ("钱包", "卡包", "证件套", "钥匙包", "wallet", "card holder", "small leather goods"),
            "小皮具",
            functional=[
                "保持卡片、现金或证件的真实容量、取放净空、闭合和口袋携带厚度",
                "折叠、按扣、拉链和内层结构必须在装载后仍可正常使用",
            ],
            manufacturing=[
                "核对卡槽宽度、皮料厚度叠加、折边、削薄、车缝、油边和五金公差",
                "核对装载后的闭合余量、弯折寿命与频繁摩擦区域",
            ],
            risks=[
                "拒绝卡片无法插入、卡槽悬浮、折叠后无法闭合、边缘过厚或拉链路径中断",
                "拒绝只展示外观而掩盖内部容量错误、皮片互穿和不可能的缝制顺序",
            ],
            presentation=["closed_open_board", "hand_scale", "loaded_state", "edge_detail"],
            priority=250,
        ),
    )
