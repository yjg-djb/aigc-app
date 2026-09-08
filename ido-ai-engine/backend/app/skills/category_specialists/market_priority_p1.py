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
    priority: int = 230,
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


def build_market_priority_p1_catalog() -> tuple[DeclarativeCategorySpecialistSkill, ...]:
    """Demand-led home, pet, footwear, automotive and sports customization."""

    return (
        _skill(
            "lighting",
            "pendant_lamp",
            ("吊灯", "餐吊灯", "pendant lamp", "hanging lamp"),
            "吊灯",
            functional=[
                "保持真实悬挂、顶面固定、照明范围、净高和低眩光",
                "灯体尺度与餐桌、岛台或空间层高匹配且不妨碍通行",
            ],
            manufacturing=[
                "核对吊盘、承重线、灯体连接、电气走线、散热和安装维护",
                "核对透光材料厚度、光源遮蔽、重心和多灯体高度一致性",
            ],
            risks=[
                "拒绝吊线无顶面连接、灯体悬浮、承重点错误、裸露刺眼光源或明显头部碰撞",
                "拒绝多灯体数量错乱、线缆穿插和只发光却无法照亮目标区域",
            ],
            presentation=["light_off_product", "installed_day_night", "ceiling_mount_detail"],
        ),
        _skill(
            "lighting",
            "floor_lamp",
            ("落地灯", "floor lamp"),
            "落地灯",
            functional=[
                "保持底座稳定、人体尺度、开关触达、线缆安全和目标区域照明",
                "灯杆、灯头和重心在真实使用与轻微碰触下保持稳定",
            ],
            manufacturing=[
                "核对底座配重、灯杆连接、灯头转动、走线、散热和防倾",
                "核对包装拆装、材料截面和脚踏或手控开关位置",
            ],
            risks=[
                "拒绝底座过小、灯杆悬浮、灯头无支撑、线缆穿过通行区或裸露光源刺眼",
                "拒绝比例失真、开关不可触达和灯头方向无法覆盖真实使用区域",
            ],
            presentation=["light_off_product", "living_scene", "switch_base_detail"],
        ),
        _skill(
            "lighting",
            "wall_lamp",
            ("壁灯", "墙灯", "wall lamp", "sconce"),
            "壁灯",
            functional=[
                "保持墙面固定、遮光、散热、走线和安装高度真实安全",
                "光束方向与走廊、床头、镜前或氛围照明场景匹配",
            ],
            manufacturing=[
                "核对背板、安装孔、接线腔、灯罩、光源净空和维护拆卸",
                "核对墙面投影、材料温升和左右成套安装方向",
            ],
            risks=[
                "拒绝灯具悬浮离墙、背板缺失、走线外露、裸灯直视或灯罩无支撑",
                "拒绝左右方向错误、墙体穿插和光束完全偏离目标区域",
            ],
            presentation=["light_off_product", "installed_day_night", "mount_light_detail"],
        ),
        _skill(
            "home_textile",
            "throw_pillow",
            ("抱枕", "靠枕", "装饰枕", "throw pillow", "cushion"),
            "抱枕",
            functional=[
                "保持真实尺寸、填充饱满度、靠压舒适、开口和可拆洗关系",
                "图案需在正背面、包边、拉链和缝份之间正确衔接",
            ],
            manufacturing=[
                "核对面料门幅、裁片、出血、缝份、拉链、包边和填充规格",
                "核对印花色差、绒面方向、刺绣背衬和洗后缩率",
            ],
            risks=[
                "拒绝枕体悬浮、拉链无开口、正背图案错位、缝线穿插或填充形态不可信",
                "拒绝刺绣和硬装饰覆盖主要靠压面或形成尖锐接触点",
            ],
            presentation=["front_back_board", "sofa_scale", "seam_material_macro"],
        ),
        _skill(
            "home_textile",
            "bedding_set",
            ("床品", "床上用品", "四件套", "被套", "bedding set", "duvet cover"),
            "床品套件",
            functional=[
                "保持被套、床单和枕套的件数、尺寸、开口、固定和铺设关系一致",
                "图案在目标床型和实际折叠、覆盖状态下仍保持主次识别",
            ],
            manufacturing=[
                "核对每个组件的成品尺寸、裁片方向、缝份、拉链或绑带和缩水率",
                "核对大幅印花套版、组件配色、面料批次和洗涤耐久",
            ],
            risks=[
                "拒绝套件数量错误、被套无开口、枕套尺寸错乱、床单悬浮或铺设比例失真",
                "拒绝同一套图案在不同组件上风格、颜色或方向互相冲突",
            ],
            presentation=["complete_set_board", "made_bed_scene", "fabric_print_macro"],
        ),
        _skill(
            "home_textile",
            "rug",
            ("地毯", "地垫", "rug", "carpet"),
            "地毯",
            functional=[
                "保持真实铺地尺寸、平整、防滑、边缘处理和目标空间通行",
                "图案密度与绒高、编织或印花工艺匹配并适合观看距离",
            ],
            manufacturing=[
                "核对幅宽、裁切轮廓、包边、防滑底、绒向、针距或印花分辨率",
                "核对耐磨、清洁、卷装运输和批量色差",
            ],
            risks=[
                "拒绝地毯悬浮、边缘卷翘、厚度和房间尺度失真或家具穿插",
                "拒绝细节超过工艺分辨率、图案因绒向或裁切产生无法接受的断裂",
            ],
            presentation=["top_full_pattern", "room_scale", "edge_pile_macro"],
        ),
        _skill(
            "home_textile",
            "curtain",
            ("窗帘", "帘布", "curtain", "drape"),
            "窗帘",
            functional=[
                "保持窗高、帘宽、褶皱倍数、开合、遮光和落地净空合理",
                "成对帘片、轨道或罗马杆与图案方向必须在开启和闭合状态一致",
            ],
            manufacturing=[
                "核对面料门幅、拼幅、褶皱、帘头、挂钩、底边配重和缩水率",
                "核对大幅图案跨拼缝对花、透光色差和左右片方向",
            ],
            risks=[
                "拒绝帘片悬浮、轨道缺失、无法开合、长度拖地过量或窗体比例失真",
                "拒绝左右图案镜像错误、拼幅错位和透光后出现不一致色块",
            ],
            presentation=["closed_open_pair", "room_day_night", "header_seam_macro"],
        ),
        _skill(
            "pet_accessory",
            "pet_apparel",
            ("宠物服", "宠物衣服", "狗衣服", "猫衣服", "pet apparel", "dog clothes"),
            "宠物服装",
            functional=[
                "匹配目标宠物胸围、背长、颈围、腿部活动、排泄和穿脱路径",
                "装饰不得限制呼吸、步态、听觉、视野或舔舐安全",
            ],
            manufacturing=[
                "核对宠物体型版型、弹性、开合、腹部净空、接缝和耐洗材料",
                "核对印花或刺绣避开高摩擦、腋下和主要弯折区域",
            ],
            risks=[
                "拒绝勒颈、卡腿、遮挡视线或耳朵、妨碍排泄、悬垂小件和明显错误体型",
                "拒绝宠物肢体穿插衣片、开合缺失和只适合摆拍而无法正常行走",
            ],
            presentation=["front_back_board", "correct_pet_worn", "movement_closure_detail"],
        ),
        _skill(
            "pet_accessory",
            "pet_collar_harness",
            ("宠物项圈", "宠物胸背", "宠物牵引", "pet collar", "pet harness"),
            "宠物项圈与胸背",
            functional=[
                "匹配目标宠物颈围、胸围、受力位置、调节范围、牵引连接和防挣脱需求",
                "织带、扣具和连接环不得压迫气管、腋下或限制肩胛运动",
            ],
            manufacturing=[
                "核对织带宽度、缝线、调节扣、插扣、D环、受力方向和拉力验证",
                "核对反光、印花或织标不削弱主受力带和连接点",
            ],
            risks=[
                "拒绝牵引环悬浮、主受力带中断、扣具缺失、勒住气管或无法防挣脱",
                "拒绝错误穿戴路径、腋下摩擦和装饰覆盖调节或锁止结构",
            ],
            presentation=["laid_flat_board", "correct_pet_fit", "buckle_load_detail"],
        ),
        _skill(
            "pet_accessory",
            "pet_bed",
            ("宠物床", "宠物窝", "猫窝", "狗窝", "pet bed"),
            "宠物床",
            functional=[
                "匹配目标宠物体长、睡姿、进出高度、支撑、保温和清洁需求",
                "底部防滑、填充固定、外套拆洗和边缘支撑需真实可用",
            ],
            manufacturing=[
                "核对床体尺寸、填充密度、分仓绗缝、拉链、内胆、防滑底和洗涤方式",
                "核对面料耐抓、耐磨、接缝和批量填充一致性",
            ],
            risks=[
                "拒绝宠物无法进入或转身、床体悬浮、边缘塌陷、填充无固定和拉链暴露",
                "拒绝宠物尺度错误、硬装饰占用睡眠面和不可拆洗的封闭结构",
            ],
            presentation=["top_side_board", "pet_scale", "removable_cover_detail"],
        ),
        _skill(
            "pet_accessory",
            "pet_bowl",
            ("宠物碗", "猫碗", "狗碗", "pet bowl"),
            "宠物碗",
            functional=[
                "匹配目标宠物口鼻、进食姿势、容量、稳定、防滑和清洁需求",
                "食品接触内壁、口沿和底部不得被不明涂层或难清洁装饰侵占",
            ],
            manufacturing=[
                "核对碗体容量、口径、深度、壁厚、防滑底和食品接触材料",
                "核对釉色、印花、涂层、清洗耐久和底座连接",
            ],
            risks=[
                "拒绝碗体倾覆、底座悬浮、口沿变形、宠物无法进食或液体穿模",
                "拒绝装饰侵入食品接触区、形成清洁死角或使用未经验证的安全声称",
            ],
            presentation=["top_side_board", "correct_pet_eating_scale", "rim_base_macro"],
        ),
        _skill(
            "footwear",
            "sneaker",
            ("运动鞋", "球鞋", "休闲运动鞋", "sneaker", "trainer"),
            "运动鞋",
            functional=[
                "保持真实楦型、足部容积、系带、弯折、缓震、后跟锁定和抓地",
                "视觉分区需服从鞋面支撑、透气、弯折和鞋底受力区域",
            ],
            manufacturing=[
                "核对鞋面裁片、热贴或车缝、鞋带系统、中底、外底和左右脚套版",
                "核对印花、刺绣和材料厚度不破坏弯折与粘合边界",
            ],
            risks=[
                "拒绝左右脚相同方向、鞋底不接地、系带无路径、后跟悬浮或弯折区锁死",
                "拒绝鞋面与鞋底脱离、装饰覆盖抓地和人体足部比例失真",
            ],
            presentation=["matched_pair_board", "on_foot_action", "upper_outsole_macro"],
            priority=270,
        ),
        _skill(
            "footwear",
            "canvas_shoe",
            ("帆布鞋", "canvas shoe"),
            "帆布鞋",
            functional=[
                "保持楦型、鞋口、系带、鞋面弯折、橡胶围条和鞋底抓地真实可用",
                "图案需适应左右脚、鞋眼、裁片、包头和橡胶边界",
            ],
            manufacturing=[
                "核对帆布裁片、印花套版、鞋眼、包头、围条、硫化或粘合工艺",
                "核对左右脚图案关系、弯折色牢度和胶边污染",
            ],
            risks=[
                "拒绝鞋眼缺失、鞋带穿插错误、围条断裂、鞋底悬浮和左右脚图案无逻辑错位",
                "拒绝图案越过包头、围条或裁片边界形成不可生产的连续贴图",
            ],
            presentation=["matched_pair_board", "on_foot_scale", "print_seam_macro"],
        ),
        _skill(
            "footwear",
            "slipper",
            ("拖鞋", "家居拖鞋", "凉拖", "slipper", "slide sandal"),
            "拖鞋",
            functional=[
                "保持足底长度、鞋面包裹、穿脱、弯折、防滑和湿区或居家使用需求",
                "装饰不得形成硌脚、勾挂、吸水积污或破坏鞋底抓地",
            ],
            manufacturing=[
                "核对鞋底模具、鞋面带宽、连接点、材料硬度、印刷和左右脚配对",
                "核对防滑纹、耐水、弯折和胶合或注塑公差",
            ],
            risks=[
                "拒绝鞋面悬浮、连接点缺失、鞋底不接地、左右脚错误和无法插入足部",
                "拒绝装饰侵占足底接触面或覆盖防滑纹与排水结构",
            ],
            presentation=["matched_pair_board", "on_foot_scale", "sole_connection_macro"],
        ),
        _skill(
            "vehicle_accessory",
            "car_floor_mat",
            ("汽车脚垫", "车用脚垫", "car floor mat", "automotive floor mat"),
            "汽车脚垫",
            functional=[
                "严格匹配目标车型、年份、座舱地板、固定扣、踏板和座椅滑轨净空",
                "驾驶位脚垫不得移动、翘边或干涉油门、制动与离合踏板",
            ],
            manufacturing=[
                "核对精确车型模板、固定扣、边缘包覆、层材、防滑底和成套件数",
                "核对裁切、压纹、绗缝、耐磨、清洁和驾驶位固定验证",
            ],
            risks=[
                "拒绝覆盖或卡住踏板、固定扣缺失、脚垫翘边滑移、座椅滑轨冲突和车型错误",
                "拒绝成套数量或左右位置错误、材料过厚和图案掩盖安全固定结构",
            ],
            presentation=["complete_set_board", "exact_car_installed", "pedal_anchor_detail"],
            priority=280,
        ),
        _skill(
            "vehicle_accessory",
            "car_seat_cover",
            ("汽车座椅套", "车座套", "car seat cover", "seat cover"),
            "汽车座椅套",
            functional=[
                "严格匹配目标车型座椅、头枕、调节、座椅安全带、侧气囊和乘员传感区域",
                "保持坐姿、进入、折叠、儿童座椅接口和通风加热功能按目标配置可用",
            ],
            manufacturing=[
                "核对精确座椅模板、分片、固定带、开孔、侧气囊爆破缝和座椅功能配置",
                "核对材料摩擦、耐磨、阻燃要求、缝线和安装防滑移",
            ],
            risks=[
                "拒绝覆盖侧气囊、安全带扣、ISOFIX、调节件或乘员传感区，以及座套明显滑移",
                "拒绝头枕和座椅数量错误、座椅轮廓失真或仅凭图片声称安全兼容",
            ],
            presentation=["complete_seat_set", "exact_car_installed", "airbag_buckle_detail"],
            priority=280,
        ),
        _skill(
            "vehicle_accessory",
            "car_sunshade",
            ("汽车遮阳挡", "前挡遮阳", "车窗遮阳", "car sunshade", "windshield sunshade"),
            "汽车遮阳挡",
            functional=[
                "匹配目标车型玻璃轮廓、后视镜与传感器区域，并在停车使用时完整遮阳",
                "保持安装、拆卸、折叠、收纳和驾驶前完全移除路径清晰",
            ],
            manufacturing=[
                "核对精确玻璃模板、包边、吸盘或支撑、折叠骨架和印刷方向",
                "核对耐热、反射层、卷折寿命和收纳尺寸",
            ],
            risks=[
                "拒绝在驾驶状态遮挡视线、传感器或后视镜，拒绝错误玻璃轮廓和无法固定",
                "拒绝折叠结构悬浮、图案方向错误和收纳后尺寸不可信",
            ],
            presentation=["flat_template_board", "parked_car_installed", "fold_storage_detail"],
        ),
        _skill(
            "sport_equipment",
            "snowboard",
            ("滑雪板", "单板滑雪板", "snowboard"),
            "单板滑雪板",
            functional=[
                "保持目标板型、长度、腰宽、头尾、固定器孔位、钢边和有效刃完整",
                "定制仅作用于批准的板面或底面图形，不改变承力结构和滑行几何",
            ],
            manufacturing=[
                "核对精确板型模板、出血、头尾方向、孔位避让、底图和热压或覆膜工艺",
                "核对板面与板底两套图形、色差、耐磨和钢边收口",
            ],
            risks=[
                "拒绝孔位、钢边或有效刃被覆盖，拒绝板型改变、头尾混乱和固定器位置错误",
                "拒绝板面与板底图形被当作两块板或跨边缘无工艺收口",
            ],
            presentation=["top_bottom_board", "binding_installed", "rider_scale_detail"],
        ),
        _skill(
            "sport_equipment",
            "skateboard_deck",
            ("滑板板面", "滑板板身", "滑板", "skateboard deck", "skateboard"),
            "滑板板面",
            functional=[
                "保持目标板型、长度、宽度、翘度、桥孔、脚窝和边缘完整",
                "图形需在板底、板面防滑层和桥孔之间按批准区域生产",
            ],
            manufacturing=[
                "核对精确板型模板、桥孔、头尾、出血、热转印或丝印和层压边界",
                "核对图形耐磨、防滑砂层关系和木层边缘收口",
            ],
            risks=[
                "拒绝桥孔缺失或错位、板体扭曲、轮桥悬浮、头尾混乱和图形越界",
                "拒绝把板面和板底当成多块板或用展示透视改变真实板型",
            ],
            presentation=["top_bottom_board", "complete_setup", "rider_scale_detail"],
        ),
        _skill(
            "sport_equipment",
            "yoga_mat",
            ("瑜伽垫", "健身垫", "yoga mat", "exercise mat"),
            "瑜伽垫",
            functional=[
                "保持真实长度、宽度、厚度、平整、防滑、缓冲和卷收使用方式",
                "图案不得削弱手脚主要接触区的防滑和动作定位可读性",
            ],
            manufacturing=[
                "核对成品尺寸、厚度、边缘、表层印刷、防滑纹、复合或发泡材料",
                "核对卷曲回弹、耐汗、耐磨、色牢度和批量裁切方向",
            ],
            risks=[
                "拒绝垫体悬浮、边缘卷翘、人体尺度错误、表面穿插或主要接触区明显打滑",
                "拒绝图形方向和展开尺寸错误，以及超出工艺分辨率的细碎设计",
            ],
            presentation=["full_flat_pattern", "human_pose_scale", "surface_edge_macro"],
        ),
    )
