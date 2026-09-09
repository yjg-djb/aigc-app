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
    priority: int = 160,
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


def build_supported_catalog() -> tuple[DeclarativeCategorySpecialistSkill, ...]:
    """Every currently advertised product form owns an auditable specialist skill."""

    return (
        _skill(
            "jewelry",
            "ring",
            ("戒指", "婚戒", "对戒", "ring"),
            "戒指",
            functional=[
                "保持真实圈口、舒适内壁、日常握持净空与安全佩戴",
                "成对设计需各自完整且关系明确",
            ],
            manufacturing=[
                "核对最小壁厚、圈臂连续性、连接受力和表面工艺",
                "镶嵌或素面结构需可抛光、清洁和维修",
            ],
            risks=[
                "拒绝不可佩戴圈口、断裂圈臂、高锐边、易勾挂开口或悬浮镶嵌",
                "拒绝用展示角度掩盖内壁、连接或成对数量错误",
            ],
            presentation=["hand_scale", "macro_scene", "paired_relationship"],
        ),
        _skill(
            "jewelry",
            "necklace",
            ("项链", "吊坠", "necklace", "pendant"),
            "项链",
            functional=[
                "保持链长、佩戴重心、颈部接触和开合路径舒适安全",
                "吊坠与链体比例需在真实佩戴尺度下可识别",
            ],
            manufacturing=[
                "核对链节、吊环、扣头、焊点、最小壁厚和坠体重心",
                "避免翻转、缠绕、尖角和不可清洁死角",
            ],
            risks=[
                "拒绝吊坠横向翻转、链路中断、扣头不可用或坠体尺寸失真",
                "拒绝悬浮连接、过薄吊环和会勾挂颈部衣物的锐边",
            ],
            presentation=["neck_scale", "macro_scene", "clasp_detail"],
        ),
        _skill(
            "jewelry",
            "earwear",
            ("耳饰", "耳环", "耳钉", "earring"),
            "耳饰",
            functional=[
                "控制单只重量、耳垂受力、佩戴方向和左右成对关系",
                "耳针、耳夹或耳钩需安全固定并避免压痛",
            ],
            manufacturing=[
                "核对耳针直径、焊点、后堵、铰链和重心",
                "核对成对镜像、表面抛光和长期接触安全",
            ],
            risks=[
                "拒绝缺失后堵、耳针悬浮、左右数量错误、重心外翻或尖角贴肤",
                "拒绝展示尺度过大或佩戴位置不符合真实耳部结构",
            ],
            presentation=["ear_scale", "paired_display", "macro_scene"],
        ),
        _skill(
            "jewelry",
            "bracelet",
            ("手链", "手镯", "bracelet", "bangle"),
            "手链",
            functional=[
                "保持腕部活动净空、真实内径、开合与防脱可靠",
                "链节或刚性圈体需避免夹肤和重心翻转",
            ],
            manufacturing=[
                "核对链节、扣头、铰链、弹性或刚性圈口的疲劳寿命",
                "核对最小壁厚、焊点和皮肤接触面圆滑度",
            ],
            risks=[
                "拒绝圈口不可穿戴、扣头缺失、链节断开、尖角贴肤或尺寸失真",
                "拒绝悬浮部件和会卡住腕部活动的高凸结构",
            ],
            presentation=["wrist_scale", "closure_detail", "macro_scene"],
        ),
        _skill(
            "lighting",
            "bedside_lamp",
            ("床头灯", "bedside lamp"),
            "床头灯",
            functional=[
                "提供低眩光、可触达开关、夜间阅读与起夜所需照度",
                "体量、底座和光照范围需适合床头桌真实尺度",
            ],
            manufacturing=[
                "核对遮光、漫射、散热、走线、开关位置和倾倒稳定",
                "核对夜间高频触摸区域的温升和材料安全",
            ],
            risks=[
                "拒绝裸露刺眼光源、不稳定底座、开关不可触达或出线危险",
                "拒绝只有氛围光却无法形成真实床头照明",
            ],
            presentation=["night_bedroom", "reading_state", "switch_detail"],
        ),
        _skill(
            "lighting",
            "desk_lamp",
            ("台灯", "desk lamp", "table lamp"),
            "台灯",
            functional=[
                "提供均匀桌面照度、低眩光和合理可调范围",
                "底座、灯臂、关节与重心需在各调节状态稳定",
            ],
            manufacturing=[
                "核对关节寿命、灯臂走线、散热、遮光与底座配重",
                "核对桌面占用、操作触达和线缆出口",
            ],
            risks=[
                "拒绝灯臂悬浮、关节不可转动、底座倾覆或裸露高亮光源",
                "拒绝灯头只发光不照亮工作面或调节后遮挡视线",
            ],
            presentation=["desk_scene", "task_lighting", "adjustment_state"],
        ),
        _skill(
            "apparel",
            "ski_apparel",
            ("滑雪服", "雪服", "ski jacket", "ski suit"),
            "滑雪服",
            functional=[
                "保持防风防水、保暖透湿、头盔兼容和四肢运动量",
                "雪裙、袖口、通风、口袋和开合需适合真实滑雪动作",
            ],
            manufacturing=[
                "核对防水接缝、压胶、拉链、护具兼容、活动分割和耐磨区",
                "图案与装饰不得占用高弯折接缝、反光安全区或装备连接点",
            ],
            risks=[
                "拒绝袖口不可穿戴、帽兜遮挡视野、雪裙缺失或关节被硬结构锁死",
                "拒绝前后版型矛盾、拉链错位和图案跨接缝严重断裂",
            ],
            presentation=["model_display", "ski_action", "front_back_board"],
        ),
        _skill(
            "bag",
            "commute_bag",
            ("通勤包", "commute bag"),
            "通勤包",
            functional=[
                "匹配电脑与日常物品容量、快速取物、通勤携带和防护",
                "提手、肩带、主仓与电脑仓受力需连续可靠",
            ],
            manufacturing=[
                "核对电脑仓尺寸、拉链开口、提手根部、肩带锚点和包底加固",
                "核对雨水路径、内衬、包边和频繁摩擦区域",
            ],
            risks=[
                "拒绝电脑无法放入、主仓被装饰侵占、开口不可用或提手无加固",
                "拒绝包体重心偏斜、肩带连接冲突和底部无法承重",
            ],
            presentation=["carrying_scale", "open_capacity", "commute_scene"],
        ),
        _skill(
            "bag",
            "tote",
            ("托特包", "tote"),
            "托特包",
            functional=[
                "保持宽口取物、肩背净空、合理容量和装载后稳定轮廓",
                "双提手长度、根部受力和包底承重需协调",
            ],
            manufacturing=[
                "核对提手加固、袋口包边、侧围、包底和内袋连接",
                "核对软硬度、装载变形和车缝转角",
            ],
            risks=[
                "拒绝提手长度不一致、袋口无法打开、包底悬浮或装载后严重塌陷",
                "拒绝正背面结构冲突和提手根部无受力路径",
            ],
            presentation=["shoulder_carry", "open_capacity", "lifestyle_scene"],
        ),
        _skill(
            "bag",
            "backpack",
            ("背包", "backpack"),
            "背包",
            functional=[
                "保持双肩负重、背部贴合、容量分区和穿脱调节合理",
                "肩带、胸带、背板和提手需匹配真实人体尺度",
            ],
            manufacturing=[
                "核对肩带锚点、背板、主仓拉链、包底和负重缝线",
                "核对透气层、调节扣和装载重心",
            ],
            risks=[
                "拒绝肩带缺失或长度冲突、背板朝向错误、主仓不可打开或包底无承重",
                "拒绝展示时背包悬浮、人体尺度错误或肩带穿插",
            ],
            presentation=["back_wear", "capacity_scene", "strap_detail"],
        ),
        _skill(
            "packaging",
            "gift_box",
            ("礼盒", "gift box"),
            "礼盒",
            functional=[
                "保持闭合、运输保护、开盒顺序、内容物取出和复位清晰",
                "内托容量与目标礼品尺寸、重量和展示顺序匹配",
            ],
            manufacturing=[
                "核对盒型展开、折线、粘口、磁吸、铰链、内托和公差",
                "核对堆叠、运输闭合与批量组装顺序",
            ],
            risks=[
                "拒绝无法闭合、无内容物容积、内托悬浮、折线互穿或开盒后无法复位",
                "拒绝只像纸艺雕塑而缺少真实盒体、盖体和保护关系",
            ],
            presentation=["closed_open_sequence", "contents_scale", "gifting_scene"],
            priority=180,
        ),
        _skill(
            "packaging",
            "package",
            ("包装", "packaging", "package"),
            "包装",
            functional=[
                "保持内容物保护、容量、开合、取出、复位、运输和货架陈列合理",
                "包装层级与目标商品尺寸、重量、保质和使用路径匹配",
            ],
            manufacturing=[
                "核对展开结构、折线、粘口、锁底、内托、封口和批量装配公差",
                "核对材料厚度、印刷覆膜、运输堆叠和回收拆分路径",
            ],
            risks=[
                "拒绝无法闭合、内容物无空间、折线互穿、内托悬浮或运输不可堆叠",
                "拒绝外观造型侵占保护和开合功能或无法形成真实展开结构",
            ],
            presentation=["closed_open_sequence", "shelf_scale", "contents_relation"],
        ),
        _skill(
            "footwear",
            "shoe",
            ("鞋履", "鞋", "靴", "shoe", "footwear", "boot", "sneaker"),
            "鞋履",
            functional=[
                "保持足部容积、穿脱、支撑、弯折、缓震和抓地合理",
                "鞋面、鞋底和后跟结构需适合目标步态与使用环境",
            ],
            manufacturing=[
                "核对楦型、帮面拼接、鞋底分区、贴合或缝制和耐磨区域",
                "核对左右脚成对关系、系带或开合和材料弯折",
            ],
            risks=[
                "拒绝左右脚错误、鞋底不接地、弯折区锁死、后跟不稳或无法穿入",
                "拒绝鞋面与鞋底脱离、系带无路径和比例不符合真实足部",
            ],
            presentation=["paired_product", "side_profile", "walking_scale"],
        ),
        _skill(
            "mobility",
            "stroller",
            ("婴儿推车", "儿童推车", "stroller", "pram"),
            "婴儿推车",
            functional=[
                "保持五点式约束、制动、转向、座舱支撑、遮阳和上下车安全",
                "折叠锁止、脚踏、扶手与照护者操控需匹配真实尺度",
            ],
            manufacturing=[
                "核对车架、轮组、刹车、折叠铰链、双重锁止和防夹手间隙",
                "核对座舱固定、软包拆洗、倾覆边界和载荷",
            ],
            risks=[
                "拒绝安全带或刹车缺失、座舱悬浮、车轮不接地、折叠夹手或车架中断",
                "拒绝婴幼儿尺度错误、座舱无头背支撑和装饰遮挡安全件",
            ],
            presentation=["caregiver_scale", "seated_state", "folding_state"],
        ),
        _skill(
            "mobility",
            "wheelchair",
            ("轮椅", "wheelchair"),
            "轮椅",
            functional=[
                "保持乘坐支撑、推行或自驱、制动、脚踏、扶手和上下车安全",
                "座宽、座深、重心与轮组位置需匹配目标用户",
            ],
            manufacturing=[
                "核对主轮、脚轮、刹车、车架交叉撑、脚踏和防倾结构",
                "核对载荷、折叠、维护和软包固定",
            ],
            risks=[
                "拒绝刹车缺失、轮组悬浮、脚踏冲突、座椅无支撑或明显倾覆风险",
                "拒绝人体尺度错误、扶手阻碍转移和车架连接中断",
            ],
            presentation=["seated_human_scale", "transfer_space", "braking_state"],
        ),
        _skill(
            "mobility",
            "trolley",
            ("手推车", "trolley", "cart"),
            "手推车",
            functional=[
                "保持载物平台、推行把手、轮组、制动和转向适合目标载荷",
                "装卸、通过性、驻车和收纳路径需清晰",
            ],
            manufacturing=[
                "核对平台承重、把手连接、脚轮安装、刹车和折叠锁止",
                "核对重心、轮径、转弯净空和防夹手间隙",
            ],
            risks=[
                "拒绝轮组不接地、把手无连接、载物面悬浮、无驻车或明显倾覆",
                "拒绝装载后遮挡操控、折叠冲突和承重构件中断",
            ],
            presentation=["loaded_state", "human_scale", "parking_state"],
        ),
        _skill(
            "furniture",
            "chair",
            ("椅子", "座椅", "chair", "seat"),
            "椅子",
            functional=[
                "保持真实座高、座深、靠背角度、人体净空和四点稳定",
                "座框、靠背、腿部与横撑形成连续承重路径",
            ],
            manufacturing=[
                "核对腿座连接、靠背连接、构件截面、木纹或金属受力方向",
                "核对装配、地面落点和批量加工公差",
            ],
            risks=[
                "拒绝椅腿悬浮、座框断裂、靠背无连接、后倾不稳或无法坐入",
                "拒绝尖锐接触面、腿部净空不足和构件互穿",
            ],
            presentation=["human_scale", "three_quarter", "joinery_detail"],
        ),
        _skill(
            "furniture",
            "sofa",
            ("沙发", "sofa"),
            "沙发",
            functional=[
                "保持座深、座高、靠背、扶手、多人尺度和起坐支撑合理",
                "框架、弹性支撑、软包与落地结构需适合长期使用",
            ],
            manufacturing=[
                "核对木或金属框架、弹簧或织带、海绵分层、包覆和可拆洗关系",
                "核对模块连接、搬运尺寸和地面支撑",
            ],
            risks=[
                "拒绝坐垫悬浮、框架无支撑、人体尺度错误、模块断裂或落地点不足",
                "拒绝软包穿插、扶手不可用和起坐净空不足",
            ],
            presentation=["living_room", "seated_scale", "module_detail"],
        ),
        _skill(
            "furniture",
            "table",
            ("桌子", "餐桌", "书桌", "table", "desk"),
            "桌",
            functional=[
                "保持桌面高度、腿部净空、使用跨距、稳定和目标人数或设备尺度",
                "桌面、桌腿、横撑与收纳需形成可靠承重关系",
            ],
            manufacturing=[
                "核对桌面厚度、跨距挠度、腿桌连接、横撑和可拆装五金",
                "核对边角安全、地面调平和搬运装配",
            ],
            risks=[
                "拒绝桌腿悬浮、桌面过薄无支撑、连接中断、重心不稳或腿部净空不足",
                "拒绝收纳与坐姿冲突、桌面穿插和尺度失真",
            ],
            presentation=["room_scale", "seated_use", "connection_detail"],
        ),
        _skill(
            "furniture",
            "cabinet",
            ("柜子", "边柜", "衣柜", "cabinet", "wardrobe"),
            "柜",
            functional=[
                "保持储物容量、开门或抽拉净空、稳定、防倾和日常取放合理",
                "门板、抽屉、层板、背板和底座需形成完整柜体",
            ],
            manufacturing=[
                "核对板厚、五金、铰链、滑轨、封边、背板和防倾固定",
                "核对门缝、抽屉间隙、载荷和安装维护",
            ],
            risks=[
                "拒绝门抽互撞、层板悬浮、柜体无背板或底座、开门即倾覆和五金缺失",
                "拒绝储物空间被造型侵占、板件穿插和无法装配",
            ],
            presentation=["room_scene", "open_storage", "hardware_detail"],
        ),
    )
