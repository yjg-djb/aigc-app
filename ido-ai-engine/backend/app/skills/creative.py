import re
from dataclasses import dataclass
from typing import Literal

from app.schemas.creative import (
    CategoryCapability,
    CollaborationStrategy,
    ConceptGraph,
    ConceptTranslation,
    ConstraintAnalysis,
    CreativeAgentInput,
    CreativeExpressionPolicy,
    CreativeMechanismPlan,
    DesignBrief,
    DesignDirection,
    DesignRevisionPatch,
    DesignSpec,
    IntentAnalysis,
    InteractionPolicy,
    InterpretationMode,
    InterpretationPolicy,
    PreparedPrompt,
    ProductIdentityFingerprint,
    SemanticEvidence,
    SemanticProductMapping,
    StyleAnalysis,
)
from app.skills.apparel_composition import SKI_TWO_PIECE_FORM, explicit_ski_two_piece
from app.skills.base import BaseSkill, SkillContext
from app.skills.category_specialists import (
    CategorySpecialistInput,
    CategorySpecialistRegistry,
    build_category_specialist_registry,
)


def _unique(values: list[str], fallback: list[str] | None = None) -> list[str]:
    cleaned = [value.strip() for value in values if value and value.strip()]
    return list(dict.fromkeys(cleaned)) or list(fallback or [])


def _render_safe_values(values: list[str], private_concepts: list[str]) -> list[str]:
    sanitized: list[str] = []
    for value in values:
        item = value
        for concept in private_concepts:
            item = item.replace(concept, "私密源对象")
        item = item.strip(" ，,。；;：:")
        if item and item not in sanitized:
            sanitized.append(item)
    return sanitized


def _match(text: str, vocabulary: dict[str, tuple[str, ...]]) -> list[str]:
    normalized = text.casefold()
    return [
        label for label, words in vocabulary.items() if any(word in normalized for word in words)
    ]


def _is_avoid_constraint(constraint: str) -> bool:
    """Classify visible/content exclusions without swallowing product requirements."""

    normalized = constraint.casefold().strip()
    return any(
        token in normalized
        for token in (
            "禁止",
            "避免",
            "不要",
            "不用",
            "无需",
            "不需要",
            "不出现",
            "不显示",
            "不能出现",
            "不得出现",
            "不能有",
            "不得有",
            "不做成",
            "不采用",
            "不允许",
            "拒绝",
            "严禁",
            "别用",
            "no ",
            "avoid",
            "without",
            "exclude",
            "do not",
            "don't",
            "not ",
            "not literal",
        )
    )


PRODUCT_VOCABULARY: dict[str, tuple[str, ...]] = {
    "ski jacket": ("滑雪服", "雪服", "ski jacket", "ski suit"),
    "fashion": ("服装", "时装", "衣服", "外套", "夹克", "fashion", "apparel", "jacket"),
    "jewelry": (
        "珠宝",
        "首饰",
        "戒指",
        "项链",
        "手链",
        "手镯",
        "耳饰",
        "jewelry",
        "ring",
        "necklace",
        "bracelet",
        "earring",
    ),
    "bag": ("箱包", "包袋", "背包", "通勤包", "手提包", "托特包", "bag", "tote"),
    "lighting": ("床头灯", "台灯", "吊灯", "灯具", "lamp", "lighting"),
    "home": ("家居", "家具", "home", "furniture"),
    "packaging": ("包装", "礼盒", "package", "packaging"),
    "vehicle wrap": (
        "汽车贴膜",
        "车身贴膜",
        "车身改色膜",
        "改色膜",
        "汽车拉花",
        "车身拉花",
        "全车贴膜",
        "隐形车衣",
        "车窗膜",
        "汽车窗膜",
        "隔热膜",
        "太阳膜",
        "vehicle wrap",
        "car wrap",
        "automotive wrap",
        "vehicle livery",
        "car livery",
        "paint protection film",
        "window tint",
    ),
    "mobility": (
        "婴儿推车",
        "儿童推车",
        "轮椅",
        "手推车",
        "自行车",
        "单车",
        "电动自行车",
        "stroller",
        "pram",
        "wheelchair",
        "trolley",
        "bicycle",
        "bike",
        "e-bike",
    ),
}

MOTIF_VOCABULARY: dict[str, tuple[str, ...]] = {
    "英雄联盟世界观": ("英雄联盟", "league of legends", "lol主题", "lol theme"),
    "老虎": ("老虎", "东北虎", "虎纹", "tiger"),
    "龙": ("龙纹", "中国龙", "dragon"),
    "桂花": ("桂花", "osmanthus"),
    "花卉": ("花朵", "花卉", "flower", "floral"),
    "山脊": ("山脊", "山峰", "高山", "mountain", "ridge"),
    "海浪": ("海浪", "海洋", "wave", "ocean"),
    "星空": ("星空", "星星", "星辰", "star"),
    "月亮": ("月亮", "月光", "moon"),
    "猫": ("猫咪", "小猫", "cat"),
    "纪念": ("纪念", "回忆", "remember", "memorial"),
}

# Extensible semantic-form ontology. These rules describe familiar visual shortcuts that
# defeat an abstract request; they are independent of the product category.
LITERAL_FORM_RULES: dict[str, list[str]] = {
    "桂花": ["四瓣或五瓣放射花朵轮廓", "可数花瓣围绕花心的结构", "桂花枝叶写实组合"],
    "花卉": ["可数花瓣围绕花心的放射结构", "完整花朵或花束外轮廓"],
    "月亮": ["新月或月牙轮廓", "满月圆盘", "带陨石坑的月球图形"],
    "海浪": ["正弦波浪线", "卷曲浪头或浪花轮廓", "直接海面插图"],
    "老虎": ["虎脸、虎眼或王字额纹", "完整虎头和身体轮廓", "直接虎纹皮毛贴图"],
    "龙": ["龙头、龙身、龙爪或龙鳞的完整组合", "传统盘龙轮廓"],
    "星空": ["可数五角星或星座连线", "直接夜空插图"],
    "猫": ["猫脸、猫耳、猫爪或完整猫身体轮廓", "写实或卡通猫图标"],
}

ABSTRACT_FORM_RULES: dict[str, dict[str, list[str]]] = {
    "桂花": {
        "allowed": ["不等距小尺度点状单元沿开放路径形成疏密节奏", "偏心负空间与不对称曲面"],
        "excluded": [
            "禁止放射对称",
            "禁止中心辐射结构",
            "禁止三至八个重复圆形凸起",
            "禁止围绕中心闭合的多叶外轮廓",
        ],
    },
    "花卉": {
        "allowed": ["非放射的密度渐变", "沿开放路径变化的材料颗粒与曲面起伏"],
        "excluded": [
            "禁止放射对称",
            "禁止中心辐射结构",
            "禁止重复圆形凸起",
            "禁止围绕中心闭合的多叶外轮廓",
        ],
    },
    "月亮": {
        "allowed": ["错位层叠的透光深度", "从遮蔽到漫射的非圆形亮度渐变"],
        "excluded": ["禁止月牙弧线", "禁止圆形发光盘", "禁止轨道或天体图标"],
    },
    "海浪": {
        "allowed": ["不等距方向切换", "材料高低与反射强度的非周期渐变"],
        "excluded": ["禁止正弦波线", "禁止卷曲浪头", "禁止浪花边缘"],
    },
    "老虎": {
        "allowed": ["不对称张力分区", "高低密度与方向切换形成的力量节奏"],
        "excluded": ["禁止面部布局", "禁止成对眼睛", "禁止王字额纹", "禁止皮毛条纹贴图"],
    },
    "龙": {
        "allowed": ["连续但不封闭的结构转折", "尺度递进与材料密度变化"],
        "excluded": ["禁止头部或身体轮廓", "禁止爪和鳞片", "禁止盘绕生物形态"],
    },
    "星空": {
        "allowed": ["非均匀点位密度与明暗层级", "不连线的随机间隔系统"],
        "excluded": ["禁止五角星", "禁止星座连线", "禁止直接夜空插图"],
    },
    "猫": {
        "allowed": ["柔和曲率与轻重节奏", "偏心负空间和触感对比"],
        "excluded": ["禁止猫耳三角", "禁止脸部布局", "禁止爪印", "禁止身体轮廓"],
    },
    "纪念": {
        "allowed": [
            "用四段不等距且数量不同的微小节点沿连续路径表达时间反复与长期陪伴",
            "用局部磨损感、明暗递进或触感变化表达记忆沉积",
        ],
        "excluded": [
            "禁止爱心或无穷符号",
            "禁止纪念章或相框轮廓",
            "禁止用文字日期替代产品造型",
        ],
    },
}

PRODUCT_FORM_VOCABULARY: dict[str, tuple[str, ...]] = {
    "项链": ("项链", "吊坠", "necklace", "pendant"),
    "戒指": ("戒指", "婚戒", "对戒", "ring"),
    "耳饰": ("耳饰", "耳环", "耳钉", "earring"),
    "手链": ("手链", "手镯", "bracelet"),
    "床头灯": ("床头灯", "bedside lamp"),
    "台灯": ("台灯", "desk lamp", "table lamp"),
    "餐椅": ("餐椅", "dining chair"),
    "椅子": ("椅子", "座椅", "chair", "seat"),
    "沙发": ("沙发", "sofa"),
    "桌": ("桌子", "餐桌", "书桌", "table", "desk"),
    "柜": ("柜子", "边柜", "衣柜", "cabinet", "wardrobe"),
    "滑雪服": ("滑雪服", "雪服", "ski jacket", "ski suit"),
    "通勤包": ("通勤包", "commute bag"),
    "托特包": ("托特包", "tote"),
    "背包": ("背包", "backpack"),
    "自行车": ("自行车", "单车", "bicycle", "bike", "e-bike"),
    "礼盒": ("礼盒", "gift box"),
    "包装": ("包装", "packaging", "package"),
    "鞋履": ("鞋履", "鞋", "靴", "shoe", "footwear", "boot"),
    "婴儿推车": ("婴儿推车", "儿童推车", "stroller", "pram"),
    "轮椅": ("轮椅", "wheelchair"),
    "手推车": ("手推车", "trolley", "cart"),
    "汽车车窗膜": (
        "车窗膜",
        "汽车窗膜",
        "前挡膜",
        "隔热膜",
        "太阳膜",
        "window tint",
        "window film",
    ),
    "汽车车身贴膜": (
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
    ),
}

STYLE_VOCABULARY: dict[str, tuple[str, ...]] = {
    "restrained": ("克制", "低调", "restrained", "subtle"),
    "minimal": ("极简", "简约", "minimal"),
    "vintage": ("复古", "怀旧", "vintage", "retro"),
    "futuristic": ("未来", "科技", "futuristic", "tech"),
    "luxury": ("高级", "奢华", "premium", "luxury"),
    "natural": ("自然", "有机", "natural", "organic"),
    "sport": ("运动", "速度", "sport", "active"),
    "modern oriental": ("东方", "中式", "oriental", "eastern"),
    "gentle": ("温柔", "柔和", "gentle", "soft"),
}

COLOR_VOCABULARY: dict[str, tuple[str, ...]] = {
    "雾白": ("雾白", "暖白", "象牙白", "mist white", "ivory white"),
    "深墨绿": ("深墨绿", "墨绿", "森林绿", "deep forest green"),
    "雾灰蓝": ("雾灰蓝", "mist gray blue", "mist grey blue"),
    "炭灰": ("炭灰", "charcoal gray", "charcoal grey"),
    "暖珊瑚色": ("暖珊瑚色", "暖珊瑚", "珊瑚色", "warm coral"),
    "深石墨灰": ("深石墨灰", "石墨灰", "graphite gray", "graphite grey"),
    "银灰": ("银灰", "silver gray", "silver grey"),
    "雾蓝": ("雾蓝", "mist blue"),
    "深灰": ("深灰", "dark gray", "dark grey"),
    "米白": ("米白", "off-white", "off white"),
    "藏蓝": ("藏蓝", "navy"),
    "浅木色": ("浅木色", "light wood"),
    "透明": ("透明", "transparent", "clear"),
    "灰色": ("灰色", "gray", "grey"),
    "black": ("黑色", "哑光黑", "墨黑", "细黑", "black"),
    "white": ("白色", "珍珠白", "white"),
    "blue": ("蓝色", "深蓝", "blue"),
    "red": ("红色", "red"),
    "gold": ("金色", "暗金", "暖金", "gold"),
    "silver": ("银色", "silver"),
    "green": ("绿色", "green"),
}

MATERIAL_VOCABULARY: dict[str, tuple[str, ...]] = {
    "防水织物": ("防水", "三层面料", "waterproof"),
    "尼龙": ("尼龙", "nylon"),
    "铝": ("铝", "aluminium", "aluminum"),
    "羊毛": ("羊毛", "wool"),
    "白蜡木": ("白蜡木", "ash wood"),
    "硅胶": ("硅胶", "silicone"),
    "棉": ("棉质", "纯棉", "棉", "cotton"),
    "帆布": ("帆布", "canvas"),
    "刺绣线": ("刺绣", "绣线", "embroidery"),
    "金属": ("金属", "metal"),
    "木材": ("木材", "实木", "wood"),
    "玻璃": ("玻璃", "glass"),
    "织物": ("织物", "布料", "fabric", "textile"),
    "皮革": ("皮革", "leather"),
    "陶瓷": ("陶瓷", "ceramic"),
    "PVC车身膜": ("改色膜", "车身膜", "PVC膜", "vinyl wrap", "vinyl film"),
    "TPU保护膜": ("隐形车衣", "保护膜", "TPU膜", "paint protection film", "ppf"),
    "PET车窗膜": ("车窗膜", "隔热膜", "太阳膜", "PET膜", "window tint"),
}

PROFESSIONAL_TERMS = (
    "cmf",
    "pantone",
    "刺绣尺寸",
    "毫米",
    "mm",
    "工艺",
    "防水指数",
    "克重",
    "色号",
    "版型",
    "不可修改",
    "tech pack",
)

PRESERVATION_TERMS = ("保留版型", "只改", "不要改", "保持不变", "锁定", "preserve")

AVOID_MARKERS = (
    "禁止",
    "严禁",
    "避免",
    "不要",
    "不用",
    "无需",
    "不需要",
    "不得",
    "不能",
    "不允许",
    "不出现",
    "不显示",
    "不采用",
    "不做成",
    "不要画",
    "别画",
    "不可画",
    "不画成",
    "拒绝",
    "别用",
    "avoid",
    "without",
    "exclude",
    "no ",
    "do not",
    "don't",
    "not ",
    "must not",
    "not literal",
    "no literal",
)
MANDATORY_MARKERS = (
    "必须",
    "务必",
    "一定要",
    "需要包含",
    "需要有",
    "至少",
    "must",
    "required",
    "needs to include",
)
FUNCTION_MARKERS = (
    "适合",
    "用于",
    "要能",
    "能放下",
    "可放下",
    "能容纳",
    "可容纳",
    "需要放",
    "需要容纳",
    "不能影响",
    "不得影响",
    "不能刺眼",
    "不刺眼",
    "耐磨",
    "防水",
    "日常佩戴",
    "daily use",
    "wearable",
    "waterproof",
    "must fit",
    "must hold",
    "should hold",
)
PRESERVE_MARKERS = (
    "保留",
    "保持",
    "锁定",
    "只改",
    "不要改",
    "preserve",
    "keep unchanged",
    "lock",
)
ABSTRACT_REQUIRED_MARKERS = (
    "不直白",
    "不要太直白",
    "不具象",
    "非具象",
    "去具象",
    "不要具象",
    "不要做成",
    "不要直接画",
    "不要画",
    "别画",
    "不可画",
    "不画成",
    "不直接出现",
    "不要像普通",
    "避免普通造型",
    "not literal",
    "no literal",
    "non-literal",
    "do not depict",
    "without depicting",
    "abstract rather than",
)
STYLIZED_MARKERS = (
    "抽象",
    "克制",
    "含蓄",
    "低调",
    "符号化",
    "stylized",
    "subtle",
    "restrained",
)


CATEGORY_PROFILES: dict[str, dict[str, list[str]]] = {
    "apparel": {
        "terms": [
            "服装",
            "时装",
            "婚服",
            "礼服",
            "滑雪服",
            "外套",
            "夹克",
            "大衣",
            "T恤",
            "卫衣",
            "连帽衫",
            "衬衫",
            "裙",
            "裤",
            "apparel",
            "jacket",
            "dress",
        ],
        "functional": ["保持合理穿着活动量与开合结构", "装饰与拼接不得破坏主要受力和活动区域"],
        "manufacturing": ["核对版型、接缝、开合与活动部位", "核对图案工艺与面料性能兼容性"],
        "composition": ["先建立整体廓形，再安排主次识别区域", "让图案避开高活动接缝和关键开合"],
        "materials": ["材料表现需符合真实克重、垂坠和表面光泽"],
        "abstract_allowed": ["把节奏嵌入版型分割、结构线、绗缝或功能部件关系"],
        "abstract_excluded": ["禁止中央徽章式图案", "禁止孤立贴图", "禁止用对象轮廓替代版型设计"],
        "presentation": ["model_display", "scene", "poster"],
    },
    "jewelry": {
        "terms": [
            "珠宝",
            "首饰",
            "戒指",
            "婚戒",
            "项链",
            "手链",
            "手镯",
            "耳饰",
            "ring",
            "necklace",
            "bracelet",
            "earring",
            "jewelry",
        ],
        "functional": ["保持安全佩戴、合理厚度与舒适接触面", "镶嵌、连接和开合结构应可制造并耐久"],
        "manufacturing": ["核对最小壁厚、爪位、链节和连接受力", "避免易勾挂尖角与不可清洁死角"],
        "composition": ["控制首要焦点并保留佩戴尺度下的识别", "成套关系通过比例和结构呼应而非复制"],
        "materials": ["贵金属、宝石与表面工艺需呈现真实尺度和光学特性"],
        "abstract_allowed": [
            "把四段不等距、数量不同的微小节点沿连续平滑链路依次分布，不形成径向中心",
            "用浅层、完整闭合且不会勾挂的负空间与连接关系代替单一图标",
        ],
        "abstract_excluded": [
            "禁止中央徽章式闭合吊坠",
            "禁止围绕中心放射排布",
            "禁止成组重复凸起构成可命名对象",
            "禁止爱心、无穷符号、叶片或水滴形大环",
            "禁止自由开口端、大孔洞、高爪和突出包边",
        ],
        "presentation": ["model_display", "macro_scene", "poster"],
    },
    "bag": {
        "terms": [
            "箱包",
            "包袋",
            "背包",
            "通勤包",
            "托特包",
            "手提包",
            "肩包",
            "斜挎包",
            "旅行包",
            "行李袋",
            "钱包",
            "卡包",
            "证件套",
            "bag",
            "tote",
            "backpack",
            "crossbody",
            "handbag",
            "wallet",
        ],
        "functional": ["保持合理容量、开合、承重与取物路径", "提手、肩带和包底受力关系应连续可靠"],
        "manufacturing": ["核对提手根部、包底、转角和拉链止口", "外部模块不得侵占主仓或破坏重心"],
        "composition": ["用轮廓、分区和结构比例建立识别", "优先把差异放在可见且不影响受力的区域"],
        "materials": ["材料需体现真实挺度、耐磨性和包边厚度"],
        "abstract_allowed": ["把节奏放入包体分区、开合、包边、侧围和提手连接关系"],
        "abstract_excluded": ["禁止正面中央徽章", "禁止独立对象贴图", "禁止牺牲容量和受力结构"],
        "presentation": ["model_display", "scene", "poster"],
    },
    "device_accessory": {
        "terms": [
            "数码配件",
            "手机壳",
            "手机保护壳",
            "平板保护壳",
            "电脑保护套",
            "笔记本电脑包",
            "内胆包",
            "耳机保护壳",
            "phone case",
            "smartphone case",
            "laptop sleeve",
            "tablet case",
            "earbud case",
        ],
        "functional": [
            "严格匹配目标设备型号、外形、孔位、按键、镜头和接口",
            "保持装拆、开合、充电、散热、握持和基础防护真实可用",
        ],
        "manufacturing": [
            "核对精确设备模板、开孔、材料厚度、包边和装配公差",
            "核对印刷、包覆、刺绣或嵌件工艺的出血、耐磨和曲面变形",
        ],
        "composition": [
            "让视觉分区服从设备边缘、镜头、开孔、转轴和保护结构",
            "图案不得漂移到接口、按键、镜头、指示灯或活动结构上",
        ],
        "materials": ["TPU、PC、织物、皮革和缓冲材料需呈现真实厚度、硬度和连接"],
        "abstract_allowed": ["把节奏嵌入面板分区、包边、开孔避让、转轴和触摸纹理"],
        "abstract_excluded": [
            "禁止改变设备比例或孔位来迁就图案",
            "禁止遮挡镜头、接口、按键、扬声器、充电和散热区域",
        ],
        "presentation": ["installed_device", "scene", "poster"],
    },
    "drinkware": {
        "terms": [
            "杯壶",
            "马克杯",
            "陶瓷杯",
            "咖啡杯",
            "随行杯",
            "保温杯",
            "吸管杯",
            "水瓶",
            "运动水壶",
            "mug",
            "ceramic mug",
            "tumbler",
            "travel mug",
            "water bottle",
            "sports bottle",
        ],
        "functional": [
            "保持容量、稳定、饮用、握持、密封、携带和清洁路径真实可用",
            "装饰不得侵入口沿、螺纹、密封、饮口、吸管、握持或食品接触区域",
        ],
        "manufacturing": [
            "核对杯体锥度、杯盖、密封圈、把手、螺纹与环绕图案展开",
            "核对釉色、喷涂、热转印或环绕印刷的接缝、色差、耐磨和耐清洗",
        ],
        "composition": [
            "围绕真实杯体展开、锥度、把手或杯盖关系安排连续图案",
            "正反面与环绕接缝必须属于同一套设计并避开功能部件",
        ],
        "materials": ["陶瓷、玻璃、金属、塑料和密封材料需呈现真实壁厚、光泽和触感"],
        "abstract_allowed": ["把节奏嵌入杯体锥度、环绕接缝、握持区、杯盖和表面肌理"],
        "abstract_excluded": [
            "禁止遮挡口沿、螺纹、密封、饮口、吸管或必要安全标识",
            "禁止让环绕图案在把手、锥面或接缝处错位断裂",
        ],
        "presentation": ["product_scene", "hand_scale", "poster"],
    },
    "lighting": {
        "terms": [
            "床头灯",
            "台灯",
            "吊灯",
            "落地灯",
            "壁灯",
            "墙灯",
            "灯具",
            "照明",
            "lamp",
            "lighting",
            "light fixture",
            "pendant lamp",
            "floor lamp",
            "wall lamp",
        ],
        "functional": ["光源应避免直视眩光并形成可用照度", "底座、重心、散热和走线关系应安全合理"],
        "manufacturing": ["核对光源遮蔽、散热腔、装配缝和电气走线", "半透明材料需有可信厚度与支撑"],
        "composition": ["把光影、比例和结构共同作为设计语言", "避免仅靠表面贴图表达主题"],
        "materials": ["透光、反射与漫射材料需符合真实光学表现"],
        "abstract_allowed": ["把语义放入光路、遮蔽、层叠体量与漫射深度"],
        "abstract_excluded": ["禁止符号化灯罩轮廓", "禁止发光图标", "禁止仅靠表面图案表达"],
        "presentation": ["night_scene", "day_scene", "poster"],
    },
    "home_textile": {
        "terms": [
            "家纺",
            "抱枕",
            "靠枕",
            "床品",
            "床上用品",
            "四件套",
            "被套",
            "地毯",
            "地垫",
            "窗帘",
            "帘布",
            "home textile",
            "throw pillow",
            "cushion",
            "bedding set",
            "duvet cover",
            "rug",
            "carpet",
            "curtain",
        ],
        "functional": [
            "保持真实成品尺寸、人体或空间尺度、使用方式和清洁维护关系",
            "图案必须服从裁片、缝份、褶皱、绒向、铺设和成套组件关系",
        ],
        "manufacturing": [
            "核对面料门幅、裁片、出血、拼接、缝份、缩水和批次色差",
            "核对印花、刺绣、织造、绒面或包边工艺的分辨率与耐久",
        ],
        "composition": [
            "以完整展开面建立主次，再验证折叠、铺设、褶皱和真实使用状态",
            "成套组件用比例与图案节奏呼应，不机械复制同一贴图",
        ],
        "materials": ["织物需呈现真实纱线、绒高、厚度、褶皱、垂坠和洗护表现"],
        "abstract_allowed": ["把节奏嵌入织纹、拼片、绗缝、褶皱、边缘和套件层级"],
        "abstract_excluded": [
            "禁止让图案无视裁片、拼缝、绒向或褶皱关系",
            "禁止以场景氛围掩盖实际产品数量、边界和尺寸",
        ],
        "presentation": ["full_pattern_board", "room_scene", "material_macro"],
    },
    "pet_accessory": {
        "terms": [
            "宠物用品",
            "宠物服",
            "宠物衣服",
            "狗衣服",
            "猫衣服",
            "宠物项圈",
            "宠物胸背",
            "宠物牵引",
            "宠物床",
            "宠物窝",
            "猫窝",
            "狗窝",
            "宠物碗",
            "猫碗",
            "狗碗",
            "pet accessory",
            "pet apparel",
            "pet collar",
            "pet harness",
            "pet bed",
            "pet bowl",
        ],
        "functional": [
            "匹配目标宠物种类、体型、动作、呼吸、进食、排泄和清洁需求",
            "穿戴或接触产品不得形成勒压、缠绕、误食、夹伤或逃脱风险",
        ],
        "manufacturing": [
            "核对宠物尺寸模板、接触材料、开合、受力、耐抓耐咬和清洗维护",
            "涉及牵引或食品接触时必须使用对应供应商模板和验证记录",
        ],
        "composition": [
            "以宠物真实体型和使用姿态验证产品比例、位置与视觉识别",
            "装饰只进入不妨碍动作、呼吸、进食、受力和清洁的区域",
        ],
        "materials": ["织物、织带、扣具、填充、陶瓷或防滑材料需表现真实强度和触感"],
        "abstract_allowed": ["把节奏嵌入版型、织带路径、绗缝、容器边界和触摸区域"],
        "abstract_excluded": [
            "禁止牺牲宠物活动、呼吸、牵引安全、食品接触或清洁路径",
            "禁止悬垂可吞咽小件和不可信的人宠尺度",
        ],
        "presentation": ["product_board", "correct_pet_scale", "use_detail"],
    },
    "packaging": {
        "terms": [
            "包装",
            "礼盒",
            "珠宝盒",
            "首饰盒",
            "戒指盒",
            "婚礼伴手礼盒",
            "伴手礼盒",
            "婚礼礼盒",
            "盒",
            "packaging",
            "package",
            "gift box",
            "jewelry box",
            "ring box",
            "wedding favor box",
        ],
        "functional": ["开合、保护、取出和复位路径应清晰", "包装结构应匹配内容物尺寸与运输要求"],
        "manufacturing": ["核对折线、粘口、磁吸、内托与量产公差", "避免不可装配的悬空或封闭结构"],
        "composition": ["用开盒顺序组织信息与惊喜层级", "外观焦点不得妨碍开合和运输保护"],
        "materials": ["纸材、覆膜、压纹和内托表现需符合真实工艺"],
        "abstract_allowed": ["把节奏放入开盒顺序、折线、窗口、层级和内托关系"],
        "abstract_excluded": ["禁止中央贴纸式图标", "禁止对象轮廓包装盒", "禁止妨碍开合保护"],
        "presentation": ["opening_scene", "scene", "poster"],
    },
    "wearable_accessory": {
        "terms": [
            "穿戴配饰",
            "手表",
            "腕表",
            "表带",
            "眼镜",
            "眼镜框",
            "光学镜架",
            "太阳镜",
            "墨镜",
            "棒球帽",
            "鸭舌帽",
            "针织帽",
            "毛线帽",
            "冷帽",
            "watch",
            "wristwatch",
            "watch strap",
            "watch band",
            "eyeglass frame",
            "optical frame",
            "glasses",
            "sunglasses",
            "baseball cap",
            "beanie",
        ],
        "functional": [
            "保持目标人体部位的真实尺度、贴合、开合、调节、视野和长期佩戴舒适",
            "装饰不得破坏表耳、扣具、镜片、铰链、鼻托、帽檐、汗带或皮肤接触边界",
        ],
        "manufacturing": [
            "核对供应商基础组件、人体尺寸、连接接口、最小截面、装配和表面工艺",
            "核对样件佩戴、开合疲劳、接触材料、耐汗耐磨和必要检测边界",
        ],
        "composition": [
            "以佩戴尺度下最重要的正面、侧面和连接细节共同建立识别",
            "视觉焦点服从可读、视野、贴合、调节和结构连接，不依赖悬浮贴图",
        ],
        "materials": ["金属、板材、镜片、皮革、织物、硅胶和针织物需呈现真实厚度和连接"],
        "abstract_allowed": ["把节奏嵌入表面分区、连接、镜框边界、帽片、织纹和调节关系"],
        "abstract_excluded": [
            "禁止牺牲视野、可读、贴合、开合、调节和皮肤接触安全",
            "禁止以渲染外观推断光学、计时、防水、防晒或认证性能",
        ],
        "presentation": ["model_display", "product_board", "poster"],
    },
    "footwear": {
        "terms": ["鞋履", "鞋", "靴", "shoe", "footwear", "boot", "sneaker"],
        "functional": ["保持足部支撑、弯折区、抓地和穿脱合理", "装饰不得破坏鞋面受力与鞋底结构"],
        "manufacturing": ["核对楦型、鞋底分区、鞋面拼接和连接方式"],
        "composition": ["从侧面轮廓、鞋底节奏和材料分区建立识别"],
        "materials": ["材料应呈现真实弯折、厚度、摩擦与支撑表现"],
        "abstract_allowed": ["把节奏放入鞋底分区、鞋面拼接、系带与支撑关系"],
        "abstract_excluded": ["禁止侧面徽章式对象轮廓", "禁止破坏弯折和受力区"],
        "presentation": ["model_display", "scene", "poster"],
    },
    "furniture": {
        "terms": [
            "家具",
            "餐椅",
            "椅子",
            "座椅",
            "桌子",
            "餐桌",
            "书桌",
            "沙发",
            "柜子",
            "边柜",
            "衣柜",
            "茶几",
            "咖啡桌",
            "书架",
            "书柜",
            "床头柜",
            "床边柜",
            "furniture",
            "dining chair",
            "chair",
            "table",
            "desk",
            "sofa",
            "cabinet",
            "coffee table",
            "bookshelf",
            "bookcase",
            "bedside table",
            "nightstand",
        ],
        "functional": [
            "保持真实人体尺度、稳定支撑、使用净空和日常移动路径",
            "承重、连接、边角和接触面必须适合目标使用姿态与频率",
        ],
        "manufacturing": [
            "核对榫接、五金、层压弯曲、紧固件、受力方向和装配维护路径",
            "核对材料厚度、跨距、支撑点、重心与批量加工公差",
        ],
        "composition": [
            "通过比例、支撑关系、结构节奏和负空间建立识别，不依赖表面贴图",
            "设计焦点必须与承重路径和人体接触关系一致",
        ],
        "materials": [
            "木材、金属、板材、织物和软包需呈现可信纹理方向、厚度、连接与受力变形",
        ],
        "abstract_allowed": [
            "把主题节奏嵌入支撑间距、构件截面、连接顺序、负空间和材料过渡",
        ],
        "abstract_excluded": [
            "禁止牺牲承重、稳定、坐靠舒适、腿部净空或日常清洁维护",
            "禁止悬浮构件、不可装配连接和仅靠表面图案形成主题",
        ],
        "presentation": ["room_scene", "human_scale", "poster"],
    },
    "vehicle_wrap": {
        "terms": [
            "汽车贴膜",
            "车身贴膜",
            "车身改色膜",
            "改色膜",
            "汽车拉花",
            "车身拉花",
            "全车贴膜",
            "隐形车衣",
            "车窗膜",
            "汽车窗膜",
            "前挡膜",
            "隔热膜",
            "太阳膜",
            "vehicle wrap",
            "car wrap",
            "automotive wrap",
            "vehicle livery",
            "car livery",
            "paint protection film",
            "window tint",
        ],
        "functional": [
            "贴膜必须服从真实车型、车身钣金分区和可开启部件，不改变车辆结构",
            "车窗、前后灯、号牌、摄像头、雷达、充电口、门把手和安全标识必须保持可用可见",
        ],
        "manufacturing": [
            "核对车门、翼子板、机盖、尾门、保险杠、后视镜和轮拱的分片、出血、收边与拼缝对位",
            "核对曲面拉伸方向、膜材延展率、接缝搭接、排气槽与拆装维护路径",
        ],
        "composition": [
            "以腰线、车门分缝、轮拱和车身主曲面组织视觉流向，建立清晰主次区域",
            "跨面图形必须在关门状态连续，同时在开门、充电和维护时不造成错误拼接",
        ],
        "materials": [
            "亮光、哑光、缎面、金属、珠光、反光或透明膜必须呈现可信厚度、反射和曲面贴合",
        ],
        "abstract_allowed": [
            "把主题节奏嵌入腰线走向、车门分区、轮拱包络、前后体量衔接和膜面光泽变化",
        ],
        "abstract_excluded": [
            "禁止用一个放大的中央贴图覆盖整车",
            "禁止让图形漂浮跨过车窗、灯具、号牌、摄像头、雷达或传感器",
            "禁止忽略车门分缝、轮拱曲率、门把手、充电口和保险杠收边",
        ],
        "presentation": ["three_quarter_scene", "side_profile", "poster"],
    },
    "vehicle_accessory": {
        "terms": [
            "汽车配饰",
            "汽车内饰",
            "汽车脚垫",
            "车用脚垫",
            "汽车座椅套",
            "车座套",
            "汽车遮阳挡",
            "前挡遮阳",
            "车窗遮阳",
            "vehicle accessory",
            "car floor mat",
            "car seat cover",
            "car sunshade",
        ],
        "functional": [
            "严格匹配目标车型、年份、内饰部件、安装位置和安全功能净空",
            "定制不得影响踏板、气囊、安全带、传感器、视野、座椅调节和驾驶操作",
        ],
        "manufacturing": [
            "核对精确车型模板、成套件数、左右位置、固定方式、裁切和装配公差",
            "核对耐磨、耐热、阻燃或清洁要求，并以实车安装验证为准",
        ],
        "composition": [
            "图案和分区服从座舱真实轮廓、固定点、开孔和安全组件",
            "成套产品保持同一视觉系统，同时维持每个安装位的功能差异",
        ],
        "materials": ["织物、皮革、橡胶、复合层和反射材料需呈现真实厚度、摩擦和安装状态"],
        "abstract_allowed": ["把节奏嵌入部件分片、绗缝、包边、固定点和车型轮廓"],
        "abstract_excluded": [
            "禁止遮挡或改变驾驶安全部件、视野、气囊、安全带、踏板和传感器",
            "禁止用错误车型或无安装证据的悬浮展示",
        ],
        "presentation": ["complete_set_board", "exact_vehicle_installed", "safety_detail"],
    },
    "sport_equipment": {
        "terms": [
            "运动装备",
            "滑雪板",
            "单板滑雪板",
            "滑板板面",
            "滑板板身",
            "滑板",
            "瑜伽垫",
            "健身垫",
            "sport equipment",
            "snowboard",
            "skateboard deck",
            "skateboard",
            "yoga mat",
            "exercise mat",
        ],
        "functional": [
            "保持目标运动装备的真实几何、人体尺度、连接、抓地、弯曲和安全功能",
            "表面定制只进入供应商批准区域，不改变孔位、边刃、受力和防滑结构",
        ],
        "manufacturing": [
            "核对精确供应商模板、正反面或板底板面、方向、出血、孔位和边缘收口",
            "核对印刷、热转印、覆膜或复合工艺的耐磨、耐候和批量色差",
        ],
        "composition": [
            "以完整展开面、运动方向和真实安装位置组织图形主次",
            "正反面或成套关系必须属于同一产品系统且不能被误判成多个产品",
        ],
        "materials": ["层压板、木层、复合材料、橡胶或发泡材料需呈现真实厚度和弯曲"],
        "abstract_allowed": ["把节奏嵌入运动方向、板型、孔位避让、边缘和防滑纹理"],
        "abstract_excluded": [
            "禁止修改运动几何、孔位、钢边、抓地或防滑结构来迁就图形",
            "禁止把正反面板当作多件产品或用透视掩盖模板错误",
        ],
        "presentation": ["full_surface_board", "installed_use", "material_macro"],
    },
    "mobility": {
        "terms": [
            "婴儿推车",
            "儿童推车",
            "轮椅",
            "手推车",
            "自行车",
            "单车",
            "电动自行车",
            "电助力自行车",
            "滑板车",
            "成人滑板车",
            "儿童滑板车",
            "stroller",
            "pram",
            "wheelchair",
            "trolley",
            "bicycle",
            "bike",
            "e-bike",
            "ebike",
            "kick scooter",
            "scooter",
        ],
        "functional": [
            "保持转向、制动、承重、折叠锁止和上下车路径安全可用",
            "所有人体约束、扶手、脚踏和座舱调节应匹配目标用户尺度",
        ],
        "manufacturing": [
            "核对车架连接、轮组、刹车、折叠铰链、锁止冗余和防夹手间隙",
            "核对倾覆边界、静动态载荷与软包固定关系",
        ],
        "composition": [
            "用车架比例、轮组关系和收折路径建立识别，不以装饰遮挡安全结构",
        ],
        "materials": [
            "金属车架、工程塑料、轮胎和织物应呈现真实厚度、连接与受力状态",
        ],
        "abstract_allowed": [
            "把主题节奏嵌入车架分段、软包拼接、扶手连接和轮组比例",
        ],
        "abstract_excluded": [
            "禁止牺牲制动、锁止、视野、乘坐空间或折叠路径来形成主题轮廓",
        ],
        "presentation": ["model_display", "scene", "poster"],
    },
    "general": {
        "terms": [],
        "functional": ["保持品类核心功能、人体尺度与稳定使用方式"],
        "manufacturing": ["核对装配、受力、维护和真实材料边界"],
        "composition": ["以一个主要设计逻辑统领比例、细节和留白"],
        "materials": ["只使用具有可信厚度、连接和表面表现的材料"],
        "abstract_allowed": ["把语义嵌入比例、连接、开合、负空间和材料行为"],
        "abstract_excluded": ["禁止中央徽章式对象", "禁止孤立贴图", "禁止牺牲核心功能"],
        "presentation": ["scene", "poster"],
    },
}


# Visible failure cues are deliberately separate from manufacturing notes. A reviewer can
# judge these from a single image and must reject an attractive but unsafe or implausible
# concept instead of merely leaving a recommendation.
CATEGORY_VISUAL_RISK_CHECKS: dict[str, list[str]] = {
    "apparel": [
        "拒绝妨碍关节活动、开合、视野或安全装备连接的结构",
        "拒绝悬空装饰、接缝错位、不可穿入袖口或明显错误的人体比例",
    ],
    "jewelry": [
        "拒绝会勾挂衣物或头发的大开口环、自由尖端、高爪和外凸锐边",
        "拒绝容易翻转的横向重心、无可靠连接的悬浮镶嵌和不可信薄壁",
        "展示必须能判断佩戴尺度、接触面圆滑度和主要连接关系",
    ],
    "bag": [
        "拒绝提手根部无加固、包体无法站立、开口不可用或主仓被装饰侵占",
        "拒绝肩带、拉链、翻盖或底部受力关系在画面中互相冲突",
    ],
    "device_accessory": [
        "拒绝目标设备型号、比例或孔位错误，以及镜头、按键、接口、扬声器或指示灯被遮挡",
        "拒绝保护壳悬浮、壳体穿插设备、转轴或开合失效，以及图案在开孔和接缝处错位",
        "展示必须证明精确装配、必要开孔、真实手持尺度和至少一个关键功能状态",
    ],
    "drinkware": [
        "拒绝杯口、杯盖、密封圈、把手、吸管、螺纹或提环悬浮、缺失或无法使用",
        "拒绝杯体不稳、液体穿模、环绕图案接缝错位或装饰侵入口沿和食品接触区域",
        "展示必须证明真实容量尺度、饮用或开盖关系以及环绕图案连续性",
    ],
    "lighting": [
        "拒绝可直视的裸露发光体、中心过曝热点和明显刺眼的高亮面",
        "拒绝不稳定底座、不安全出线、无散热空间或无支撑的悬浮灯罩",
        "夜间展示必须同时证明柔和照明和真实可用亮度",
    ],
    "home_textile": [
        "拒绝产品数量、正背面、左右片、组件尺寸或图案方向错误",
        "拒绝裁片、拼缝、褶皱、绒向、包边和开口互相冲突或悬浮",
        "展示必须能判断完整展开、真实空间尺度和至少一个关键工艺细节",
    ],
    "pet_accessory": [
        "拒绝勒颈、卡腿、阻碍呼吸进食排泄、牵引结构中断或宠物无法正常使用",
        "拒绝悬垂可吞咽小件、错误宠物尺度、肢体穿插和食品接触区被装饰侵占",
        "展示必须证明正确体型适配、真实使用姿态和关键开合或受力关系",
    ],
    "packaging": [
        "拒绝无法开启、无法取出内容物、折线互穿或运输时无法闭合的结构",
        "拒绝仅有漂亮外壳但没有内容物容积、内托或闭合关系的方案",
    ],
    "wearable_accessory": [
        "拒绝佩戴部件悬浮、左右不对称、连接或开合缺失、人体尺度错误和接触面锐利",
        "拒绝镜片、表冠、表耳、铰链、鼻托、扣具、帽檐或调节结构被装饰破坏",
        "展示必须证明正确佩戴位置、真实尺度、主要连接和至少一个关键操作状态",
    ],
    "footwear": [
        "拒绝鞋底不接地、左右脚结构冲突、弯折区被硬装饰锁死或后跟不稳定",
        "拒绝系带、开口和支撑结构无法完成真实穿脱的方案",
    ],
    "furniture": [
        "拒绝椅桌腿不接地、重心明显倾覆、承重构件中断、连接悬浮或厚度不可信",
        "拒绝人体接触面尖锐、坐靠角度不可用、腿部净空不足或开合部件互相碰撞",
        "展示必须能判断人体尺度、主要连接、落地点和至少一种真实使用姿态",
    ],
    "vehicle_wrap": [
        "拒绝贴膜遮挡车窗、灯具、号牌、摄像头、雷达及其他传感器、充电口、安全标识或关键反光区域",
        "拒绝同一图形在车门拼缝、翼子板、轮拱、保险杠和尾门之间错位、断裂或无施工收边",
        "拒绝改变车型轮廓、车身套件、车轮、灯具或钣金结构来迁就贴膜图形",
        "多视角展示必须是同一车型、同一配色和同一面板映射，不得镜像、漂移或生成多套设计",
    ],
    "vehicle_accessory": [
        "拒绝错误车型、固定点缺失、部件滑移或安装后悬浮",
        "拒绝干涉踏板、气囊、安全带、ISOFIX、视野、传感器、座椅调节或驾驶操作",
        "多视角展示必须是同一车型、同一配置和同一套产品，不得用场景掩盖安装冲突",
    ],
    "sport_equipment": [
        "拒绝改变板型、孔位、钢边、有效刃、桥孔、抓地或防滑结构",
        "拒绝产品悬浮、人体尺度错误、正反面被误作多件产品和图形越过供应商模板",
        "展示必须证明完整表面图形、真实安装或使用状态和关键功能细节",
    ],
    "mobility": [
        "拒绝无可见刹车或锁止、轮组不接地、车架受力中断和明显倾覆风险",
        "拒绝折叠铰链夹手、约束带缺失、座舱无支撑或安全件被装饰遮挡",
        "展示必须证明使用尺度、上下车或乘坐关系以及至少一种关键操作状态",
    ],
    "general": [
        "拒绝明显悬浮、穿插、无法装配、重心不稳或不符合人体尺度的结构",
        "拒绝只靠渲染气氛掩盖核心功能不可见或不可用的方案",
    ],
}


def _clauses(text: str) -> list[str]:
    """Split user language at intent boundaries without needing a dialogue turn."""

    return _unique(
        [
            value.strip(" ，,。；;：:\t\r\n")
            for value in re.split(
                r"[。！？!?；;\n]+|[，,](?=\s*[^，,。.;]{0,8}"
                r"(?:不要|不用|无需|不需要|不得|不能|禁止|避免|别画|不可画|不画成|"
                r"必须|务必|保留|保持|只改|no\s|not\s|without|exclude|do not|don't|"
                r"avoid|must|preserve))",
                text,
            )
        ]
    )


def _contains_any(value: str, markers: tuple[str, ...]) -> bool:
    normalized = value.casefold()
    return any(marker.casefold() in normalized for marker in markers)


def _without_clauses(text: str, excluded: list[str]) -> str:
    """Remove negative clauses before positive motif, colour or material inference."""

    result = text
    for clause in sorted(excluded, key=len, reverse=True):
        result = result.replace(clause, " ")
    return result


def _category_family(spec: DesignSpec) -> str:
    def best_family(source: str) -> str | None:
        normalized = source.casefold()
        matches = [
            (len(term), family)
            for family, profile in CATEGORY_PROFILES.items()
            if family != "general"
            for term in profile["terms"]
            if term.casefold() in normalized
        ]
        return max(matches, key=lambda item: item[0])[1] if matches else None

    explicit_family = best_family(spec.product_type)
    if explicit_family:
        return explicit_family
    source = _without_clauses(spec.original_request, spec.must_avoid).casefold()
    return best_family(source) or "general"


def _product_form(spec: DesignSpec, family: str) -> str:
    source = f"{spec.product_type} {spec.original_request}".casefold()
    if family == "apparel" and explicit_ski_two_piece(source):
        return SKI_TWO_PIECE_FORM
    for label, terms in PRODUCT_FORM_VOCABULARY.items():
        if any(term.casefold() in source for term in terms):
            return label
    return spec.product_type if spec.product_type not in {"产品", "product"} else family


def _product_type(skill_input: CreativeAgentInput) -> str:
    matches = _match(skill_input.text, PRODUCT_VOCABULARY)
    return skill_input.product_type or (matches[0] if matches else "产品")


def _implicit_anchor(text: str, product_type: str) -> str:
    """Name the design job, not the user's entire sentence, when no motif is given."""

    normalized = text.casefold()
    semantic_patterns = (
        r"(?:表达|传达|象征|承载|围绕|关于)\s*([^，,。；;]{2,40}?)(?=(?:的)?(?:项链|吊坠|戒指|耳饰|手链|灯|包|服|鞋|包装|产品)|[，,。；;]|$)",
        r"(?:express|represent|symboli[sz]e|inspired by)\s+(.{2,60}?)"
        r"(?=\s+(?:necklace|ring|lamp|bag|jacket|shoe|product)|[,.;]|$)",
        r"(?:我|我们)?(?:经历过|经历了|记得|想起|怀念)\s*([^，,。；;]{2,50}?)"
        r"(?=[，,。；;]|希望|想要|想把|做成|$)",
    )
    for pattern in semantic_patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE)
        if match:
            semantic_anchor = match.group(1).strip(" 的,，。；;：:")
            if semantic_anchor:
                return semantic_anchor
    qualities: list[str] = []
    if any(token in normalized for token in ("通勤", "上班", "commute", "office")):
        qualities.append("通勤使用")
    if any(
        token in normalized
        for token in ("有设计感", "特别", "独特", "不一样", "design", "distinctive")
    ):
        qualities.append("鲜明设计识别")
    if any(token in normalized for token in ("日常", "每天", "daily", "everyday")):
        qualities.append("日常耐用")
    if any(token in normalized for token in ("定制", "专属", "个性", "custom")):
        qualities.append("专属感")
    return "与".join(_unique(qualities)) or f"{product_type}的清晰设计识别"


def _default_assumptions(product_type: str, motifs: list[str]) -> dict[str, list[str]]:
    if "滑雪" in product_type or product_type == "ski jacket":
        if "老虎" in motifs:
            return {
                "styles": ["高级运动", "克制", "现代东方"],
                "colors": ["哑光黑", "暗金"],
                "materials": ["三层防水织物", "耐候刺绣线"],
                "elements": ["可识别的虎眼与额纹", "抽象虎纹", "山脊线"],
                "placements": ["左胸小面积识别", "后肩横向延展"],
                "scenes": ["高山雪场"],
            }
        return {
            "styles": ["高级运动", "功能主义"],
            "colors": ["炭黑", "冰川灰", "低饱和点色"],
            "materials": ["三层防水织物", "反光细节"],
            "elements": [*(motifs or ["雪道轨迹"]), "功能结构线"],
            "placements": ["肩部", "胸前局部"],
            "scenes": ["高山雪场"],
        }
    if product_type in {"项链", "戒指", "珠宝", "jewelry"}:
        return {
            "styles": ["克制", "现代", "耐久佩戴"],
            "colors": ["暖金", "珍珠白"],
            "materials": ["贵金属", "可验证镶嵌材料"],
            "elements": motifs or ["个人记忆的抽象轨迹"],
            "placements": ["单一视觉焦点", "留白结构"],
            "scenes": ["日常佩戴"],
        }
    if product_type in {"箱包", "包袋", "背包", "通勤包", "bag"}:
        return {
            "styles": ["建筑感", "当代实用", "克制识别"],
            "colors": ["矿物灰褐", "暖灰", "低亮金属色"],
            "materials": ["细纹再生微纤维", "耐磨再生织物", "哑光金属五金"],
            "elements": motifs or ["偏置模块前袋", "连续包边结构", "折叠侧围", "隐藏顶端拉链"],
            "placements": ["包体正面结构区", "侧围与包口连接区"],
            "scenes": ["城市日常通勤"],
        }
    return {
        "styles": ["当代", "克制", "商业可用"],
        "colors": ["主材原色", "低饱和强调色"],
        "materials": ["待模板验证的真实材料"],
        "elements": motifs or ["清晰焦点", "平衡留白"],
        "placements": ["产品主要视觉区域"],
        "scenes": ["干净商品棚拍"],
    }


class InteractionPolicySkill(BaseSkill[CreativeAgentInput, InteractionPolicy]):
    @property
    def name(self) -> str:
        return "interaction_policy"

    async def execute(
        self, skill_input: CreativeAgentInput, context: SkillContext
    ) -> InteractionPolicy:
        del context
        text = skill_input.text.casefold()
        professional = skill_input.session_signals.uses_professional_terms or any(
            term in text for term in PROFESSIONAL_TERMS
        )
        preservation = skill_input.session_signals.requests_preservation or any(
            term in text for term in PRESERVATION_TERMS
        )
        signals: list[str] = []
        if professional or skill_input.profile.design_literacy >= 0.72:
            strategy = CollaborationStrategy.PRECISION_EXECUTION
            signals.append("professional design constraints detected")
            confidence = 0.9
        elif preservation or skill_input.session_signals.prior_revision_count > 0:
            strategy = CollaborationStrategy.RESULT_COLLABORATION
            signals.append("revision or preservation intent detected")
            confidence = 0.86
        else:
            strategy = CollaborationStrategy.AUTO_DELEGATE
            signals.append("default low-friction creation")
            confidence = 0.82
        if (
            skill_input.profile.collaboration_tendency == "delegate"
            and not preservation
            and skill_input.session_signals.prior_revision_count == 0
        ):
            signals.append("profile prefers delegated decisions")
            if strategy is not CollaborationStrategy.PRECISION_EXECUTION:
                strategy = CollaborationStrategy.AUTO_DELEGATE
        return InteractionPolicy(
            strategy=strategy,
            question_budget=0,
            candidate_count=3,
            initial_result_count=1,
            auto_assumption_level=(
                "low" if strategy is CollaborationStrategy.PRECISION_EXECUTION else "high"
            ),
            explanation_level=(
                "detailed" if strategy is CollaborationStrategy.PRECISION_EXECUTION else "brief"
            ),
            max_auto_refine=1,
            confidence=confidence,
            signals=signals,
        )


class IntentSkill(BaseSkill[CreativeAgentInput, IntentAnalysis]):
    @property
    def name(self) -> str:
        return "intent_understanding"

    async def execute(
        self, skill_input: CreativeAgentInput, context: SkillContext
    ) -> IntentAnalysis:
        del context
        title = skill_input.title or skill_input.text.strip().replace("\n", " ")[:60]
        return IntentAnalysis(
            objective=skill_input.text,
            title=title,
            product_type=_product_type(skill_input),
            target_audience=skill_input.target_audience or "由商品模板与用户画像推断",
            constraints=skill_input.constraints,
            reference_urls=skill_input.images,
        )


class NaturalLanguageConstraintSkill(BaseSkill[CreativeAgentInput, ConstraintAnalysis]):
    """Extract hard requirements from ordinary language before any creative expansion."""

    @property
    def name(self) -> str:
        return "natural_language_constraints"

    async def execute(
        self, skill_input: CreativeAgentInput, context: SkillContext
    ) -> ConstraintAnalysis:
        del context
        text_clauses = _clauses(skill_input.text)
        structured_clauses = _unique(skill_input.constraints)
        all_clauses = _unique([*text_clauses, *structured_clauses])
        avoid = [value for value in all_clauses if _contains_any(value, AVOID_MARKERS)]
        mandatory = [
            value
            for value in all_clauses
            if _contains_any(value, MANDATORY_MARKERS) and value not in avoid
        ]
        functional = [value for value in all_clauses if _contains_any(value, FUNCTION_MARKERS)]
        preservation = [value for value in all_clauses if _contains_any(value, PRESERVE_MARKERS)]
        explicit_specs = [
            value
            for value in all_clauses
            if value not in avoid
            and (
                re.search(
                    r"\d+(?:\.\d+)?\s*(?:毫米|厘米|米|克|千克|公斤|升|毫升|寸|英寸|mm|cm|m|g|kg|ml|l\b|inch(?:es)?)",
                    value,
                    flags=re.IGNORECASE,
                )
                or bool(_match(value, COLOR_VOCABULARY))
                or bool(_match(value, MATERIAL_VOCABULARY))
                or _contains_any(
                    value,
                    (
                        "尺寸",
                        "容量",
                        "宽度",
                        "高度",
                        "长度",
                        "厚度",
                        "重量",
                        "配色",
                        "颜色",
                        "拉链",
                        "扣件",
                        "size",
                        "capacity",
                        "width",
                        "height",
                        "length",
                        "weight",
                        "zipper",
                    ),
                )
            )
        ]
        implicit_features = [
            segment.strip()
            for segment in re.split(r"[，,、]", skill_input.text)
            if segment.strip()
            and not _contains_any(segment, AVOID_MARKERS)
            and _contains_any(
                segment,
                (
                    "折叠",
                    "调节",
                    "双向",
                    "开合",
                    "锁止",
                    "安全带",
                    "刹车",
                    "脚刹",
                    "支撑",
                    "承重",
                    "容纳",
                    "收纳",
                    "防水",
                    "耐磨",
                    "fold",
                    "adjust",
                    "lock",
                    "brake",
                    "support",
                    "storage",
                ),
            )
        ]
        # A structured constraint without a negative marker remains a functional/hard
        # requirement. This preserves the existing API while also understanding free text.
        functional = _unique(
            [
                *functional,
                *implicit_features,
                *[value for value in structured_clauses if value not in avoid],
            ]
        )
        return ConstraintAnalysis(
            hard_constraints=_unique(
                [*mandatory, *avoid, *functional, *preservation, *explicit_specs]
            ),
            mandatory_requirements=_unique([*mandatory, *explicit_specs]),
            avoid_requirements=avoid,
            functional_requirements=functional,
            preservation_requirements=preservation,
            sources={
                "free_text": [value for value in all_clauses if value in text_clauses],
                "structured": structured_clauses,
            },
        )


@dataclass(frozen=True, slots=True)
class AdaptiveInterpretationSkillInput:
    creative_input: CreativeAgentInput
    constraints: ConstraintAnalysis


class AdaptiveInterpretationSkill(
    BaseSkill[AdaptiveInterpretationSkillInput, InterpretationPolicy]
):
    """Silently select creative depth without asking the user to choose a mode."""

    _DIRECT_MARKERS = (
        "简单",
        "简洁",
        "基础款",
        "普通",
        "直接",
        "只要",
        "不用发挥",
        "不要发挥",
        "simple",
        "basic",
        "plain",
        "straightforward",
        "just make",
    )
    _DESIGN_MARKERS = (
        "有设计感",
        "特别",
        "独特",
        "主题",
        "定制",
        "专属",
        "灵感",
        "系列",
        "distinctive",
        "designed",
        "custom",
        "theme",
        "signature",
    )
    _STORY_MARKERS = (
        "纪念",
        "回忆",
        "记忆",
        "经历",
        "误解",
        "理解",
        "焦虑",
        "平静",
        "迁居",
        "搬家",
        "受伤",
        "康复",
        "失而复得",
        "失去又找回",
        "重逢",
        "重新连接",
        "陪伴",
        "守护",
        "成长",
        "归属",
        "关系",
        "时间",
        "象征",
        "表达",
        "承载",
        "寓意",
        "故事",
        "情感",
        "memory",
        "memories",
        "memorial",
        "reconnect",
        "reunion",
        "companionship",
        "belonging",
        "symbolize",
        "meaning",
        "story",
    )

    @property
    def name(self) -> str:
        return "adaptive_interpretation_router"

    async def execute(
        self, skill_input: AdaptiveInterpretationSkillInput, context: SkillContext
    ) -> InterpretationPolicy:
        del context
        source = skill_input.creative_input
        base_policy = source.base_brief.interpretation_policy if source.base_brief else None
        if (
            source.revision_instruction
            and source.revision_mode == "lightweight"
            and base_policy is not None
        ):
            return base_policy.model_copy(
                update={
                    "signals": [*base_policy.signals, "preserved from accepted base design"],
                    "rationale": (
                        "A lightweight revision keeps the accepted design's interpretation depth."
                    ),
                },
                deep=True,
            )

        text = source.text.casefold()
        explicit_nonliteral = _contains_any(text, ABSTRACT_REQUIRED_MARKERS)
        direct_requested = _contains_any(text, self._DIRECT_MARKERS)
        design_requested = _contains_any(text, self._DESIGN_MARKERS)
        story_hits = [marker for marker in self._STORY_MARKERS if marker in text]
        stylized_requested = _contains_any(text, STYLIZED_MARKERS)
        relationship_transition = bool(
            re.search(
                r"(?:从|由)\s*[^，,。；;]{1,24}?\s*(?:到|走向|变为|转为)\s*"
                r"[^，,。；;]{1,24}",
                text,
            )
        )
        signals: list[str] = []

        if direct_requested:
            signals.append("explicit simple/direct expression requested")
        if design_requested:
            signals.append("design differentiation requested")
        if story_hits:
            signals.append("narrative or personal meaning detected")
        if explicit_nonliteral:
            signals.append("explicit non-literal translation requested")
        if relationship_transition:
            signals.append("relationship or state transition detected")

        high_concept = explicit_nonliteral and bool(
            story_hits or stylized_requested or relationship_transition
        )
        high_concept = high_concept or (
            len(story_hits) >= 2 and not direct_requested and design_requested
        )
        if high_concept:
            return InterpretationPolicy(
                mode=InterpretationMode.HIGH_CONCEPT,
                advanced_concept_skills_enabled=True,
                confidence=0.92 if explicit_nonliteral else 0.84,
                signals=signals,
                rationale=(
                    "The request combines meaning with non-literal expression, so advanced "
                    "concept translation is enabled silently."
                ),
            )
        if direct_requested or (not design_requested and not story_hits and not stylized_requested):
            return InterpretationPolicy(
                mode=InterpretationMode.DIRECT,
                advanced_concept_skills_enabled=False,
                confidence=0.9 if direct_requested else 0.78,
                signals=signals or ["concrete request with no concept-expansion signal"],
                rationale=(
                    "Follow the explicit product request directly and do not invent a story, "
                    "metaphor or symbolic system."
                ),
            )
        return InterpretationPolicy(
            mode=InterpretationMode.STANDARD,
            advanced_concept_skills_enabled=False,
            confidence=0.84,
            signals=signals or ["normal design development requested"],
            rationale=(
                "Use normal design development while keeping high-concept semantic reasoning off."
            ),
        )


@dataclass(frozen=True, slots=True)
class IntentAnchorSkillInput:
    creative_input: CreativeAgentInput
    constraints: ConstraintAnalysis


class IntentAnchorSkill(BaseSkill[IntentAnchorSkillInput, DesignSpec]):
    @property
    def name(self) -> str:
        return "intent_anchor"

    async def execute(
        self, skill_input: IntentAnchorSkillInput, context: SkillContext
    ) -> DesignSpec:
        del context
        source = skill_input.creative_input
        constraints = skill_input.constraints
        product_type = _product_type(source)
        positive_text = _without_clauses(source.text, constraints.avoid_requirements)
        motifs = _match(positive_text, MOTIF_VOCABULARY)
        assumptions = _default_assumptions(product_type, motifs)
        if source.preferences.styles:
            assumptions["styles"] = source.preferences.styles
        elif source.profile.preferred_styles:
            assumptions["styles"] = source.profile.preferred_styles
        if source.preferences.colors:
            assumptions["colors"] = source.preferences.colors
        elif source.profile.preferred_colors:
            assumptions["colors"] = source.profile.preferred_colors
        if source.preferences.materials:
            assumptions["materials"] = source.preferences.materials
        if source.preferences.elements:
            assumptions["elements"] = _unique([*motifs, *source.preferences.elements])
        if source.preferences.scenes:
            assumptions["scenes"] = source.preferences.scenes

        must_not_lose = _unique([*motifs, *source.preferences.elements]) or [
            _implicit_anchor(source.text, product_type)
        ]
        must_have = _unique([product_type, *must_not_lose, *constraints.mandatory_requirements])
        if "老虎" in motifs:
            must_have = _unique(
                [
                    *must_have,
                    "视觉上可识别的老虎主题刺绣（虎眼、王字额纹或虎脸轮廓至少一项）",
                ]
            )
        must_avoid = constraints.avoid_requirements
        functional = constraints.functional_requirements
        explicit_fields = ["original_request", "product_type"]
        for field_name, values in (
            ("styles", source.preferences.styles),
            ("colors", source.preferences.colors),
            ("materials", source.preferences.materials),
            ("elements", source.preferences.elements),
            ("scenes", source.preferences.scenes),
            ("constraints", constraints.hard_constraints),
        ):
            if values:
                explicit_fields.append(field_name)
        return DesignSpec(
            original_request=source.text,
            product_type=product_type,
            core_intent=f"为{product_type}保留并强化：{', '.join(must_not_lose)}",
            must_have=must_have,
            must_not_lose=must_not_lose,
            must_avoid=must_avoid,
            functional_requirements=functional,
            locked_aspects=[
                "商品品类",
                "核心主题",
                *constraints.preservation_requirements,
                *(["参考图主体"] if source.images else []),
            ],
            assumptions=assumptions,
            assumption_reasons={
                "styles": "根据商品品类、用户表达和历史偏好静默补全",
                "colors": "优先使用显式偏好，否则采用低决策负担的品类方案",
                "elements": "将用户主题转译为可用于产品的视觉语言",
            },
            explicit_fields=explicit_fields,
        )


class ConceptTranslationSkill(BaseSkill[DesignSpec, tuple[DesignSpec, ConceptTranslation]]):
    """Select semantic distance before directing form, material or imagery."""

    @property
    def name(self) -> str:
        return "concept_translation"

    async def execute(
        self, skill_input: DesignSpec, context: SkillContext
    ) -> tuple[DesignSpec, ConceptTranslation]:
        del context
        concepts = _unique(skill_input.must_not_lose)
        abstraction_clauses = _clauses(
            "。".join([skill_input.original_request, *skill_input.must_avoid])
        )
        abstraction_targets = [
            *concepts,
            "主题",
            "寓意",
            "元素",
            "概念",
            "造型",
            "motif",
            "concept",
            "design",
        ]
        high_concept = "high_concept" in skill_input.assumptions.get("interpretation_mode", [])
        strategy: Literal["literal_allowed", "stylized", "abstract_required"]
        if high_concept or any(
            (
                _contains_any(clause, ABSTRACT_REQUIRED_MARKERS)
                and any(target.casefold() in clause.casefold() for target in abstraction_targets)
            )
            or bool(
                re.search(
                    r"不要[^，,。.;]{0,40}(?:直白|具象|做成|画成|描绘成|呈现为)|(?:no|not)\s+literal|non-literal",
                    clause,
                    flags=re.IGNORECASE,
                )
            )
            for clause in abstraction_clauses
        ):
            strategy = "abstract_required"
        elif any(
            marker.casefold() in skill_input.original_request.casefold()
            for marker in STYLIZED_MARKERS
        ):
            strategy = "stylized"
        else:
            strategy = "literal_allowed"

        if strategy == "abstract_required":
            non_object_concepts = [
                concept for concept in concepts if concept not in LITERAL_FORM_RULES
            ]
            concept_literal_forms = _unique(
                [form for concept in concepts for form in LITERAL_FORM_RULES.get(concept, [])]
            )
            allowed_form_language = _unique(
                [
                    form
                    for concept in concepts
                    for form in ABSTRACT_FORM_RULES.get(concept, {}).get("allowed", [])
                ],
                ["不对称开放结构", "不等距间隔与密度变化", "材料和光影的非对象化关系"],
            )
            geometric_exclusions = _unique(
                [
                    form
                    for concept in concepts
                    for form in ABSTRACT_FORM_RULES.get(concept, {}).get("excluded", [])
                ],
                ["禁止完整对象轮廓", "禁止中心对称", "禁止可数具象部件"],
            )
            semantic_anchors = [
                f"{concept}的情感、节奏或感知特征（不得直接具象）" for concept in concepts
            ]
            operations = [
                "先把主题拆成情绪、节奏、密度、方向和触感，再进入产品造型",
                "通过比例、间隔、负空间、结构转折、材质或光影完成至少两次语义转译",
                "不复制主题对象的完整外轮廓、可数部件、文字名称或惯用图标",
            ]
            checks = [
                "第一眼应识别为完整产品而不是主题对象造型",
                "画面中不得出现禁用对象的完整轮廓或直白图标",
                "盲看轮廓时不得直接说出源概念对象；简化或几何化的对象仍算具象",
                "即使移除说明文字，设计仍有统一的节奏、比例和材质逻辑",
            ]
            rationale = "用户要求保留寓意但降低具象程度，因此以语义特征而非对象轮廓作为硬锚点。"
        elif strategy == "stylized":
            allowed_form_language = ["提炼后的一到两个识别关系", "服从产品结构的统一线宽与密度"]
            geometric_exclusions = ["禁止通用贴图感", "禁止主题压过产品结构"]
            semantic_anchors = [f"经提炼的{concept}识别特征" for concept in concepts]
            operations = [
                "只保留一到两个最有辨识度的关系并统一线宽、圆角和密度",
                "让主题服从产品结构、使用方式和材料边界",
            ]
            checks = ["主题可被识别但不呈现为通用贴图", "主题不得压过产品的品类和功能结构"]
            rationale = "用户倾向克制或符号化表达，允许识别但要求完成设计提炼。"
        else:
            allowed_form_language = ["清晰但经过产品化处理的主题特征"]
            geometric_exclusions = ["禁止与产品结构无关的装饰贴图"]
            semantic_anchors = concepts
            operations = [
                "保留主题最关键的可识别特征",
                "用产品结构、位置和工艺控制主题层级",
            ]
            checks = ["核心主题在像素中可见", "主题与产品结构和材料一致"]
            rationale = "用户没有禁止具象表达，优先保证主题可识别和产品完成度。"

        translation = ConceptTranslation(
            strategy=strategy,
            source_concepts=concepts,
            semantic_anchors=semantic_anchors,
            render_anchors=(
                [
                    "把私密源概念仅编码为节奏、比例、间隔、负空间、材料和光影关系",
                    "表达个人记忆与长期使用价值，但不要出现可命名的源对象",
                    *[
                        f"保留非对象语义“{concept}”，用分离、趋近、衔接、重复或密度变化等产品关系表达"
                        for concept in non_object_concepts
                    ],
                ]
                if strategy == "abstract_required"
                else semantic_anchors
            ),
            allowed_form_language=allowed_form_language,
            geometric_exclusions=geometric_exclusions,
            forbidden_literal_forms=(
                _unique(
                    [
                        *skill_input.must_avoid,
                        *concept_literal_forms,
                        "主题对象的完整轮廓、可数具象部件、文字名称或惯用图标",
                    ]
                )
                if strategy == "abstract_required"
                else skill_input.must_avoid
            ),
            design_operations=operations,
            validation_checks=checks,
            rationale=rationale,
        )
        assumptions = {**skill_input.assumptions}
        assumptions["semantic_anchors"] = semantic_anchors
        updated = skill_input.model_copy(
            update={
                "assumptions": assumptions,
                "assumption_reasons": {
                    **skill_input.assumption_reasons,
                    "semantic_anchors": rationale,
                },
            },
            deep=True,
        )
        return updated, translation


class CategoryCapabilitySkill(BaseSkill[DesignSpec, tuple[DesignSpec, CategoryCapability]]):
    """Attach category defaults silently so vague users still receive plausible products."""

    def __init__(self, specialist_registry: CategorySpecialistRegistry | None = None) -> None:
        self._specialists = specialist_registry or build_category_specialist_registry()

    @property
    def name(self) -> str:
        return "category_capability"

    async def execute(
        self, skill_input: DesignSpec, context: SkillContext
    ) -> tuple[DesignSpec, CategoryCapability]:
        family = _category_family(skill_input)
        profile = CATEGORY_PROFILES[family]
        product_form = _product_form(skill_input, family)
        capability = CategoryCapability(
            family=family,
            product_form=product_form,
            specialist_skill_id=(
                "category.general.fallback" if family == "general" else f"category.{family}.base"
            ),
            subcategory=product_form,
            specialist_confidence=0.35 if family == "general" else 0.72,
            functional_defaults=profile["functional"],
            manufacturability_checks=profile["manufacturing"],
            composition_guidance=profile["composition"],
            material_guidance=profile["materials"],
            abstract_form_guidance=profile["abstract_allowed"],
            abstract_form_exclusions=profile["abstract_excluded"],
            visual_risk_checks=CATEGORY_VISUAL_RISK_CHECKS[family],
            presentation_preferences=profile["presentation"],
        )
        category_text = f"{skill_input.product_type} {skill_input.original_request}".casefold()
        capability = await self._specialists.apply(
            CategorySpecialistInput(category_text, capability), context
        )
        avoid_text = " ".join(skill_input.must_avoid).casefold()
        excludes_stones = family == "jewelry" and _contains_any(
            avoid_text,
            ("不要宝石", "无宝石", "不要钻", "no gemstone", "without stone"),
        )
        if excludes_stones:
            capability = capability.model_copy(
                update={
                    "functional_defaults": [
                        "保持安全佩戴、合理厚度与舒适接触面",
                        "连接、开合和表面结构应可制造并耐久",
                    ],
                    "manufacturability_checks": [
                        "核对最小壁厚、链节、连接受力与素面完整性",
                        "避免易勾挂尖角与不可清洁死角",
                    ],
                    "material_guidance": ["贵金属与表面工艺需呈现真实尺度和光学特性"],
                },
                deep=True,
            )
        assumptions = {
            **skill_input.assumptions,
            "category_family": [family],
            "category_specialist": [capability.specialist_skill_id or "category.general.fallback"],
        }
        updated = skill_input.model_copy(
            update={
                "functional_requirements": _unique(
                    [
                        *skill_input.functional_requirements,
                        *capability.functional_defaults,
                    ]
                ),
                "assumptions": assumptions,
                "assumption_reasons": {
                    **skill_input.assumption_reasons,
                    "category_family": "根据产品品类静默补全功能、制造和展示验证规则",
                    "category_specialist": (
                        "由细分品类路由器选择可审计的专业Skill，未命中时明确使用通用兜底"
                    ),
                },
            },
            deep=True,
        )
        return updated, capability


@dataclass(frozen=True, slots=True)
class ConceptGraphSkillInput:
    design_spec: DesignSpec
    interpretation_policy: InterpretationPolicy


class ConceptGraphSkill(BaseSkill[ConceptGraphSkillInput, ConceptGraph]):
    """Decompose narrative meaning only for requests routed to high concept."""

    @property
    def name(self) -> str:
        return "high_concept_graph"

    async def execute(
        self, skill_input: ConceptGraphSkillInput, context: SkillContext
    ) -> ConceptGraph:
        del context
        policy = skill_input.interpretation_policy
        if not policy.advanced_concept_skills_enabled:
            return ConceptGraph(enabled=False)

        spec = skill_input.design_spec
        text = " ".join([spec.original_request, *spec.must_not_lose]).casefold()
        if any(marker in text for marker in ("杂乱", "混乱", "嘈杂", "clutter", "chaos")) and any(
            marker in text for marker in ("清晰", "澄明", "有序", "clarity", "clear")
        ):
            sequence = ["杂乱与高密度", "节奏开始分离", "线距逐步舒展", "清晰与留白"]
        elif any(
            marker in text for marker in ("误解", "分歧", "冲突", "misunderstanding")
        ) and any(
            marker in text for marker in ("理解", "和解", "understanding", "reconcile")
        ):
            sequence = ["误解与分歧", "保持距离", "逐步倾听", "理解与和解"]
        elif any(marker in text for marker in ("焦虑", "不安", "混乱", "anxiety")) and any(
            marker in text for marker in ("平静", "安定", "治愈", "calm", "healing")
        ):
            sequence = ["焦虑与高密度", "节奏放缓", "空间释放", "平静与稳定"]
        elif any(marker in text for marker in ("迁居", "搬家", "漂泊", "relocation")) and any(
            marker in text for marker in ("归属", "家园", "belonging", "home")
        ):
            sequence = ["离开原点", "跨越变化", "找到回应", "建立归属"]
        elif any(marker in text for marker in ("受伤", "康复", "重新行走", "injury", "recovery")):
            sequence = ["行动受限", "恢复支撑", "重新迈步", "持续成长"]
        elif any(
            marker in text
            for marker in (
                "失而复得",
                "失去又找回",
                "重逢",
                "重新连接",
                "reconnect",
                "reunion",
            )
        ):
            sequence = ["分离", "距离变化", "逐步趋近", "重新连接"]
        elif any(marker in text for marker in ("成长", "共同成长", "growth")):
            sequence = ["起点", "扩展", "相互支撑", "共同成长"]
        elif any(marker in text for marker in ("守护", "庇护", "guardian", "safeguard")):
            sequence = ["靠近", "环绕", "保留自由", "稳定守护"]
        elif any(marker in text for marker in ("回忆", "纪念", "时间", "memory", "memorial")):
            sequence = ["片段出现", "时间累积", "重复回响", "长期陪伴"]
        else:
            sequence = ["起点", "关系变化", "彼此回应", "形成结果"]

        emotional_tone = ["克制", "私人化", "耐久"]
        if any(marker in text for marker in ("平静", "治愈", "calm", "healing")):
            emotional_tone = ["安静", "舒缓", "逐渐稳定"]
        elif any(marker in text for marker in ("力量", "勇气", "power", "courage")):
            emotional_tone = ["坚定", "有张力", "克制力量"]

        return ConceptGraph(
            enabled=True,
            theme=spec.original_request,
            relationship_sequence=sequence,
            emotional_tone=emotional_tone,
            design_dimensions=["距离", "密度", "连续性", "方向", "材料过渡", "使用顺序"],
            prohibited_shortcuts=_unique(
                [
                    *spec.must_avoid,
                    "爱心或无穷符号等通用情感图标",
                    "直接文字说明或主题对象轮廓",
                    "与产品结构无关的中央徽章",
                ]
            ),
        )


@dataclass(frozen=True, slots=True)
class SemanticProductMappingSkillInput:
    concept_graph: ConceptGraph
    category_capability: CategoryCapability
    interpretation_policy: InterpretationPolicy


class SemanticProductMappingSkill(
    BaseSkill[SemanticProductMappingSkillInput, SemanticProductMapping]
):
    """Convert concept relationships into category-native, visibly auditable evidence."""

    _CATEGORY_OPERATIONS: dict[str, tuple[list[str], list[str], list[str]]] = {
        "bag": (
            ["不等宽包体分区", "由疏到密的接缝间隔", "在提手受力根部汇合的连续包边"],
            ["从哑光到微光泽的渐进表面", "触摸区域形成细微纹理密度变化"],
            ["开合路径由两侧分离并在主入口衔接", "取物顺序从外部快取过渡到受保护主仓"],
        ),
        "jewelry": (
            ["沿连续链路设置不等距节点", "两段不同密度结构逐步接近", "以低轮廓连接完成闭合"],
            ["金属表面由雾面渐变为柔和抛光", "微小镶嵌密度从疏到密但不形成图标"],
            ["佩戴视角从分离细节移动到连接节点", "连接和开合保持安全耐久"],
        ),
        "apparel": (
            ["版型分区由分离走向衔接", "接缝间距沿身体运动方向渐变", "绗缝或包边形成连续路径"],
            ["面料光泽或纹理密度逐段过渡", "高活动区保持材料性能连续"],
            ["穿着运动时多段结构产生连续视觉关系", "开合路径不被概念装饰打断"],
        ),
        "device_accessory": (
            [
                "面板分区绕开镜头与接口形成连续关系",
                "边缘包覆从保护角向主要触摸区渐进",
                "转轴、开孔与表面结构共同完成节奏",
            ],
            ["表面粗糙度从防滑区向展示面渐变", "软硬材料在真实保护边界完成过渡"],
            ["装入、开合、充电或取用顺序呈现关系变化", "所有设备操作保持清晰可用"],
        ),
        "drinkware": (
            [
                "环绕分区沿杯体锥度连续收束",
                "把手或握持区两侧的节奏逐步衔接",
                "杯体与杯盖通过比例和边界形成回应",
            ],
            ["釉面、金属或涂层光泽沿环绕方向渐变", "握持区以细微纹理变化建立触觉层次"],
            ["开盖、饮用和携带顺序呈现关系变化", "密封与清洁路径不被概念表达打断"],
        ),
        "lighting": (
            ["分离体量通过受控光路建立联系", "遮蔽深度逐步变化", "漫射层形成连续光带"],
            ["透明度与粗糙度逐层过渡", "光强从分散到稳定汇合"],
            ["点亮顺序由局部回应扩展为完整照明", "交互不依赖文字解释"],
        ),
        "home_textile": (
            [
                "拼片、绗缝或褶皱间距由疏到密",
                "成套组件的边界逐步形成呼应",
                "展开图案在使用状态连续收束",
            ],
            ["织纹密度、绒向或光泽沿使用路径渐变", "包边与主体材料形成柔和层次"],
            ["展开、铺设、折叠或开合顺序呈现关系变化", "清洁和拆洗路径保持清晰"],
        ),
        "pet_accessory": (
            [
                "版型、织带或边界沿宠物动作路径连续变化",
                "受力区与舒适区形成渐进结构",
                "开合节点完成安全闭合",
            ],
            ["接触区由柔软到耐磨形成材料过渡", "反光、纹理或绗缝密度沿安全路径变化"],
            ["穿戴、进食、休息或牵引顺序呈现关系变化", "宠物动作与安全反馈始终清晰"],
        ),
        "packaging": (
            ["折线和内托从分离层级逐步衔接", "窗口与负空间按顺序收拢", "闭合后形成完整结构"],
            ["纸材纹理与光泽随层级渐变", "内外材料触感形成可辨转折"],
            ["开盒顺序呈现分离、接近和重连", "取出与复位路径清晰"],
        ),
        "wearable_accessory": (
            [
                "表面分区沿佩戴曲率逐步衔接",
                "连接、铰链或调节节点形成连续节奏",
                "正侧面边界通过低轮廓结构完成回应",
            ],
            ["皮肤接触区由柔和到耐磨渐进变化", "金属、板材或织物光泽沿佩戴方向过渡"],
            ["佩戴、开合、调节或折叠顺序呈现关系变化", "视野、可读和舒适反馈始终清晰"],
        ),
        "footwear": (
            ["鞋底分区从断开节奏过渡到连续支撑", "鞋面拼接逐步趋近", "系带路径形成结构连接"],
            ["支撑材料硬度和纹理逐区过渡", "弯折区保持真实材料响应"],
            ["穿脱与收紧顺序强化逐步连接", "概念表达不破坏步态功能"],
        ),
        "furniture": (
            [
                "支撑构件由分离节奏汇入主承重路径",
                "构件截面与间距逐步变化",
                "负空间在人体接触区形成稳定回应",
            ],
            ["木纹、粗糙度或光泽沿受力关系渐变", "连接节点以真实材料边界完成转折"],
            ["接近、坐靠或取放顺序呈现关系变化", "最终使用状态保持稳定与舒适"],
        ),
        "vehicle_wrap": (
            [
                "图形路径沿腰线从分离区段逐步汇合",
                "车门与翼子板分区形成有序密度变化",
                "前后体量通过轮拱和车身主曲面连续衔接",
            ],
            [
                "膜面光泽、珠光或反射率沿车身曲率渐进变化",
                "主次颜色在真实钣金分界完成转折",
            ],
            [
                "观看路径从前四分之三延伸到侧面并在车尾完成回应",
                "开门、充电、照明和传感功能不被概念表达打断",
            ],
        ),
        "vehicle_accessory": (
            [
                "成套部件沿座舱分区形成连续节奏",
                "包边与固定点围绕真实车型轮廓逐步衔接",
                "安全组件周围通过留白完成结构回应",
            ],
            ["耐磨与触摸区域以纹理变化区分", "材料光泽沿座舱主次区域渐进变化"],
            ["安装、固定、调节或收纳顺序呈现关系变化", "驾驶安全功能始终清晰可用"],
        ),
        "sport_equipment": (
            [
                "图形密度沿真实运动方向渐进变化",
                "正反表面通过头尾或边界形成回应",
                "孔位、边刃和防滑区通过留白完成节奏",
            ],
            ["表面粗糙度或光泽沿运动区域渐变", "耐磨和触摸区域以真实材料边界转折"],
            ["安装、持握、滑行或训练顺序呈现关系变化", "关键抓地、连接和安全反馈不被打断"],
        ),
        "mobility": (
            [
                "车架杆件从分离支路汇入主承重路径",
                "轮组与主体间距建立渐变节奏",
                "转向、承重或传动节点完成结构重连",
            ],
            ["承重和触摸区域以材料变化区分", "反光细节沿安全路径连续布置"],
            ["转向、制动与推进形成可读顺序", "关键安全反馈始终清晰"],
        ),
        "general": (
            ["部件间距由疏到密", "两条结构路径逐步趋近", "连续边界完成连接"],
            ["表面纹理与光泽形成渐进变化", "材料交界承担关系转折"],
            ["使用顺序呈现关系变化", "最终状态形成稳定整体"],
        ),
    }
    _SUBCATEGORY_OPERATIONS: dict[str, tuple[list[str], list[str], list[str]]] = {
        "phone_case": (
            [
                "在完整连续背板上让线距或色块密度绕开镜头岛并沿壳体长向渐变",
                "用留白把镜头岛、握持区和底部接口组织成同一视觉节奏",
                "所有差异只发生在表面图形与可见质感，不改变常规全包覆壳体结构",
            ],
            [
                "雾面、微光泽或颜色浓度在完整背板上受控过渡",
                "表面细节保持平面或极浅，不形成镂空、骨架、悬浮件或另一种壳体",
            ],
            [
                "视线从镜头岛附近的密集节奏沿完整背板移动到舒展留白",
                "装入、握持、按键和充电始终保持常规手机壳的清晰使用逻辑",
            ],
        ),
        "earbud_case": (
            [
                "在上盖与下壳外表面分别安排由密到疏的非周期线距，并在分件线两侧保留平整留白",
                "用指示灯周围的负空间和上下盖方向呼应建立一个完整视觉句子",
                "所有差异只发生在保护壳外表面，不改变原充电盒、内腔、耳机或开合结构",
            ],
            [
                "深浅、光泽或线条浓度沿小体量外壳柔和过渡",
                "表面细节保持平面或极浅且圆滑，不形成波浪雕塑、高起伏或满版凸脊",
            ],
            [
                "闭合时由密到疏的节奏完整可读，打开后上下分件仍保持同一方向关系",
                "开盖、取耳机、查看指示灯、操作按键和充电的路径全部保持清晰",
            ],
        ),
    }

    @property
    def name(self) -> str:
        return "semantic_product_mapping"

    async def execute(
        self, skill_input: SemanticProductMappingSkillInput, context: SkillContext
    ) -> SemanticProductMapping:
        del context
        graph = skill_input.concept_graph
        capability = skill_input.category_capability
        if (
            not skill_input.interpretation_policy.advanced_concept_skills_enabled
            or not graph.enabled
        ):
            return SemanticProductMapping(enabled=False, family=capability.family)

        structural, material, interaction = self._SUBCATEGORY_OPERATIONS.get(
            capability.subcategory or "",
            self._CATEGORY_OPERATIONS.get(
                capability.family, self._CATEGORY_OPERATIONS["general"]
            ),
        )
        all_operations = [*structural, *material, *interaction]
        evidence = [
            SemanticEvidence(
                semantic_unit=unit,
                product_expression=all_operations[index % len(all_operations)],
                visible_evidence=(
                    f"在成品上可直接看到“{unit}”对应的距离、密度、连续性或材料变化，"
                    "而非依赖说明文字。"
                ),
                validation_check=(
                    f"遮住文案后，检查第{index + 1}段关系是否仍能从产品结构中被指出。"
                ),
            )
            for index, unit in enumerate(graph.relationship_sequence)
        ]
        return SemanticProductMapping(
            enabled=True,
            family=capability.family,
            structural_operations=structural,
            material_operations=material,
            interaction_operations=interaction,
            evidence=evidence,
        )


@dataclass(frozen=True, slots=True)
class StyleAnalysisSkillInput:
    creative_input: CreativeAgentInput
    design_spec: DesignSpec
    interpretation_policy: InterpretationPolicy


class StyleAnalysisSkill(BaseSkill[StyleAnalysisSkillInput, StyleAnalysis]):
    @property
    def name(self) -> str:
        return "auto_brief"

    async def execute(
        self, skill_input: StyleAnalysisSkillInput, context: SkillContext
    ) -> StyleAnalysis:
        del context
        source = skill_input.creative_input
        spec = skill_input.design_spec
        positive_text = _without_clauses(source.text, spec.must_avoid)
        inferred_styles = _match(positive_text, STYLE_VOCABULARY)
        inferred_colors = _match(positive_text, COLOR_VOCABULARY)
        inferred_materials = _match(positive_text, MATERIAL_VOCABULARY)
        inferred_motifs = _match(positive_text, MOTIF_VOCABULARY)
        profile_styles = source.profile.preferred_styles if not source.preferences.styles else []
        profile_colors = source.profile.preferred_colors if not source.preferences.colors else []
        styles = [*source.preferences.styles, *profile_styles, *inferred_styles]
        colors = source.preferences.colors or inferred_colors or profile_colors
        materials = [*source.preferences.materials, *inferred_materials]
        avoid_text = " ".join(spec.must_avoid).casefold()
        if _contains_any(
            avoid_text,
            ("不要宝石", "无宝石", "不要钻", "no gemstone", "without stone"),
        ):
            materials = [
                value
                for value in (materials or spec.assumptions.get("materials", []))
                if not _contains_any(value.casefold(), ("宝石", "钻", "镶嵌", "gem", "stone"))
            ]
        direct_elements = _unique([*inferred_motifs, *source.preferences.elements])
        design_elements = (
            direct_elements or ["克制的品类原生细节"]
            if skill_input.interpretation_policy.mode is InterpretationMode.DIRECT
            else _unique(
                [
                    *spec.must_not_lose,
                    *source.preferences.elements,
                    *spec.assumptions.get("elements", []),
                ]
            )
        )
        return StyleAnalysis(
            style_keywords=_unique(styles or spec.assumptions.get("styles", []), ["contemporary"]),
            color_palette=_unique(
                colors or spec.assumptions.get("colors", []),
                ["primary material color", "low-saturation accent"],
            ),
            materials=_unique(
                materials or spec.assumptions.get("materials", []),
                ["material to be validated"],
            ),
            design_elements=design_elements,
            scenes=_unique(
                [*source.preferences.scenes, *spec.assumptions.get("scenes", [])],
                ["干净商品棚拍"],
            ),
        )


@dataclass(frozen=True, slots=True)
class CreativeDirectorSkillInput:
    design_spec: DesignSpec
    style: StyleAnalysis
    concept_translation: ConceptTranslation
    category_capability: CategoryCapability
    interpretation_policy: InterpretationPolicy
    concept_graph: ConceptGraph
    semantic_mapping: SemanticProductMapping
    creative_expression_policy: CreativeExpressionPolicy
    creative_mechanism_plan: CreativeMechanismPlan


class CreativeDirectorSkill(BaseSkill[CreativeDirectorSkillInput, list[DesignDirection]]):
    @property
    def name(self) -> str:
        return "creative_director"

    def _apply_creative_mechanisms(
        self,
        directions: list[DesignDirection],
        skill_input: CreativeDirectorSkillInput,
    ) -> list[DesignDirection]:
        plan = skill_input.creative_mechanism_plan
        if not plan.enabled:
            return directions
        mechanism_names = "、".join(item.value for item in plan.mechanisms)
        mechanism_rule = (
            f"启用受控创意机制：{mechanism_names}；只允许 {plan.change_depth.value} 深度变化，"
            "必须保留产品核心身份、功能与受保护区域。"
        )
        evidence = "；".join(plan.product_native_evidence)
        revised: list[DesignDirection] = []
        for direction in directions:
            design_moves = [
                move
                for move in direction.design_moves
                if move != "不增加隐喻、故事或象征系统"
            ]
            if skill_input.interpretation_policy.mode is InterpretationMode.DIRECT:
                design_moves.append("只执行用户明确要求的创意机制，不额外编造私人叙事")
            revised.append(
                direction.model_copy(
                    update={
                        "summary": f"{direction.summary} {mechanism_rule}",
                        "concept": f"{direction.concept} {mechanism_rule}",
                        "composition": f"{direction.composition}；产品原生证据：{evidence}",
                        "visual_language": _unique(
                            [*direction.visual_language, *[item.value for item in plan.mechanisms]]
                        ),
                        "design_moves": _unique([*design_moves, *plan.design_operations]),
                    },
                    deep=True,
                )
            )
        return revised

    def _direct_direction(self, skill_input: CreativeDirectorSkillInput) -> list[DesignDirection]:
        spec = skill_input.design_spec
        style = skill_input.style
        capability = skill_input.category_capability
        explicit_anchors = [value for value in spec.must_not_lose if "清晰设计识别" not in value]
        explicit_language = _unique(
            [*explicit_anchors, *style.design_elements],
            ["用户明确要求的产品特征"],
        )
        return [
            DesignDirection(
                direction_id="direct-faithful-expression",
                title="直接呈现",
                summary="忠实完成用户明确提出的产品、风格和功能，不额外编造故事或象征。",
                concept=(
                    "以明确需求为唯一创意边界；保留品类功能和材料真实性，"
                    "只做形成完整产品所必需的设计补全。"
                ),
                composition=(
                    f"{capability.composition_guidance[0]}；主体清晰完整，"
                    "显式要求优先，未要求区域保持简洁。"
                ),
                mood="清晰、自然、完成度高",
                visual_language=explicit_language,
                palette=style.color_palette,
                materials=style.materials,
                placements=spec.assumptions.get("placements", ["产品主要可见区域"]),
                design_moves=[
                    "忠实执行显式要求",
                    "不增加隐喻、故事或象征系统",
                    "仅补全品类功能、比例与真实材料细节",
                ],
                manufacturing_notes=capability.manufacturability_checks,
                recommended=True,
            )
        ]

    def _high_concept_directions(
        self, skill_input: CreativeDirectorSkillInput
    ) -> list[DesignDirection]:
        style = skill_input.style
        capability = skill_input.category_capability
        graph = skill_input.concept_graph
        mapping = skill_input.semantic_mapping
        sequence = " → ".join(graph.relationship_sequence)
        placements = skill_input.design_spec.assumptions.get(
            "placements", ["产品主要可见结构", "材料交界", "使用接触区域"]
        )
        material_evidence = [
            SemanticEvidence(
                semantic_unit=unit,
                product_expression=mapping.material_operations[
                    index % len(mapping.material_operations)
                ],
                visible_evidence=f"通过可见且可触的材料状态变化表达“{unit}”。",
                validation_check=f"遮住文案后，检查第{index + 1}段材料变化是否仍可指出。",
            )
            for index, unit in enumerate(graph.relationship_sequence)
        ]
        interaction_evidence = [
            SemanticEvidence(
                semantic_unit=unit,
                product_expression=mapping.interaction_operations[
                    index % len(mapping.interaction_operations)
                ],
                visible_evidence=f"通过真实使用或开合顺序表达“{unit}”。",
                validation_check=f"实际操作产品时，检查第{index + 1}段关系是否发生。",
            )
            for index, unit in enumerate(graph.relationship_sequence)
        ]
        return [
            DesignDirection(
                direction_id="semantic-structure",
                title="关系结构",
                summary="把叙事关系转成可见的部件距离、密度和连续性变化。",
                concept=(
                    f"以“{sequence}”作为结构顺序，不画源概念对象，也不依赖文字解释；"
                    "每一段意义都必须在产品本体上找到对应结构证据。"
                ),
                composition=(
                    f"{capability.composition_guidance[0]}；"
                    f"结构依次执行：{'；'.join(mapping.structural_operations)}。"
                ),
                mood="、".join(graph.emotional_tone),
                visual_language=["关系型结构", "不等距节奏", "连续性变化"],
                palette=style.color_palette,
                materials=style.materials,
                placements=placements,
                design_moves=mapping.structural_operations,
                manufacturing_notes=capability.manufacturability_checks,
                semantic_evidence_map=mapping.evidence,
                recommended=True,
            ),
            DesignDirection(
                direction_id="semantic-material",
                title="材料转场",
                summary="用触感、反射和材质渐变承载关系变化，保持产品结构克制。",
                concept=(
                    f"保留“{sequence}”的先后关系，以材料状态变化替代对象造型；"
                    "近看和触摸时仍能感知完整叙事。"
                ),
                composition=(
                    f"{capability.composition_guidance[-1]}；"
                    f"材料依次执行：{'；'.join(mapping.material_operations)}。"
                ),
                mood="细腻、安静、耐久",
                visual_language=["材料渐变", "触感密度", "克制反射"],
                palette=style.color_palette[::-1],
                materials=style.materials,
                placements=placements,
                design_moves=mapping.material_operations,
                manufacturing_notes=capability.manufacturability_checks,
                semantic_evidence_map=material_evidence,
            ),
            DesignDirection(
                direction_id="semantic-interaction",
                title="使用叙事",
                summary="让开合、佩戴或操作顺序自然呈现关系变化，而不是增加装饰图案。",
                concept=(f"把“{sequence}”嵌入使用过程；静止时是完整产品，操作时关系逐步显现。"),
                composition=(
                    f"{capability.composition_guidance[0]}；"
                    f"交互依次执行：{'；'.join(mapping.interaction_operations)}。"
                ),
                mood="自然、可发现、具有私人意义",
                visual_language=["使用顺序", "部件回应", "隐藏关系"],
                palette=style.color_palette,
                materials=style.materials,
                placements=placements,
                design_moves=mapping.interaction_operations,
                manufacturing_notes=capability.manufacturability_checks,
                semantic_evidence_map=interaction_evidence,
            ),
        ]

    def _tiger_ski_directions(
        self, skill_input: CreativeDirectorSkillInput
    ) -> list[DesignDirection]:
        style = skill_input.style
        return [
            DesignDirection(
                direction_id="ridge-guardian",
                title="山脊守护",
                summary="以可识别的虎眼和额纹为核心，用山脊线承接虎背节奏，保持克制而不丢失老虎主题。",
                concept="老虎必须在第一眼可识别；用虎眼、王字额纹和局部虎脸轮廓建立主题，再以山脊线表达守护，不能只画山峰。",
                composition="85%哑光黑留白；左胸极小虎眼呼应；后肩以可识别虎眼与额纹为主图并向山脊线过渡；避开拉链与拼缝。",
                mood="克制、高级、现代东方运动",
                visual_language=["可识别虎眼与王字额纹", "抽象虎纹", "山脊线", "低密度金线"],
                palette=["哑光黑", "深灰", "暗金"],
                materials=style.materials,
                placements=["左胸小面积", "后肩横向"],
                design_moves=[
                    "保留专业滑雪结构",
                    "保证老虎主题清晰可识别",
                    "控制刺绣面积",
                    "用留白突出识别",
                ],
                manufacturing_notes=["刺绣避开防水主拉链和压胶线", "优先使用可拆刺绣章或密封背衬"],
                recommended=True,
            ),
            DesignDirection(
                direction_id="snow-trace",
                title="雪痕潜行",
                summary="从虎爪行动轨迹提取斜向结构线，形成更科技、更轻快的雪场形象。",
                concept="把老虎的速度转译成雪面抓地轨迹，而不是直接绘制动物图形。",
                composition="肩袖形成前进方向；胸前保持干净；反光细线沿功能分割展开。",
                mood="速度、隐蔽、科技运动",
                visual_language=["抽象虎爪轨迹", "斜向结构线", "低亮反光"],
                palette=["炭黑", "石墨灰", "冷金"],
                materials=style.materials,
                placements=["肩袖结构线", "后背上部"],
                design_moves=["图案结构化", "增强夜间识别", "避免装饰贴图感"],
                manufacturing_notes=["反光材料不得影响面料伸展", "结构线不跨越高活动拼接"],
            ),
            DesignDirection(
                direction_id="eastern-talisman",
                title="东方虎符",
                summary="将虎纹与符印几何结合，形成具有收藏感的现代东方标识。",
                concept="以几何虎符表达守护，把传统意象压缩成可生产的模块化纹样。",
                composition="后肩集中主图；左胸使用极小呼应符号；其他区域保持纯净。",
                mood="东方、力量、收藏感",
                visual_language=["几何虎符", "断续虎纹", "印章比例"],
                palette=["深墨蓝", "香槟金", "黑色"],
                materials=style.materials,
                placements=["后肩集中图案", "左胸微型符号"],
                design_moves=["符号模块化", "控制金色比例", "建立前后呼应"],
                manufacturing_notes=["限制刺绣色数", "确保最小线宽满足刺绣工艺"],
            ),
        ]

    def _league_ski_directions(
        self, skill_input: CreativeDirectorSkillInput
    ) -> list[DesignDirection]:
        """Translate a recognizable game-world theme without copying protected artwork."""

        style = skill_input.style
        return [
            DesignDirection(
                direction_id="rift-dual-domain",
                title="峡谷双域",
                summary=(
                    "把峡谷双阵营的能量对峙转译成一套专业滑雪服的结构分区，"
                    "以原创地貌线和能量轨迹建立主题辨识。"
                ),
                concept=(
                    "不复制官方Logo、角色、装备或技能图标；提取峡谷地貌、双域对峙、"
                    "奥术能量与金色符文秩序，形成原创电竞幻想视觉。"
                ),
                composition=(
                    "同一套带帽滑雪夹克与背带滑雪裤的正、背面完整设计板；"
                    "夹克以深夜蓝为主，冷蓝能量从一侧肩袖斜穿躯干，紫红能量在另一侧克制回应，"
                    "后背用抽象峡谷河道与金色符文中轴形成主识别；滑雪裤延续双域分割和膝部护甲拼接。"
                ),
                mood="史诗、竞技、冷峻、高级雪场运动",
                visual_language=[
                    "原创峡谷俯视地貌线",
                    "冷蓝与紫红双域能量",
                    "抽象金色符文线路",
                    "雪服护甲式功能拼接",
                ],
                palette=["深夜蓝黑", "冰川蓝", "低饱和紫红", "克制古金"],
                materials=style.materials,
                placements=["夹克肩袖与躯干结构区", "夹克后背中轴", "滑雪裤膝部与侧缝"],
                design_moves=[
                    "将世界观转译为原创结构语言",
                    "夹克与滑雪裤形成同一设计系统",
                    "通过不对称能量流建立速度感",
                    "保留专业滑雪功能和活动余量",
                ],
                manufacturing_notes=[
                    "能量线路优先使用反光热转印并避开压胶主缝",
                    "金色符文控制在线宽可生产范围内",
                    "膝部拼接不得限制屈伸，裤脚保留雪靴兼容结构",
                ],
                recommended=True,
            ),
            DesignDirection(
                direction_id="arcane-snow-armor",
                title="奥术雪甲",
                summary="用晶体能量与模块护甲几何塑造更未来、更硬朗的竞技滑雪套装。",
                concept=(
                    "把奥术能源的冷光感转译为面料光泽与模块拼接，"
                    "不出现任何可直接对应官方内容的标志或人物。"
                ),
                composition=(
                    "夹克胸肩形成晶体切面式拼接，裤装以纵向护甲模块拉长比例；"
                    "背部保留一处原创六边能量核心，其余区域保持干净。"
                ),
                mood="未来、锋利、专业竞技",
                visual_language=["原创晶体切面", "模块护甲几何", "冰蓝微光", "低亮反光"],
                palette=["炭黑", "电光蓝", "冰银", "少量紫色"],
                materials=style.materials,
                placements=["胸肩拼接", "后背能量核心", "裤装外侧与膝部"],
                design_moves=["结构替代贴图", "控制发光感", "强化套装纵向比例"],
                manufacturing_notes=["反光膜面积需兼顾透湿", "硬朗轮廓不得依赖不可穿戴刚性外壳"],
            ),
            DesignDirection(
                direction_id="rune-night-patrol",
                title="符文夜巡",
                summary="以低调符文轨迹和夜雪反光建立更日常、耐看的英雄联盟主题表达。",
                concept=(
                    "将竞技世界的符文秩序压缩为原创连续线迹，"
                    "适合不想穿得过于角色化、但仍希望主题可辨识的用户。"
                ),
                composition=(
                    "整套以黑蓝为主；夹克后肩形成一条抽象符文雪径，"
                    "袖口、裤侧和膝部用极细反光线路前后呼应。"
                ),
                mood="克制、神秘、夜间雪场",
                visual_language=["原创符文雪径", "夜雪反光线", "低密度金色节点"],
                palette=["黑蓝", "石墨灰", "冷金", "微量冰蓝"],
                materials=style.materials,
                placements=["夹克后肩", "袖口", "裤侧与膝部"],
                design_moves=["降低角色扮演感", "保持远看轮廓、近看细节", "加强夜间安全识别"],
                manufacturing_notes=["限制符文色数和最小线宽", "反光线避开高摩擦座部区域"],
            ),
        ]

    def _wedding_ring_directions(
        self, skill_input: CreativeDirectorSkillInput
    ) -> list[DesignDirection]:
        style = skill_input.style
        return [
            DesignDirection(
                direction_id="wings-hold-treasure",
                title="鹏翼藏珍",
                summary=("把鹏翼、周而复始与珍视三层名字寓意藏进一对可日常佩戴的婚戒结构。"),
                concept=(
                    "宽戒以两道相向羽翼曲线表达共同远行；窄戒用连续环抱结构轻托一颗"
                    "低镶圆钻表达珍视。两枚戒指各自完整，组合时才显现克制的无限关系。"
                ),
                composition=(
                    "一枚约5毫米宽的哑光铂金宽戒与一枚约3毫米宽的亮哑铂金窄戒；"
                    "暖金羽翼凹槽跨越两枚戒指形成对应关系；小圆钻低镶于窄戒曲线内侧；"
                    "展示独立、组合和低镶侧面三个视角。"
                ),
                mood="安静、坚定、相互成全、可长久佩戴",
                visual_language=[
                    "相向鹏翼曲线",
                    "连续环抱戒圈",
                    "隐藏无限关系",
                    "低镶珍石",
                ],
                palette=["Pt950铂金银白", "低饱和暖金", "钻石清光"],
                materials=style.materials,
                placements=[
                    "宽戒外圈羽翼凹槽",
                    "窄戒肩部环抱曲线",
                    "窄戒低镶圆钻",
                    "内圈预留私人刻字区",
                ],
                design_moves=[
                    "名字含义结构化而非外露刻字",
                    "两戒独立完整、组合后形成隐藏符号",
                    "低镶防勾挂",
                    "控制钻石尺度与装饰密度",
                ],
                manufacturing_notes=[
                    "Pt950戒体使用舒适圆弧内圈",
                    "暖金凹槽内嵌需保留可靠壁厚",
                    "圆钻采用低包镶或齐平镶以降低勾挂",
                    "组合关系依靠视觉对位，不设置易损机械卡扣",
                ],
                recommended=True,
            ),
            DesignDirection(
                direction_id="twin-orbits",
                title="双轨同周",
                summary="以两条不重合但始终相伴的轨道表达两个人共同进入婚姻周期。",
                concept=(
                    "两枚戒指用不同宽度的偏心轨道相互呼应，暖金轨迹在组合时接成一条"
                    "连续路径，小圆钻成为两条轨道唯一共享的视觉坐标。"
                ),
                composition="宽窄双戒采用偏心弧面；暖金细轨绕戒身延伸；组合时轨迹连续。",
                mood="理性、现代、陪伴感",
                visual_language=["双轨弧线", "共享坐标", "偏心环抱"],
                palette=["雾面铂金", "暖金", "钻石白光"],
                materials=style.materials,
                placements=["戒臂偏心轨道", "组合对位点"],
                design_moves=["降低符号直白度", "强化成对关系", "保持日常耐戴"],
                manufacturing_notes=["轨道深度避免积污", "组合对位不依赖磁吸或卡扣"],
            ),
            DesignDirection(
                direction_id="hidden-initial-rhythm",
                title="珍羽回环",
                summary="用羽轴节奏和珍珠般的圆点比例形成更含蓄的成对婚戒。",
                concept=(
                    "不描绘完整羽翼，而提炼羽轴的渐变节奏；一颗低镶圆钻作为珍视的"
                    "核心，另一枚戒指以暖金圆点回应。"
                ),
                composition="外圈保持极简，近看才出现渐变羽轴刻槽与一处圆形呼应。",
                mood="含蓄、细腻、私人化",
                visual_language=["渐变羽轴", "圆形珍点", "微距细节"],
                palette=["铂金银白", "香槟金", "柔和钻光"],
                materials=style.materials,
                placements=["戒臂近看区域", "内外圈交界"],
                design_moves=["缩小装饰面积", "依靠近看细节建立私人意义"],
                manufacturing_notes=["控制最小刻槽宽度", "确保抛光后纹样仍清晰"],
            ),
        ]

    def _bag_directions(self, skill_input: CreativeDirectorSkillInput) -> list[DesignDirection]:
        style = skill_input.style
        return [
            DesignDirection(
                direction_id="offset-commute-architecture",
                title="偏轴通勤建筑",
                summary="用偏置前袋与折叠侧围形成鲜明轮廓，保持日常容量和耐用度。",
                concept=(
                    "把通勤包做成一座可携带的小型建筑：主体克制方正，偏置模块前袋"
                    "承担快速取物，折叠侧围让容量在工作日与短途之间自然切换。"
                ),
                composition=(
                    "中等横向托特比例；一侧前袋略向中轴跨越，另一侧留出干净负空间；"
                    "包口以隐藏拉链收合，侧围折线与提手根部形成连续结构。"
                ),
                mood="理性、当代、安静但有明确识别",
                visual_language=["偏置模块前袋", "折叠侧围", "连续包边", "结构负空间"],
                palette=["矿物灰褐", "暖灰", "低亮枪色五金"],
                materials=style.materials,
                placements=["正面偏轴快取区", "侧围容量折线", "顶部隐藏开合"],
                design_moves=[
                    "用结构不对称代替表面装饰",
                    "保留可放日常通勤物品的主仓",
                    "短提与可拆肩带共存",
                    "控制缝线与五金数量",
                ],
                manufacturing_notes=[
                    "前袋开口避开受力提手根部",
                    "侧围折线保留包底支撑和转角余量",
                    "隐藏拉链两端增加耐用止口",
                ],
                recommended=True,
            ),
            DesignDirection(
                direction_id="soft-frame-commute",
                title="柔性框架",
                summary="以软包体和外置框架形成轻盈、可压缩的通勤形态。",
                concept="让柔软包体嵌入一圈可见承重框架，在触感与秩序之间建立反差。",
                composition="纵向包体置于圆角外框内；主仓完整，外侧仅保留一条窄快取带。",
                mood="轻盈、专业、亲和",
                visual_language=["圆角承重框", "软硬材质对比", "窄幅快取带"],
                palette=["深墨灰", "雾蓝灰", "哑光银五金"],
                materials=style.materials,
                placements=["包体外缘", "背面快取区"],
                design_moves=["软硬结构对比", "降低装饰密度", "突出轻量感"],
                manufacturing_notes=["框架转角需验证耐折次数", "肩带连接点嵌入承重框"],
            ),
            DesignDirection(
                direction_id="modular-daily-grid",
                title="日常模块网格",
                summary="用可替换的小模块组织通勤物品，但整体保持完整而克制。",
                concept="把每天重复携带的物品转化为比例不同的外部模块，形成秩序化个人节奏。",
                composition="主仓保持完整矩形；两个低厚度模块按三七比例嵌在正面下部。",
                mood="清晰、功能导向、具有系统感",
                visual_language=["三七模块网格", "隐藏磁吸翻片", "统一圆角半径"],
                palette=["炭黑", "陶土灰", "低饱和铜色"],
                materials=style.materials,
                placements=["正面下部模块区", "内部分区"],
                design_moves=["模块比例系统化", "外部快取与内部收纳分层", "保持主仓容量"],
                manufacturing_notes=["磁性部件与电子设备分隔", "模块底边增加耐磨包边"],
            ),
        ]

    async def execute(
        self, skill_input: CreativeDirectorSkillInput, context: SkillContext
    ) -> list[DesignDirection]:
        del context
        spec = skill_input.design_spec
        style = skill_input.style
        if ("滑雪" in spec.product_type or spec.product_type == "ski jacket") and (
            "英雄联盟世界观" in spec.must_not_lose
        ):
            return self._apply_creative_mechanisms(
                self._league_ski_directions(skill_input), skill_input
            )
        if skill_input.interpretation_policy.mode is InterpretationMode.HIGH_CONCEPT:
            return self._apply_creative_mechanisms(
                self._high_concept_directions(skill_input), skill_input
            )
        if skill_input.interpretation_policy.mode is InterpretationMode.DIRECT:
            return self._apply_creative_mechanisms(
                self._direct_direction(skill_input), skill_input
            )
        wedding_text = " ".join(
            [spec.original_request, *spec.must_not_lose, *style.design_elements]
        ).casefold()
        if spec.product_type == "jewelry" and any(
            marker in wedding_text for marker in ("婚戒", "对戒", "wedding ring")
        ):
            return self._apply_creative_mechanisms(
                self._wedding_ring_directions(skill_input), skill_input
            )
        if (
            ("滑雪" in spec.product_type or spec.product_type == "ski jacket")
            and ("老虎" in spec.must_not_lose)
            and skill_input.concept_translation.strategy != "abstract_required"
        ):
            return self._apply_creative_mechanisms(
                self._tiger_ski_directions(skill_input), skill_input
            )
        if spec.product_type in {"箱包", "包袋", "背包", "通勤包", "bag"}:
            return self._apply_creative_mechanisms(
                self._bag_directions(skill_input), skill_input
            )
        translation = skill_input.concept_translation
        capability = skill_input.category_capability
        motif = spec.must_not_lose[0]
        semantic_anchor = translation.semantic_anchors[0]
        placements = spec.assumptions.get("placements", ["产品主要视觉区域"])
        if translation.strategy == "abstract_required":
            concepts = [
                "不得画出主题对象；以结构比例、间隔和方向节奏承载其情感特征。",
                "不得使用主题对象轮廓；以材料透明度、反射、触感和光影变化承载记忆。",
                "不得压缩成惯用图标；以正负空间和部件之间的关系建立专属语义。",
            ]
            visual_languages = [
                ["结构节奏", "比例间隔", "方向连续性"],
                ["材料层次", "光影渐变", "触感微结构"],
                ["关系型负空间", "非图标化留白", "部件呼应"],
            ]
            summaries = [
                f"保留{semantic_anchor}，通过产品结构而不是对象图案表达。",
                f"保留{semantic_anchor}，通过材料现象而不是对象造型表达。",
                f"保留{semantic_anchor}，通过空间关系而不是通用符号表达。",
            ]
        else:
            concepts = [
                f"保留{motif}的情感核心，以提炼后的连续节奏融入{spec.product_type}。",
                f"把{motif}的触感和记忆转化为材料对比、光泽和微结构。",
                f"提炼{motif}最独特的关系，形成专属而非通用的符号。",
            ]
            visual_languages = [
                [f"提炼后的{motif}", "连续线性节奏"],
                ["材质对比", f"{motif}微结构"],
                [f"{motif}专属符号", "负空间"],
            ]
            summaries = [
                f"把{motif}转译成连续但克制的视觉轨迹。",
                f"不用表面贴图，而通过材质与工艺表达{motif}。",
                f"将{motif}压缩成专属识别关系，用比例和留白形成差异。",
            ]
        directions = [
            DesignDirection(
                direction_id="structural-rhythm",
                title=f"{motif} · 结构节奏",
                summary=summaries[0],
                concept=concepts[0],
                composition=(
                    f"{capability.composition_guidance[0]}；建立一个主要焦点，"
                    "其他区域用留白和细节呼应。"
                ),
                mood=f"{style.style_keywords[0]}、耐看、个人化",
                visual_language=visual_languages[0],
                palette=style.color_palette,
                materials=style.materials,
                placements=placements,
                design_moves=[
                    *translation.design_operations[:2],
                    "控制装饰层级并保留产品功能结构",
                ],
                manufacturing_notes=capability.manufacturability_checks,
                recommended=True,
            ),
            DesignDirection(
                direction_id="material-memory",
                title=f"{motif} · 材质记忆",
                summary=summaries[1],
                concept=concepts[1],
                composition=(
                    "主材保持统一，在触摸和近看区域形成工艺层次；"
                    f"{capability.composition_guidance[-1]}。"
                ),
                mood="细腻、安静、具有长期使用价值",
                visual_language=visual_languages[1],
                palette=style.color_palette[::-1],
                materials=style.materials,
                placements=placements,
                design_moves=[
                    "减少表面贴图",
                    "强化触感",
                    *translation.design_operations[:1],
                ],
                manufacturing_notes=capability.manufacturability_checks,
            ),
            DesignDirection(
                direction_id="relational-negative-space",
                title=f"{motif} · 关系留白",
                summary=summaries[2],
                concept=concepts[2],
                composition="关系集中在单一区域，保持大面积干净负空间。",
                mood="现代、清晰、易于商业传播",
                visual_language=visual_languages[2],
                palette=style.color_palette,
                materials=style.materials,
                placements=placements,
                design_moves=[
                    "建立关系型语义",
                    "缩小装饰面积",
                    *translation.design_operations[:1],
                ],
                manufacturing_notes=capability.manufacturability_checks,
            ),
        ]
        return self._apply_creative_mechanisms(directions, skill_input)


@dataclass(frozen=True, slots=True)
class DesignRevisionSkillInput:
    creative_input: CreativeAgentInput
    design_spec: DesignSpec
    style: StyleAnalysis
    directions: list[DesignDirection]


class DesignRevisionSkill(
    BaseSkill[
        DesignRevisionSkillInput,
        tuple[DesignSpec, StyleAnalysis, list[DesignDirection], DesignRevisionPatch | None],
    ]
):
    """Applies terse APP adjustments while keeping the accepted design as the base."""

    @property
    def name(self) -> str:
        return "natural_language_design_patch"

    def _placement(self, instruction: str) -> list[str]:
        placements: list[str] = []
        if any(token in instruction for token in ("后背", "背面", "back")):
            placements.append("后背中央上部")
        elif any(token in instruction for token in ("后肩", "肩背")):
            placements.append("后肩横向")
        if any(token in instruction for token in ("左胸", "胸口")):
            placements.append("左胸小面积")
        if any(token in instruction for token in ("袖子", "衣袖", "袖口", "sleeve")):
            placements.append("袖部")
        return placements

    def _palette(self, instruction: str) -> list[str]:
        palettes = {
            "黑金": ["哑光黑", "深灰", "暗金"],
            "黑银": ["哑光黑", "石墨灰", "冷银"],
            "蓝金": ["深墨蓝", "暗金", "黑色"],
            "白金": ["冰川白", "浅灰", "香槟金"],
            "红黑": ["深红", "炭黑", "暗灰"],
        }
        for marker, palette in palettes.items():
            if marker in instruction:
                return palette
        return []

    async def execute(
        self, skill_input: DesignRevisionSkillInput, context: SkillContext
    ) -> tuple[DesignSpec, StyleAnalysis, list[DesignDirection], DesignRevisionPatch | None]:
        del context
        source = skill_input.creative_input
        instruction = source.revision_instruction
        base = source.base_brief
        if not instruction or base is None or base.design_spec is None:
            return (
                skill_input.design_spec,
                skill_input.style,
                skill_input.directions,
                None,
            )

        normalized = instruction.casefold()
        base_spec = base.design_spec
        if source.revision_mode == "cumulative":
            # The designer has already reconciled the entire current intent.
            # Reapplying the old keyword patch would revive deleted lettering,
            # colors or details over the newly computed design.
            revised = skill_input.design_spec.model_copy(
                update={
                    "revision_history": [*base_spec.revision_history, instruction][-30:],
                    "current_revision": instruction,
                },
                deep=True,
            )
            return revised, skill_input.style, skill_input.directions, DesignRevisionPatch(
                instruction=instruction,
                changed_aspects=["累计设计要求"],
                preserved_aspects=["前序设计修订记录"],
                palette=skill_input.style.color_palette,
            )
        base_direction = base.selected_direction or skill_input.directions[0]
        placement = self._placement(normalized)
        palette = self._palette(normalized)
        changed: list[str] = []
        preserved = list(base_spec.locked_aspects)
        locked = list(base_spec.locked_aspects)
        scale: str | None = None

        if any(token in normalized for token in ("小一点", "缩小", "更小", "减小")):
            scale = "主图相较上一版视觉面积明显缩小，四周增加清晰留白，同时保持主题可识别"
            changed.append("图案尺寸")
        elif any(token in normalized for token in ("大一点", "放大", "更大")):
            scale = "放大主图案，保持工艺边界清晰"
            changed.append("图案尺寸")
        if placement:
            changed.append("图案位置")
        if palette:
            changed.append("配色")

        if any(token in normalized for token in ("保留版型", "版型不变", "保留结构")):
            locked = _unique([*locked, "版型与功能结构"])
            preserved.append("版型与功能结构")
        if any(token in normalized for token in ("只改图案", "只换图案")):
            locked = _unique([*locked, "版型与功能结构", "材料", "原有配色"])
            preserved.extend(["版型与功能结构", "材料", "原有配色"])
            changed.append("图案语言")
        if any(token in normalized for token in ("保留配色", "颜色不变")):
            locked = _unique([*locked, "原有配色"])
            preserved.append("原有配色")
        if any(token in normalized for token in ("保留材质", "材质不变")):
            locked = _unique([*locked, "材料"])
            preserved.append("材料")

        avoid = list(base_spec.must_avoid)
        if any(token in normalized for token in ("不要完整虎头", "不要完整老虎")):
            avoid = _unique([*avoid, "完整写实虎头或完整老虎图形"])
            changed.append("图案表达")

        style_keywords = list(base.style_keywords)
        mood_additions: list[str] = []
        if any(token in normalized for token in ("更高级", "高级一点")):
            style_keywords = _unique(["高级克制", *style_keywords])
            mood_additions.append("更克制高级")
            changed.append("风格气质")
        if any(token in normalized for token in ("更简洁", "简单一点", "简洁一点")):
            style_keywords = _unique(["极简", *style_keywords])
            mood_additions.append("更简洁")
            changed.append("视觉密度")
        if any(token in normalized for token in ("更有力量", "力量感")):
            mood_additions.append("更有力量")
            changed.append("风格气质")

        direction_updates: dict[str, object] = {
            "recommended": True,
            "summary": f"基于已接受方案执行轻量调整：{instruction}",
            "composition": "; ".join(
                part
                for part in (
                    base_direction.composition,
                    scale,
                    f"图案位置调整为{', '.join(placement)}" if placement else None,
                )
                if part
            ),
            "design_moves": _unique(
                [
                    *base_direction.design_moves,
                    *([scale] if scale else []),
                    f"仅调整用户指定项：{instruction}",
                    "其余已接受设计保持不变",
                ]
            ),
            "mood": "、".join(_unique([base_direction.mood, *mood_additions])),
        }
        if any(token in normalized for token in ("放到后背", "移到后背", "放在后背")):
            direction_updates["composition"] = "; ".join(
                [
                    base_direction.composition,
                    scale or "后背图案保持克制比例",
                    "把原有主图完全移到后背中央上部",
                    "前胸清空原有图案，不保留胸前呼应小图",
                    "除图案位置和尺寸外，版型、结构、材质与配色保持不变",
                ]
            )
            direction_updates["design_moves"] = _unique(
                [
                    *base_direction.design_moves,
                    "前胸清空图案",
                    "后背单一主图",
                    *([scale] if scale else []),
                    "其余已接受设计保持不变",
                ]
            )
        if placement:
            direction_updates["placements"] = placement
        if palette:
            direction_updates["palette"] = palette
        revised_direction = base_direction.model_copy(update=direction_updates, deep=True)
        revised_style = StyleAnalysis(
            style_keywords=style_keywords,
            color_palette=palette or base.color_palette,
            materials=base.materials,
            design_elements=base.design_elements,
            scenes=base.scenes,
        )
        revised_spec = base_spec.model_copy(
            update={
                "must_avoid": avoid,
                "functional_requirements": _unique(
                    [*base_spec.functional_requirements, f"本轮调整：{instruction}"]
                ),
                "locked_aspects": _unique(locked),
                "revision_history": [*base_spec.revision_history, instruction][-30:],
                "current_revision": instruction,
            },
            deep=True,
        )
        patch = DesignRevisionPatch(
            instruction=instruction,
            changed_aspects=_unique(changed, ["用户指定细节"]),
            preserved_aspects=_unique([*preserved, "核心主题", "商品品类"]),
            placement=placement,
            scale=scale,
            palette=palette,
        )
        return revised_spec, revised_style, [revised_direction], patch


@dataclass(frozen=True, slots=True)
class DesignBriefSkillInput:
    creative_input: CreativeAgentInput
    intent: IntentAnalysis
    interaction_policy: InteractionPolicy
    constraint_analysis: ConstraintAnalysis
    interpretation_policy: InterpretationPolicy
    creative_expression_policy: CreativeExpressionPolicy
    creative_mechanism_plan: CreativeMechanismPlan
    concept_graph: ConceptGraph
    semantic_mapping: SemanticProductMapping
    design_spec: DesignSpec
    concept_translation: ConceptTranslation
    category_capability: CategoryCapability
    style: StyleAnalysis
    directions: list[DesignDirection]


class DesignBriefSkill(BaseSkill[DesignBriefSkillInput, tuple[DesignBrief, DesignDirection]]):
    @property
    def name(self) -> str:
        return "design_brief"

    async def execute(
        self, skill_input: DesignBriefSkillInput, context: SkillContext
    ) -> tuple[DesignBrief, DesignDirection]:
        del context
        intent = skill_input.intent
        style = skill_input.style
        direction = next(
            (item for item in skill_input.directions if item.recommended), skill_input.directions[0]
        )
        explicit_palette = [
            value
            for value in style.color_palette
            if value not in {"primary material color", "low-saturation accent"}
        ]
        resolved_palette = explicit_palette or direction.palette or style.color_palette
        explicit_materials = [
            value for value in style.materials if value != "material to be validated"
        ]
        resolved_materials = explicit_materials or direction.materials or style.materials
        contract = skill_input.category_capability.professional_contract
        identity = contract.visual_identity
        presentation = contract.presentation
        mechanism_plan = skill_input.creative_mechanism_plan
        private_concepts = (
            skill_input.concept_translation.source_concepts
            if skill_input.concept_translation.strategy == "abstract_required"
            else []
        )
        locked_requirements = _render_safe_values(
            [
                *skill_input.design_spec.must_have,
                *skill_input.design_spec.must_not_lose,
                *skill_input.design_spec.locked_aspects,
            ],
            private_concepts,
        )
        if mechanism_plan.enabled:
            locked_requirements = _unique(
                [
                    *locked_requirements,
                    "保持不可改变的品类核心与受保护功能几何",
                    "所有视图保持同一个已批准创意外层、机制与细节路径",
                    *mechanism_plan.product_native_evidence,
                ]
            )
        silhouette_locks = list(identity.silhouette_locks)
        construction_locks = list(identity.construction_locks)
        required_views = list(identity.required_views)
        if mechanism_plan.enabled:
            silhouette_locks = _unique(
                [
                    "固定不可改变的品类核心轮廓",
                    "固定已批准的创意外层轮廓，所有视图不得漂移或退化",
                    *silhouette_locks,
                ]
            )
            construction_locks = _unique(
                [
                    "创意结构只发生在批准的可变区域，不侵入受保护区域",
                    *construction_locks,
                ]
            )
            required_views = _unique(
                [*mechanism_plan.interaction_states, *required_views]
            )[:12]
        fingerprint = ProductIdentityFingerprint(
            specialist_skill_id=(
                skill_input.category_capability.specialist_skill_id or "category.general.fallback"
            ),
            product_form=skill_input.category_capability.product_form,
            locked_requirements=locked_requirements,
            silhouette_locks=silhouette_locks,
            construction_locks=construction_locks,
            palette=resolved_palette,
            materials=resolved_materials,
            design_elements=_render_safe_values(
                [
                    *direction.visual_language,
                    *style.design_elements,
                    *mechanism_plan.design_operations,
                ],
                private_concepts,
            ),
            placements=direction.placements,
            protected_zones=contract.customization.protected_zones,
            required_views=required_views,
            allowed_presentation_changes=presentation.allowed_changes,
            forbidden_presentation_changes=presentation.forbidden_changes,
        )
        brief = DesignBrief(
            title=intent.title,
            user_request=intent.objective,
            product_type=intent.product_type,
            target_audience=intent.target_audience,
            style_keywords=style.style_keywords,
            color_palette=resolved_palette,
            materials=resolved_materials,
            design_elements=_unique([*direction.visual_language, *style.design_elements]),
            scenes=style.scenes,
            creative_direction=direction.concept,
            constraints=intent.constraints,
            reference_urls=intent.reference_urls,
            design_spec=skill_input.design_spec,
            constraint_analysis=skill_input.constraint_analysis,
            interpretation_policy=skill_input.interpretation_policy,
            creative_expression_policy=skill_input.creative_expression_policy,
            creative_mechanism_plan=mechanism_plan,
            concept_graph=skill_input.concept_graph,
            semantic_mapping=skill_input.semantic_mapping,
            concept_translation=skill_input.concept_translation,
            category_capability=skill_input.category_capability,
            identity_fingerprint=fingerprint,
            recommended_direction_id=direction.direction_id,
            selected_direction=direction,
        )
        return brief, direction


@dataclass(frozen=True, slots=True)
class PromptPreparationSkillInput:
    brief: DesignBrief
    direction: DesignDirection


class PromptPreparationSkill(BaseSkill[PromptPreparationSkillInput, PreparedPrompt]):
    @property
    def name(self) -> str:
        return "constraint_aware_prompt_compiler"

    async def execute(
        self, skill_input: PromptPreparationSkillInput, context: SkillContext
    ) -> PreparedPrompt:
        del context
        brief = skill_input.brief
        direction = skill_input.direction
        spec = brief.design_spec
        if spec is None:
            raise ValueError("DesignSpec is required before compiling an image prompt")
        translation = brief.concept_translation
        capability = brief.category_capability
        if translation is None or capability is None:
            raise ValueError(
                "ConceptTranslation and CategoryCapability are required before compiling"
            )
        interpretation = brief.interpretation_policy
        concept_graph = brief.concept_graph
        semantic_mapping = brief.semantic_mapping
        creative_expression = brief.creative_expression_policy
        creative_plan = brief.creative_mechanism_plan
        interpretation_mode = (
            interpretation.mode if interpretation is not None else InterpretationMode.STANDARD
        )
        if translation.strategy == "abstract_required":
            mandatory = _unique(
                [
                    *[
                        value
                        for value in spec.must_have
                        if value not in translation.source_concepts
                    ],
                    *translation.semantic_anchors,
                ]
            )
            never_omit = translation.semantic_anchors
        else:
            mandatory = spec.must_have
            never_omit = spec.must_not_lose
        output_requirement = (
            "a front-and-back commercial product design board of one coordinated outfit; "
            "show every requested garment component fully, coherent geometry, real materials, "
            "controlled lighting, no model, no invented brand logo"
            if "套装" in spec.product_type
            else "a front-oriented commercial product design visualization, coherent geometry, "
            "real materials, controlled lighting, no invented brand logo"
        )
        sections = [
            f"ORIGINAL USER REQUEST (preserve semantically): {spec.original_request}",
            f"PRODUCT: {spec.product_type}",
            f"INTERPRETATION MODE: {interpretation_mode.value}",
            "CREATIVE EXPRESSION MODE: "
            + (creative_expression.mode.value if creative_expression else "standard"),
            *(
                [
                    "APPROVED CREATIVE MECHANISMS: "
                    + ", ".join(item.value for item in creative_plan.mechanisms),
                    f"MAXIMUM CREATIVE CHANGE DEPTH: {creative_plan.change_depth.value}",
                    "MANDATORY CREATIVE OPERATIONS: "
                    + "; ".join(creative_plan.design_operations),
                    "PRODUCT-NATIVE CREATIVE EVIDENCE: "
                    + "; ".join(creative_plan.product_native_evidence),
                    "REQUIRED INTERACTION / STATE VIEWS: "
                    + "; ".join(creative_plan.interaction_states),
                    "CREATIVE HARD REJECTIONS: "
                    + "; ".join(creative_plan.hard_rejections),
                    "REFERENCE ABSTRACTION RULE: extract a reusable design mechanism only; "
                    "never copy another product, brand logo, trade dress or complete appearance.",
                ]
                if creative_plan and creative_plan.enabled
                else [
                    "CREATIVE MECHANISM RULE: no playful, metaphorical, transformable or "
                    "surprise mechanism unless explicitly requested by the user."
                ]
            ),
            *(
                [
                    "DIRECT EXPRESSION RULE: follow only the explicit product, style, material "
                    "and function request; do not invent a story, metaphor or symbolic system."
                ]
                if interpretation_mode is InterpretationMode.DIRECT
                and not (creative_plan and creative_plan.enabled)
                else []
            ),
            *(
                [
                    "HIGH-CONCEPT RELATIONSHIP SEQUENCE: "
                    f"{' -> '.join(concept_graph.relationship_sequence)}",
                    "REQUIRED VISIBLE SEMANTIC EVIDENCE: "
                    + "; ".join(
                        f"{item.semantic_unit} = {item.product_expression}"
                        for item in (
                            direction.semantic_evidence_map
                            or (semantic_mapping.evidence if semantic_mapping else [])
                        )
                    ),
                    "SEMANTIC EVIDENCE RULE: every relationship stage must be visible on the "
                    "product itself without explanatory text.",
                ]
                if (
                    interpretation_mode is InterpretationMode.HIGH_CONCEPT
                    and concept_graph is not None
                    and concept_graph.enabled
                )
                else []
            ),
            f"CORE INTENT: {spec.core_intent}",
            f"MANDATORY ELEMENTS: {', '.join(mandatory)}",
            f"NEVER OMIT: {', '.join(never_omit)}",
            f"CONCEPT TRANSLATION STRATEGY: {translation.strategy}",
            f"SEMANTIC DESIGN OPERATIONS: {'; '.join(translation.design_operations)}",
            f"FORBIDDEN LITERAL FORMS: {'; '.join(translation.forbidden_literal_forms) or 'none'}",
            f"TRANSLATION VALIDATION: {'; '.join(translation.validation_checks)}",
            f"SELECTED DESIGN DIRECTION: {direction.title}. {direction.concept}",
            f"VISUAL LANGUAGE: {', '.join(direction.visual_language)}",
            "COMPOSITION AND PLACEMENT: "
            f"{direction.composition}; {', '.join(direction.placements)}",
            f"COLOR PALETTE: {', '.join(brief.color_palette or direction.palette)}",
            f"MATERIALS AND CRAFT: {', '.join(direction.materials or brief.materials)}",
            "FUNCTIONAL REQUIREMENTS: "
            f"{', '.join(spec.functional_requirements) or 'preserve product function'}",
            f"LOCKED ASPECTS: {', '.join(spec.locked_aspects)}",
            *(
                [
                    f"CURRENT REVISION ONLY: {spec.current_revision}",
                    "REFERENCE EDIT: preserve every locked aspect and all unspecified details",
                ]
                if spec.current_revision
                else []
            ),
            f"MANUFACTURING NOTES: {', '.join(direction.manufacturing_notes)}",
            "CATEGORY FUNCTION AND MANUFACTURING GATES: "
            f"{'; '.join(capability.functional_defaults + capability.manufacturability_checks)}",
            f"MATERIAL REALISM: {'; '.join(capability.material_guidance)}",
            "AVOID: "
            + (
                ", ".join(spec.must_avoid)
                or (
                    "unrequested symbolism or decoration"
                    if interpretation_mode is InterpretationMode.DIRECT
                    else "generic decoration that ignores the concept"
                )
            ),
            f"OUTPUT: {output_requirement}",
        ]
        trace: dict[str, str] = {
            requirement: "MANDATORY ELEMENTS / NEVER OMIT"
            for requirement in _unique([*mandatory, *never_omit])
        }
        trace.update({requirement: "AVOID" for requirement in spec.must_avoid})
        trace.update(
            {
                requirement: "CONCEPT TRANSLATION"
                for requirement in _unique([*spec.must_have, *spec.must_not_lose])
                if requirement not in trace
            }
        )
        trace.update(
            {requirement: "CONCEPT TRANSLATION" for requirement in translation.validation_checks}
        )
        if interpretation_mode is InterpretationMode.HIGH_CONCEPT and semantic_mapping:
            trace.update(
                {
                    evidence.semantic_unit: "REQUIRED VISIBLE SEMANTIC EVIDENCE"
                    for evidence in (direction.semantic_evidence_map or semantic_mapping.evidence)
                }
            )
        if creative_plan and creative_plan.enabled:
            trace.update(
                {
                    requirement: "APPROVED CREATIVE MECHANISMS"
                    for requirement in _unique(
                        [
                            *creative_plan.design_operations,
                            *creative_plan.product_native_evidence,
                            *creative_plan.interaction_states,
                        ]
                    )
                }
            )
        return PreparedPrompt(
            prompt="\n".join(sections),
            negative_prompt=(
                "watermark, invented logo, unreadable text, broken geometry, duplicate objects, "
                "low detail, "
                f"{', '.join(_unique([*spec.must_avoid, *translation.forbidden_literal_forms]))}"
            ),
            parameters={"steps": 30, "guidance": 7.0, "draft": True},
            requirement_trace=trace,
        )
