from typing import Literal

from app.schemas.creative import (
    CapabilityStatus,
    CategoryCapability,
    CategoryPresentationProfile,
    CategoryReviewProfile,
    CreativeAffordanceProfile,
    CreativeMechanism,
    CustomizationMode,
    CustomizationProfile,
    ProductionProfile,
    ProductionReadiness,
    ProductRiskTier,
    ProfessionalCapabilityContract,
    VisualIdentityProfile,
)

PresentationOutputKind = Literal["model_display", "scene", "poster"]

_STATUS = {
    ("jewelry", "ring"): CapabilityStatus.RELEASE_CANDIDATE,
    ("apparel", "ski_apparel"): CapabilityStatus.RELEASE_CANDIDATE,
    ("bag", "commute_bag"): CapabilityStatus.RELEASE_CANDIDATE,
    ("device_accessory", "phone_case"): CapabilityStatus.RELEASE_CANDIDATE,
    ("wearable_accessory", "watch"): CapabilityStatus.RELEASE_CANDIDATE,
    ("vehicle_wrap", "body_wrap"): CapabilityStatus.RELEASE_CANDIDATE,
}

_RISK_TIER = {
    "device_accessory": ProductRiskTier.CONTROLLED,
    "drinkware": ProductRiskTier.CONTROLLED,
    "lighting": ProductRiskTier.CONTROLLED,
    "pet_accessory": ProductRiskTier.CONTROLLED,
    "wearable_accessory": ProductRiskTier.CONTROLLED,
    "footwear": ProductRiskTier.CONTROLLED,
    "furniture": ProductRiskTier.CONTROLLED,
    "vehicle_wrap": ProductRiskTier.CONTROLLED,
    "vehicle_accessory": ProductRiskTier.CONTROLLED,
    "sport_equipment": ProductRiskTier.CONTROLLED,
    "mobility": ProductRiskTier.HIGH_SAFETY,
}

_SUBCATEGORY_RISK_TIER = {
    "chinese_wedding": ProductRiskTier.CONTROLLED,
    "formalwear": ProductRiskTier.CONTROLLED,
    "pet_collar_harness": ProductRiskTier.HIGH_SAFETY,
    "car_floor_mat": ProductRiskTier.HIGH_SAFETY,
    "car_seat_cover": ProductRiskTier.HIGH_SAFETY,
    "sunglasses": ProductRiskTier.HIGH_SAFETY,
}

_CUSTOMIZATION_MODES = {
    "jewelry": [CustomizationMode.CMF, CustomizationMode.COMPONENT, CustomizationMode.STRUCTURAL],
    "apparel": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.BESPOKE_FIT,
    ],
    "bag": [CustomizationMode.SURFACE_GRAPHIC, CustomizationMode.CMF, CustomizationMode.COMPONENT],
    "device_accessory": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
    ],
    "drinkware": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
    ],
    "home_textile": [CustomizationMode.SURFACE_GRAPHIC, CustomizationMode.CMF],
    "pet_accessory": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
        CustomizationMode.BESPOKE_FIT,
    ],
    "wearable_accessory": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
        CustomizationMode.BESPOKE_FIT,
    ],
    "lighting": [CustomizationMode.CMF, CustomizationMode.COMPONENT, CustomizationMode.STRUCTURAL],
    "packaging": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.STRUCTURAL,
    ],
    "footwear": [CustomizationMode.SURFACE_GRAPHIC, CustomizationMode.CMF],
    "furniture": [CustomizationMode.CMF, CustomizationMode.COMPONENT, CustomizationMode.STRUCTURAL],
    "vehicle_wrap": [CustomizationMode.SURFACE_GRAPHIC, CustomizationMode.CMF],
    "vehicle_accessory": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.BESPOKE_FIT,
    ],
    "sport_equipment": [CustomizationMode.SURFACE_GRAPHIC, CustomizationMode.CMF],
    "mobility": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
    ],
}

_SUBCATEGORY_CUSTOMIZATION_MODES = {
    "phone_case": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
        CustomizationMode.STRUCTURAL,
    ],
    "earbud_case": [
        CustomizationMode.SURFACE_GRAPHIC,
        CustomizationMode.CMF,
        CustomizationMode.COMPONENT,
        CustomizationMode.STRUCTURAL,
    ],
}

_FAMILY_CREATIVE_MECHANISMS: dict[str, list[CreativeMechanism]] = {
    "jewelry": [
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.NARRATIVE_SEQUENCE,
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
    ],
    "apparel": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.KINETIC_DETAIL,
        CreativeMechanism.NARRATIVE_SEQUENCE,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "bag": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.STATE_TRANSFORM,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.ANTHROPOMORPHIC_DETAIL,
    ],
    "device_accessory": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.ANTHROPOMORPHIC_DETAIL,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.TROMPE_LOEIL,
    ],
    "drinkware": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
    ],
    "home_textile": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.NARRATIVE_SEQUENCE,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "pet_accessory": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.NARRATIVE_SEQUENCE,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "wearable_accessory": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "lighting": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.LIGHT_SHADOW_REVEAL,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.KINETIC_DETAIL,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.STATE_TRANSFORM,
        CreativeMechanism.MATERIAL_CONTRAST,
    ],
    "packaging": [
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.STATE_TRANSFORM,
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.NARRATIVE_SEQUENCE,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
    ],
    "footwear": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.NARRATIVE_SEQUENCE,
    ],
    "furniture": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.STATE_TRANSFORM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.LIGHT_SHADOW_REVEAL,
    ],
    "vehicle_wrap": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.ANAMORPHIC_VIEWPOINT,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.NARRATIVE_SEQUENCE,
    ],
    "vehicle_accessory": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.TROMPE_LOEIL,
    ],
    "sport_equipment": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.ANAMORPHIC_VIEWPOINT,
        CreativeMechanism.NARRATIVE_SEQUENCE,
    ],
    "mobility": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.ANAMORPHIC_VIEWPOINT,
    ],
}

_FAMILY_PREFERRED_CREATIVE_MECHANISMS: dict[str, list[CreativeMechanism]] = {
    "jewelry": [CreativeMechanism.NEGATIVE_SPACE_ILLUSION],
    "apparel": [CreativeMechanism.MOTIF_SCALE_RHYTHM],
    "bag": [CreativeMechanism.MODULAR_COMPOSITION],
    "device_accessory": [CreativeMechanism.OBJECT_METAPHOR],
    "drinkware": [CreativeMechanism.MATERIAL_CONTRAST],
    "home_textile": [CreativeMechanism.MOTIF_SCALE_RHYTHM],
    "pet_accessory": [CreativeMechanism.MOTIF_SCALE_RHYTHM],
    "wearable_accessory": [CreativeMechanism.MATERIAL_CONTRAST],
    "lighting": [CreativeMechanism.LIGHT_SHADOW_REVEAL],
    "packaging": [CreativeMechanism.REVEAL_SURPRISE],
    "footwear": [CreativeMechanism.MATERIAL_CONTRAST],
    "furniture": [CreativeMechanism.NEGATIVE_SPACE_ILLUSION],
    "vehicle_wrap": [CreativeMechanism.ANAMORPHIC_VIEWPOINT],
    "vehicle_accessory": [CreativeMechanism.MOTIF_SCALE_RHYTHM],
    "sport_equipment": [CreativeMechanism.MOTIF_SCALE_RHYTHM],
    "mobility": [CreativeMechanism.MATERIAL_CONTRAST],
}

_FAMILY_MAX_CREATIVE_DEPTH = {
    "jewelry": CustomizationMode.STRUCTURAL,
    "apparel": CustomizationMode.STRUCTURAL,
    "bag": CustomizationMode.STRUCTURAL,
    "device_accessory": CustomizationMode.STRUCTURAL,
    "drinkware": CustomizationMode.COMPONENT,
    "home_textile": CustomizationMode.COMPONENT,
    "pet_accessory": CustomizationMode.COMPONENT,
    "wearable_accessory": CustomizationMode.COMPONENT,
    "lighting": CustomizationMode.STRUCTURAL,
    "packaging": CustomizationMode.STRUCTURAL,
    "footwear": CustomizationMode.COMPONENT,
    "furniture": CustomizationMode.STRUCTURAL,
    "vehicle_wrap": CustomizationMode.SURFACE_GRAPHIC,
    "vehicle_accessory": CustomizationMode.CMF,
    "sport_equipment": CustomizationMode.CMF,
    "mobility": CustomizationMode.CMF,
}

_SUBCATEGORY_MAX_CREATIVE_DEPTH = {
    "ski_apparel": CustomizationMode.COMPONENT,
    "pet_collar_harness": CustomizationMode.CMF,
    "car_floor_mat": CustomizationMode.SURFACE_GRAPHIC,
    "car_seat_cover": CustomizationMode.CMF,
    "sunglasses": CustomizationMode.CMF,
    "snowboard": CustomizationMode.SURFACE_GRAPHIC,
    "ski": CustomizationMode.SURFACE_GRAPHIC,
    "skateboard": CustomizationMode.SURFACE_GRAPHIC,
}

_FAMILY_CREATIVE_STATES = {
    "jewelry": ["standalone product", "truthful worn scale", "closure or pairing detail"],
    "apparel": ["front", "back", "natural movement state"],
    "bag": ["closed", "open access", "truthful carrying scale"],
    "device_accessory": ["closed or installed", "operating state", "functional opening detail"],
    "drinkware": ["closed", "drinking or pouring state", "lid and opening detail"],
    "home_textile": ["fully deployed", "folded or alternate side", "room-scale use"],
    "pet_accessory": ["off-body product", "correctly worn fit", "closure and clearance detail"],
    "wearable_accessory": ["off-body product", "truthful worn scale", "closure detail"],
    "lighting": ["light off", "light on", "control and light-distribution state"],
    "packaging": ["closed", "opening sequence", "contents or reuse state"],
    "footwear": ["matched pair", "worn scale", "flex and closure detail"],
    "furniture": ["complete product", "human-use state", "support and connection detail"],
    "vehicle_wrap": ["front three-quarter", "side profile", "rear three-quarter"],
    "vehicle_accessory": ["complete product", "exact installed state", "safety clearance detail"],
    "sport_equipment": ["complete product", "alternate face", "truthful use scale"],
    "mobility": ["parked product", "rider scale", "steering, braking and support detail"],
}

_FAMILY_CREATIVE_RISKS = {
    "apparel": ["拒绝为了趣味造型造成无法穿脱、关节锁死、身体暴露或结构穿插"],
    "bag": ["拒绝拟物外观侵占主仓、开口、提手、肩带、承重路径或稳定重心"],
    "device_accessory": ["拒绝创意外壳改变原设备、遮挡功能区或使保护壳无法装拆和操作"],
    "drinkware": ["拒绝趣味造型污染饮用路径、破坏密封、造成倾覆或形成不可清洁死角"],
    "pet_accessory": ["拒绝任何增加勒颈、卡腿、误食、逃脱、摩擦或动物压力的趣味部件"],
    "lighting": ["拒绝视觉机关造成眩光、散热受阻、走线危险、触电风险或倾倒"],
    "footwear": ["拒绝创意结构破坏支撑、弯折、抓地、稳定和真实穿脱"],
    "furniture": ["拒绝拟物或悬浮错觉破坏承重、稳定、人体尺度和连接真实性"],
    "vehicle_wrap": ["拒绝透视错觉覆盖玻璃、灯具、牌照、摄像头、雷达和开启部件"],
    "vehicle_accessory": ["拒绝趣味设计侵入气囊、踏板、视野、座椅固定和驾驶操作区域"],
    "sport_equipment": ["拒绝改变运动几何、受力、钢边、孔位、抓地和安全装备连接"],
    "mobility": ["拒绝创意设计改变转向、制动、传动、承重、照明和骑行视野"],
}

_SUBCATEGORY_CREATIVE_MECHANISMS: dict[str, list[CreativeMechanism]] = {
    "phone_case": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "earbud_case": [
        CreativeMechanism.OBJECT_METAPHOR,
        CreativeMechanism.CATEGORY_HYBRID,
        CreativeMechanism.ANTHROPOMORPHIC_DETAIL,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "ski_apparel": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.KINETIC_DETAIL,
        CreativeMechanism.NARRATIVE_SEQUENCE,
        CreativeMechanism.MODULAR_COMPOSITION,
    ],
    "ring": [
        CreativeMechanism.MATERIAL_CONTRAST,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.MODULAR_COMPOSITION,
        CreativeMechanism.REVEAL_SURPRISE,
        CreativeMechanism.NARRATIVE_SEQUENCE,
    ],
    "body_wrap": [
        CreativeMechanism.MOTIF_SCALE_RHYTHM,
        CreativeMechanism.TROMPE_LOEIL,
        CreativeMechanism.ANAMORPHIC_VIEWPOINT,
        CreativeMechanism.NEGATIVE_SPACE_ILLUSION,
        CreativeMechanism.NARRATIVE_SEQUENCE,
    ],
}

_SUBCATEGORY_PREFERRED_CREATIVE_MECHANISMS: dict[str, list[CreativeMechanism]] = {
    "phone_case": [CreativeMechanism.TROMPE_LOEIL],
    "earbud_case": [CreativeMechanism.OBJECT_METAPHOR],
    "ski_apparel": [CreativeMechanism.MOTIF_SCALE_RHYTHM],
    "ring": [CreativeMechanism.NEGATIVE_SPACE_ILLUSION],
    "body_wrap": [CreativeMechanism.ANAMORPHIC_VIEWPOINT],
}

_SUBCATEGORY_CREATIVE_STATES = {
    "phone_case": [
        "same exact installed phone back",
        "front screen without repeated case artwork",
        "camera, button, speaker and charging-port macro",
    ],
    "earbud_case": [
        "same exact protected charging case closed",
        "naturally open with original inner case and earbuds",
        "rear hinge and pairing control",
        "bottom charging port and speaker openings",
    ],
    "ski_apparel": ["complete front", "complete back", "skiing movement and joint clearance"],
    "ring": ["standalone ring", "truthful worn scale", "pairing, opening or reveal state"],
    "body_wrap": ["same exact vehicle front three-quarter", "full side", "rear three-quarter"],
}

_DESIGN_ZONES = {
    "jewelry": ["primary visible face", "outer wearable surface", "safe recessed detail zones"],
    "apparel": ["front and back body panels", "sleeves", "approved trims and reinforcement zones"],
    "bag": ["front and back panels", "side gussets", "approved flap, pocket and lining zones"],
    "device_accessory": [
        "approved front and back panels",
        "protective edges",
        "non-operating inserts and trim",
    ],
    "drinkware": [
        "approved body wrap area",
        "non-contact lid or handle surfaces",
        "grip and base trim zones",
    ],
    "home_textile": [
        "approved full-pattern surfaces",
        "component panels and borders",
        "non-contact decorative stitch zones",
    ],
    "pet_accessory": [
        "approved non-restrictive visible surfaces",
        "soft-goods panels and trim",
        "non-food-contact exterior surfaces",
    ],
    "wearable_accessory": [
        "primary visible wearable surfaces",
        "approved non-operating components and trim",
        "low-profile engraving, print or textile zones",
    ],
    "lighting": ["shade volume", "base and arm surfaces", "non-thermal decorative components"],
    "packaging": ["outer panels", "opening sequence", "insert and reveal surfaces"],
    "footwear": ["upper panels", "tongue and heel counter", "non-structural outsole graphics"],
    "furniture": ["non-contact faces", "upholstery panels", "structurally valid member rhythm"],
    "vehicle_wrap": ["approved body panels or glazing panels", "panel-native graphic transitions"],
    "vehicle_accessory": [
        "exact-template visible surfaces",
        "non-safety inserts and trim",
        "approved non-operating zones",
    ],
    "sport_equipment": [
        "supplier-approved top or bottom graphic surfaces",
        "non-traction decorative zones",
    ],
    "mobility": ["non-safety frame surfaces", "soft goods", "approved non-operating panels"],
}

_SUBCATEGORY_DESIGN_ZONES = {
    "phone_case": [
        "supplier-approved back exterior customization zone",
        "supplier-approved side exterior away from every control and opening",
        "approved surface or insert zone with validated visible depth",
    ],
    "earbud_case": [
        "supplier-approved outer lid and lower-shell surfaces",
        "outer front, side and rear zones away from split line and hinge",
        "approved surface or insert zone with validated visible depth",
    ],
}

_PROTECTED_ZONES = {
    "jewelry": ["skin-contact comfort surfaces", "closures and hinges", "load-bearing connections"],
    "apparel": [
        "high-flex seams",
        "closures and ventilation",
        "safety reflectors and equipment interfaces",
    ],
    "bag": ["openings and zipper paths", "handle and strap anchors", "load-bearing base and seams"],
    "device_accessory": [
        "exact device envelope and fit",
        "cameras, buttons, ports, speakers, indicators and charging zones",
        "hinges, openings, ventilation and protective clearances",
    ],
    "drinkware": [
        "rim and food-contact interior",
        "threads, seals, drinking ports and straws",
        "required grip, handle, scale and safety-marking zones",
    ],
    "home_textile": [
        "seams, openings and washable closures",
        "primary body-contact and high-wear zones",
        "installation, grip and anti-slip structures",
    ],
    "pet_accessory": [
        "airway, eyes, ears, limbs, waste and feeding clearances",
        "restraint, load-bearing and anti-escape paths",
        "food-contact, cleaning and anti-slip zones",
    ],
    "wearable_accessory": [
        "skin-contact and pressure surfaces",
        "vision, lens, dial and readability areas",
        "lugs, hinges, closures, adjustment and load-bearing connections",
    ],
    "lighting": [
        "light path",
        "heat dissipation",
        "electrical routing",
        "switch access and stability footprint",
    ],
    "packaging": [
        "fold and glue lines",
        "closure path",
        "contents clearance and protective volume",
    ],
    "footwear": [
        "foot volume",
        "flex zone",
        "support and traction zones",
        "entry and closure path",
    ],
    "furniture": [
        "load path",
        "human clearance and contact areas",
        "joints and anti-tip structure",
    ],
    "vehicle_wrap": [
        "glass and lights unless the selected product is window film",
        "number plates, cameras, radar and sensors",
        "handles, charging or fuel doors and safety markings",
    ],
    "vehicle_accessory": [
        "pedals, airbags, seat belts, ISOFIX and occupant sensors",
        "driving view, mirrors, cameras and sensor zones",
        "controls, seat adjustment, floor anchors and operating clearances",
    ],
    "sport_equipment": [
        "mounting holes and hardware",
        "edges, contact, traction and grip zones",
        "load-bearing geometry and safety markings",
    ],
    "mobility": [
        "steering and braking",
        "restraints and locks",
        "wheel paths and transfer clearance",
    ],
}

_SUBCATEGORY_PROTECTED_ZONES = {
    "phone_case": [
        "the phone display and front glass: never print or repeat the back-shell artwork here",
        "camera lenses, flash, sensors and the complete raised camera lip",
        "buttons, microphones, speakers, charging port and SIM or accessory openings",
        "wireless charging, thermal, grip, screen-lip, corner-protection and removal clearances",
    ],
    "earbud_case": [
        "charging-case split line, hinge and complete opening path",
        "charging port, indicator, pairing control, speakers and wireless-charging zone",
        "earbud wells, charging contacts, internal cavity and earbud removal clearance",
        "upper and lower shell clips, edge clearances and approved attachment points",
    ],
}

_PROCESSES = {
    "jewelry": ["casting or fabrication", "joining and polishing", "optional setting or enamel"],
    "apparel": ["pattern cutting", "sewing and seam finishing", "printing or embroidery"],
    "bag": ["panel cutting", "edge finishing and sewing", "hardware and lining assembly"],
    "device_accessory": [
        "exact device-template preparation",
        "molding, cutting or sewing",
        "printing, covering or insert assembly",
        "fit and function validation on the exact device",
    ],
    "drinkware": [
        "supplier vessel and lid selection",
        "glazing, coating or wrap printing",
        "seal and closure assembly",
        "food-contact, wash and leak validation as applicable",
    ],
    "home_textile": [
        "pattern and panel preparation",
        "printing, weaving, embroidery or tufting",
        "cutting, sewing, edging and wash validation",
    ],
    "pet_accessory": [
        "exact pet-size or product-template preparation",
        "cutting, forming, sewing or assembly",
        "contact, wash and applicable load validation",
    ],
    "wearable_accessory": [
        "supplier component and fit-template preparation",
        "forming, cutting, machining, sewing or knitting",
        "surface finishing, assembly and fit validation",
    ],
    "lighting": [
        "housing fabrication",
        "optical and thermal assembly",
        "electrical safety validation",
    ],
    "packaging": [
        "dieline and proofing",
        "printing and finishing",
        "cutting, folding and assembly",
    ],
    "footwear": ["last and upper pattern", "upper assembly", "sole bonding or stitching"],
    "furniture": ["component fabrication", "joinery or hardware assembly", "surface finishing"],
    "vehicle_wrap": [
        "vehicle template preparation",
        "print or color-film conversion",
        "panel installation",
    ],
    "vehicle_accessory": [
        "exact vehicle-template preparation",
        "cutting, sewing, forming or printing",
        "exact-vehicle installation and safety-clearance validation",
    ],
    "sport_equipment": [
        "exact supplier-template preparation",
        "printing, transfer or lamination",
        "edge, mounting and use-surface validation",
    ],
    "mobility": [
        "certified base-platform selection",
        "component assembly",
        "load and safety validation",
    ],
}

_CRITICAL_DIMENSIONS = {
    "wedding_ring": [
        "both ring sizes",
        "each band width and minimum wall thickness",
        "paired relationship at true scale",
    ],
    "ring": [
        "ring size",
        "band width and minimum wall thickness",
        "setting height or plain-band profile",
    ],
    "necklace": ["chain length", "pendant scale", "bail and clasp dimensions"],
    "earwear": ["single-piece weight", "post, hook or clip size", "paired orientation"],
    "bracelet": ["wearable inner diameter", "closure clearance", "link or hinge thickness"],
    "bedside_lamp": ["overall height", "base footprint", "shade and light-source clearance"],
    "desk_lamp": ["working reach", "base footprint", "joint range and desk clearance"],
    "pendant_lamp": [
        "fixture diameter and overall drop",
        "ceiling canopy and suspension spacing",
        "light-source, shade and head-clearance dimensions",
    ],
    "floor_lamp": [
        "overall height and reach",
        "base footprint and center of gravity",
        "shade, switch and cable clearances",
    ],
    "wall_lamp": [
        "fixture envelope and wall projection",
        "mounting-hole and electrical-box pattern",
        "shade, light-source and service clearances",
    ],
    "throw_pillow": [
        "finished width, height and depth",
        "insert size and fill density",
        "seam, zipper and pattern-registration allowance",
    ],
    "bedding_set": [
        "target mattress and duvet size",
        "every component count and finished size",
        "opening, seam and pattern-registration allowance",
    ],
    "rug": [
        "finished floor envelope",
        "pile or material thickness",
        "edge, anti-slip and pattern-repeat allowance",
    ],
    "curtain": [
        "window and finished panel dimensions",
        "fullness ratio and installed drop",
        "header, hem and pattern-match allowance",
    ],
    "pet_apparel": [
        "target species, breed or body type",
        "neck, chest, back and limb clearances",
        "opening, movement and waste-clearance dimensions",
    ],
    "pet_collar_harness": [
        "neck, chest and adjustment range",
        "webbing width and load-path dimensions",
        "buckle, D-ring and anti-escape clearances",
    ],
    "pet_bed": [
        "target pet body and sleeping envelope",
        "entry height and internal lying area",
        "fill, cover and anti-slip base dimensions",
    ],
    "pet_bowl": [
        "usable volume, rim diameter and depth",
        "target pet muzzle and feeding-height clearance",
        "base footprint and anti-slip dimensions",
    ],
    "watch": [
        "case diameter, thickness and lug-to-lug",
        "dial, crystal, crown and movement interface",
        "lug width, strap range and wrist envelope",
    ],
    "watch_strap": [
        "exact lug width and connector type",
        "long and short strap lengths and thickness",
        "hole, buckle, clasp and wrist adjustment range",
    ],
    "eyeglass_frame": [
        "lens width, bridge and frame width",
        "temple length, hinge and nose-fit dimensions",
        "lens groove and target face or pupillary envelope",
    ],
    "sunglasses": [
        "lens width, bridge, frame width and curvature",
        "temple length, hinge and nose-fit dimensions",
        "target face, field-of-view and lens-template envelope",
    ],
    "baseball_cap": [
        "target head circumference and crown depth",
        "brim length, width and curvature",
        "panel, embroidery and rear-adjustment dimensions",
    ],
    "beanie": [
        "target head circumference and finished depth",
        "stretch and recovery range",
        "fold, motif repeat and crown-decrease dimensions",
    ],
    "ski_apparel": [
        "body size and ease",
        "helmet-compatible hood",
        "sleeve, hem and snow-skirt coverage",
    ],
    "chinese_wedding": [
        "body measurements and wearing ease",
        "garment length, sleeve and hem volume",
        "front-back embroidery registration",
    ],
    "formalwear": [
        "body measurements and wearing ease",
        "neckline, waist and hem position",
        "support structure and movement clearance",
    ],
    "daily_apparel": [
        "base size and wearing ease",
        "garment and sleeve length",
        "closure, pocket and print placement",
    ],
    "fashion_outerwear": [
        "layering ease and shoulder width",
        "sleeve, body and hem length",
        "closure and pocket placement",
    ],
    "personalized_top": [
        "base size and print area",
        "front-back placement by size",
        "embroidery or print clearance from seams",
    ],
    "commute_bag": ["target device size", "internal capacity", "opening and strap dimensions"],
    "tote": ["opening width", "handle drop", "base and loaded volume"],
    "backpack": ["torso fit", "capacity", "strap range and load position"],
    "crossbody_bag": [
        "body envelope and capacity",
        "strap adjustment range",
        "opening and body-contact clearance",
    ],
    "handbag": [
        "body envelope and capacity",
        "handle drop and grip clearance",
        "opening and stable base dimensions",
    ],
    "travel_bag": [
        "loaded volume and target contents",
        "opening size",
        "handle, strap and base load dimensions",
    ],
    "small_leather_goods": [
        "card, cash or document envelope",
        "closed and loaded thickness",
        "slot, fold and closure allowance",
    ],
    "phone_case": [
        "exact device model and camera module",
        "button, port, speaker and charging clearances",
        "wall, raised-edge and protective-corner thickness",
    ],
    "laptop_sleeve": [
        "exact device length, width and thickness",
        "loaded internal clearance and opening size",
        "padding, edge and closure allowance",
    ],
    "tablet_case": [
        "exact device model and opening map",
        "frame, hinge and stand dimensions",
        "camera, speaker, port and stylus clearances",
    ],
    "earbud_case": [
        "exact charging-case model and split line",
        "hinge, port and indicator clearances",
        "shell thickness and opening angle",
    ],
    "mug": [
        "usable volume and wall thickness",
        "rim, base and handle clearances",
        "print-wrap seam and handle avoidance",
    ],
    "tumbler": [
        "usable volume and cup-holder envelope",
        "lid, thread, seal and straw dimensions",
        "body taper and print-wrap seam",
    ],
    "water_bottle": [
        "usable volume and body envelope",
        "neck, lid, thread, seal and carry-loop dimensions",
        "grip and print-wrap clearances",
    ],
    "jewelry_box": [
        "target jewelry envelope and count",
        "closed box and opening clearance",
        "insert, slot, hinge and closure dimensions",
    ],
    "wedding_favor_box": [
        "all contents envelopes, count and weight",
        "closed box and carrying dimensions",
        "insert zones, opening order and assembly clearance",
    ],
    "gift_box": ["contents envelope", "closed size", "insert and opening clearance"],
    "package": ["contents envelope", "shipping size", "dieline and stacking clearance"],
    "shoe": ["foot size and last volume", "flex line", "sole thickness and heel stability"],
    "sneaker": [
        "target foot size and last volume",
        "flex line, heel lock and closure range",
        "midsole, outsole and traction dimensions",
    ],
    "canvas_shoe": [
        "target foot size and last volume",
        "upper-panel, eyelet and toe-cap template",
        "foxing and outsole dimensions",
    ],
    "slipper": [
        "target foot length and width",
        "upper-band fit and entry clearance",
        "sole thickness, contact area and traction dimensions",
    ],
    "bicycle": ["wheel size and wheelbase", "frame size", "rider clearance and steering range"],
    "stroller": ["occupant envelope", "wheelbase", "folded size and caregiver handle height"],
    "wheelchair": ["seat width and depth", "wheel position", "footrest and transfer clearance"],
    "trolley": ["platform size", "rated load", "handle height and turning radius"],
    "dining_chair": [
        "seat height and depth",
        "back angle",
        "leg spread and dining-table clearance",
    ],
    "chair": ["seat height and depth", "back angle", "leg spread and human clearance"],
    "sofa": ["seat height and depth", "occupant count", "module and delivery dimensions"],
    "table": ["top height and span", "leg clearance", "target user or equipment envelope"],
    "cabinet": [
        "overall envelope",
        "door and drawer clearance",
        "shelf load and anti-tip position",
    ],
    "coffee_table": [
        "top height, width, depth and span",
        "leg spread, support and sofa clearance",
        "drawer, shelf and human-movement clearance",
    ],
    "bookshelf": [
        "overall envelope and shelf spacing",
        "shelf span, load and panel thickness",
        "base, back and wall anti-tip position",
    ],
    "bedside_table": [
        "overall envelope and target bed height",
        "drawer or door clearance",
        "base, back, cable and bedside reach dimensions",
    ],
    "body_wrap": [
        "exact vehicle and trim",
        "panel boundaries",
        "bleed, seam and protected-zone clearance",
    ],
    "window_film": [
        "exact glazing templates",
        "visible-light transmission target",
        "sensor-window clearance",
    ],
    "car_floor_mat": [
        "exact vehicle, model year and cabin configuration",
        "each floor template and anchor position",
        "pedal, seat-rail and edge clearances",
    ],
    "car_seat_cover": [
        "exact vehicle, model year and seat configuration",
        "every seat, headrest and opening template",
        "airbag, belt, ISOFIX, sensor and adjustment clearances",
    ],
    "car_sunshade": [
        "exact vehicle and glazing template",
        "mirror, camera and sensor cutouts",
        "folded, rolled and stored dimensions",
    ],
    "snowboard": [
        "exact board model, length and width",
        "nose, tail and insert-hole template",
        "top-sheet, base, edge and bleed boundaries",
    ],
    "skateboard_deck": [
        "exact deck length, width and wheelbase",
        "nose, tail and truck-hole template",
        "top, bottom and edge bleed boundaries",
    ],
    "yoga_mat": [
        "finished length, width and thickness",
        "print and trim boundaries",
        "contact, traction and roll dimensions",
    ],
    "ebike": [
        "exact certified base model, frame and wheel size",
        "rider fit, steering and braking clearances",
        "battery, motor, cable, light and charging interfaces",
    ],
    "kick_scooter": [
        "deck, wheelbase and handlebar range",
        "steering, brake and rider clearances",
        "folding hinge, dual-lock and grip dimensions",
    ],
}

_REQUIRED_VIEWS = {
    "wedding_ring": [
        "paired front three-quarter macro",
        "both side profiles",
        "both inner bands and undersides",
        "two-hand wearing scale",
    ],
    "ring": [
        "front three-quarter macro",
        "side profile",
        "inner band and underside",
        "on-hand scale",
    ],
    "necklace": ["full necklace layout", "on-neck scale", "pendant macro", "clasp detail"],
    "earwear": ["paired front view", "side and post or hook detail", "on-ear scale"],
    "bracelet": ["full layout", "on-wrist scale", "closure or hinge detail"],
    "bedside_lamp": ["light off product view", "light on bedside scene", "switch and cable detail"],
    "desk_lamp": [
        "light off product view",
        "task-lighting scene",
        "adjustment range and joint detail",
    ],
    "pendant_lamp": [
        "light-off product view",
        "installed daylight and night scene",
        "ceiling mount and suspension detail",
        "light-distribution view",
    ],
    "floor_lamp": [
        "light-off product view",
        "installed room and human-scale view",
        "base, switch and cable detail",
        "light-distribution view",
    ],
    "wall_lamp": [
        "light-off product view",
        "installed daylight and night scene",
        "wall mount and wiring detail",
        "light-distribution view",
    ],
    "throw_pillow": [
        "front, back and side board",
        "sofa and human scale",
        "zipper, seam and material macro",
    ],
    "bedding_set": [
        "complete labelled set board",
        "made-bed room view",
        "opening, seam and print-registration detail",
    ],
    "rug": [
        "full top pattern view",
        "room and furniture scale",
        "edge, pile and anti-slip macro",
    ],
    "curtain": [
        "closed and open paired panels",
        "installed daylight and night room view",
        "header, seam and hem detail",
    ],
    "pet_apparel": [
        "equal-scale front and back board",
        "correct target-pet worn view",
        "walking movement state",
        "closure and clearance detail",
    ],
    "pet_collar_harness": [
        "laid-flat complete product board",
        "correct target-pet fit",
        "walking and restrained state",
        "buckle, adjustment and load-point macro",
    ],
    "pet_bed": [
        "top and side product board",
        "correct target-pet resting scale",
        "entry and removable-cover state",
        "seam, fill and anti-slip macro",
    ],
    "pet_bowl": [
        "top and side product board",
        "correct target-pet eating scale",
        "filled and empty state",
        "rim, interior and anti-slip base macro",
    ],
    "watch": [
        "front, side and case-back board",
        "on-wrist scale",
        "crown, lug, crystal and clasp macro",
        "readable dial state",
    ],
    "watch_strap": [
        "laid-flat long and short pieces",
        "installed exact-watch view",
        "on-wrist scale",
        "lug, hole, buckle and clasp macro",
    ],
    "eyeglass_frame": [
        "front, side and folded board",
        "correct face-fit view",
        "hinge, nose and lens-groove macro",
    ],
    "sunglasses": [
        "front, side and folded board",
        "correct face-fit view",
        "lens transmission appearance",
        "hinge, nose and lens-edge macro",
    ],
    "baseball_cap": [
        "front, back and side board",
        "on-head scale",
        "embroidery, seam, brim and closure macro",
    ],
    "beanie": [
        "front and back flat board",
        "on-head scale",
        "knit, fold and crown-decrease macro",
    ],
    "ski_apparel": [
        "equal-scale front and back board",
        "three-quarter worn view",
        "ski movement state",
        "construction detail",
    ],
    "chinese_wedding": [
        "equal-scale front and back garment board",
        "full-body worn front three-quarter",
        "ceremony movement state",
        "embroidery and closure macro",
    ],
    "formalwear": [
        "equal-scale front and back garment board",
        "full-body worn view",
        "standing and seated movement state",
        "construction and material macro",
    ],
    "daily_apparel": [
        "equal-scale front and back garment board",
        "full-body daily worn view",
        "closure, pocket and fabric detail",
    ],
    "fashion_outerwear": [
        "equal-scale front and back garment board",
        "layered full-body worn view",
        "street-use movement state",
        "material and hardware macro",
    ],
    "personalized_top": [
        "equal-scale front and back garment board",
        "full-body worn view",
        "print or embroidery macro",
    ],
    "commute_bag": [
        "front, back and side board",
        "open capacity view",
        "carrying scale",
        "strap and closure detail",
    ],
    "tote": ["front, back and side board", "open capacity view", "shoulder-carry scale"],
    "backpack": [
        "front, back and side board",
        "open capacity view",
        "back-worn scale",
        "strap detail",
    ],
    "crossbody_bag": [
        "front, back and side board",
        "crossbody wearing scale",
        "open capacity view",
        "strap and hardware detail",
    ],
    "handbag": [
        "front, back and side board",
        "hand-carry scale",
        "open capacity view",
        "craft and hardware macro",
    ],
    "travel_bag": [
        "front, back and side board",
        "loaded capacity view",
        "human carry scale",
        "opening, strap and base detail",
    ],
    "small_leather_goods": [
        "closed and open board",
        "loaded contents state",
        "hand scale",
        "edge, stitch and closure macro",
    ],
    "phone_case": [
        "the same exact phone installed, full back view with identical camera module and artwork",
        "the same installed phone in rear three-quarter view with a complete continuous backplate",
        "the same installed phone front view with an ordinary clear or black display; artwork "
        "visible only on the physical case edge, never on the screen",
        "camera, button, microphone, speaker and port macro from the same exact model",
        "truthful hand scale",
    ],
    "laptop_sleeve": [
        "front, back and side board",
        "exact device inserted view",
        "open state",
        "padding and closure macro",
    ],
    "tablet_case": [
        "front, back and side board",
        "exact installed-device view",
        "stand and open state",
        "camera, port, hinge and stylus detail",
    ],
    "earbud_case": [
        "the same exact charging case installed in the protective shell, closed three-quarter "
        "view",
        "the same exact protected charging case open with the original interior and correct "
        "earbud count visible",
        "upper-lower split line, rear hinge, charging port, indicator and pairing-control macro "
        "from the same product",
    ],
    "mug": [
        "front, back and full-wrap board",
        "hand scale",
        "filled use scene",
        "glaze and print-seam macro",
    ],
    "tumbler": [
        "front, back and full-wrap board",
        "lid, seal and straw detail",
        "hand and cup-holder scale",
        "lifestyle scene",
    ],
    "water_bottle": [
        "front, back and full-wrap board",
        "lid, seal and carry detail",
        "hand scale",
        "activity scene",
    ],
    "jewelry_box": [
        "closed and open sequence",
        "target jewelry inserted view",
        "hand scale",
        "insert, hinge and material macro",
    ],
    "wedding_favor_box": [
        "closed and open sequence",
        "complete contents layout",
        "carrying scale",
        "assembly and wedding-context view",
    ],
    "gift_box": [
        "closed three-quarter view",
        "open sequence",
        "insert and contents view",
        "dieline-ready structure view",
    ],
    "package": [
        "front and back pack view",
        "opening and contents relation",
        "shelf and shipping scale",
    ],
    "shoe": ["matched pair", "lateral profile", "top and outsole view", "on-foot scale"],
    "sneaker": [
        "matched pair board",
        "lateral, top and outsole views",
        "on-foot walking scale",
        "upper, closure and sole macro",
    ],
    "canvas_shoe": [
        "matched pair board",
        "lateral, top and outsole views",
        "on-foot scale",
        "print, seam and foxing macro",
    ],
    "slipper": [
        "matched pair board",
        "top, side and outsole views",
        "on-foot scale",
        "upper connection and traction macro",
    ],
    "bicycle": [
        "full drive-side profile",
        "front three-quarter",
        "rider scale",
        "drivetrain and brake detail",
    ],
    "stroller": [
        "open use state",
        "caregiver scale",
        "folding sequence",
        "restraint and brake detail",
    ],
    "wheelchair": [
        "full side and three-quarter",
        "seated human scale",
        "transfer clearance",
        "brake and footrest detail",
    ],
    "trolley": [
        "loaded use state",
        "human scale",
        "parking and folding state",
        "wheel and brake detail",
    ],
    "dining_chair": ["front three-quarter", "side profile", "human seated scale", "joinery detail"],
    "chair": ["front three-quarter", "side profile", "human seated scale", "joinery detail"],
    "sofa": [
        "front three-quarter",
        "side profile",
        "seated human scale",
        "module and upholstery detail",
    ],
    "table": ["front three-quarter", "side profile", "seated-use scale", "connection detail"],
    "cabinet": [
        "closed three-quarter",
        "open storage state",
        "human scale",
        "hardware and anti-tip detail",
    ],
    "coffee_table": [
        "front, side and three-quarter",
        "sofa and human scale",
        "joint, edge and material macro",
    ],
    "bookshelf": [
        "front, side and three-quarter",
        "loaded room and human scale",
        "joint, back and anti-tip detail",
    ],
    "bedside_table": [
        "closed and open board",
        "bedside room scale",
        "drawer, hardware, back and cable detail",
    ],
    "body_wrap": [
        "same vehicle front three-quarter",
        "same vehicle full driver-side profile",
        "same vehicle rear three-quarter",
    ],
    "window_film": [
        "same vehicle daylight exterior",
        "same vehicle night visibility",
        "cabin-to-outside visibility",
    ],
    "car_floor_mat": [
        "complete labelled set board",
        "same exact vehicle installed set",
        "driver pedal and anchor clearance",
        "seat-rail and edge detail",
    ],
    "car_seat_cover": [
        "complete labelled seat set",
        "same exact vehicle installed set",
        "front and rear occupant scale",
        "airbag, belt, ISOFIX and adjustment detail",
    ],
    "car_sunshade": [
        "flat exact template board",
        "same parked vehicle installed view",
        "mirror and sensor clearance",
        "folded or rolled storage state",
    ],
    "snowboard": [
        "same board top and base board",
        "binding-installed view",
        "rider and snow-use scale",
        "insert, edge and finish macro",
    ],
    "skateboard_deck": [
        "same deck top and bottom board",
        "complete truck-and-wheel setup",
        "rider scale",
        "truck-hole, edge and finish macro",
    ],
    "yoga_mat": [
        "full flat pattern view",
        "rolled and unrolled state",
        "human exercise scale",
        "surface, edge and anti-slip macro",
    ],
    "ebike": [
        "full drive-side profile",
        "front three-quarter",
        "rider scale",
        "battery, motor, brake, light and control detail",
    ],
    "kick_scooter": [
        "side and front three-quarter",
        "rider scale",
        "open and folded state",
        "brake, steering and dual-lock detail",
    ],
}

_FAMILY_OUTPUTS: dict[
    str, tuple[list[PresentationOutputKind], PresentationOutputKind]
] = {
    "jewelry": (["model_display", "scene", "poster"], "model_display"),
    "apparel": (["model_display", "scene", "poster"], "model_display"),
    "bag": (["model_display", "scene", "poster"], "model_display"),
    "wearable_accessory": (["model_display", "scene", "poster"], "model_display"),
    "footwear": (["model_display", "scene", "poster"], "model_display"),
}

_MODEL_DIRECTIONS = {
    "jewelry": (
        "Use the correct wearing area, truthful scale and a clear view of closures and "
        "paired relationships."
    ),
    "apparel": (
        "Use one natural full-body pose that preserves fit, silhouette, front or back "
        "placement and functional ease."
    ),
    "bag": (
        "Use one natural carrying pose that preserves scale, opening, strap routing and "
        "load-bearing structure."
    ),
    "wearable_accessory": (
        "Use the exact wearing area at truthful scale and preserve fit, visibility, closures, "
        "adjustment and all structural connections."
    ),
    "footwear": (
        "Show the correct matched pair on feet at truthful scale without changing upper, "
        "sole or closure geometry."
    ),
}

_SCENE_DIRECTIONS = {
    "jewelry": (
        "Use a restrained luxury scene with truthful wearing scale and macro material detail."
    ),
    "apparel": "Use a credible lifestyle or performance setting suited to the garment's real use.",
    "bag": "Show carrying scale, access and one believable commute, travel or lifestyle use state.",
    "device_accessory": (
        "Show the exact device installed at truthful scale with every opening, hinge and "
        "operating state visibly aligned."
    ),
    "drinkware": (
        "Show truthful hand scale, lid or handle function and uninterrupted wrap continuity "
        "in a credible drinking context."
    ),
    "home_textile": (
        "Show the complete product or set at truthful room scale while preserving exact panel, "
        "seam, pattern and material behavior."
    ),
    "pet_accessory": (
        "Show the exact product on the correct pet body type in a calm, anatomically credible "
        "use state that proves fit, clearance and safety."
    ),
    "wearable_accessory": (
        "Show restrained human-scale use and macro construction detail without inventing "
        "performance, optical, horological or protective claims."
    ),
    "lighting": "Show believable room scale and both product form and usable light behavior.",
    "packaging": (
        "Show closure, opening sequence, contents scale and a credible gifting or retail context."
    ),
    "footwear": "Show realistic fit, stance and a use context suited to the shoe.",
    "furniture": (
        "Show truthful room and human scale while keeping every visible support and joint "
        "unchanged."
    ),
    "vehicle_wrap": (
        "Show one exact vehicle in a clean automotive setting with the exact panel or glazing "
        "map preserved."
    ),
    "vehicle_accessory": (
        "Show the complete product set installed in one exact vehicle configuration with all "
        "anchors, controls, occupant and safety clearances visible."
    ),
    "sport_equipment": (
        "Show the exact surface design first as a complete template view, then in one truthful "
        "installed or athletic use state."
    ),
    "mobility": (
        "Show correct human scale and one credible operating state while preserving every "
        "safety structure."
    ),
}

_SUBCATEGORY_SCENE_DIRECTIONS = {
    "phone_case": (
        "Show one exact installed phone in a restrained hand or desk scene. Preserve the same "
        "camera module, case edge, cutouts and exact surface design. If the display is visible, "
        "it must be a normal clear or black phone screen and must never repeat the back-case "
        "artwork."
    ),
    "earbud_case": (
        "Show one exact protected charging case at truthful hand scale, either closed or naturally "
        "open with the original earbuds and inner charging case visible. Preserve the upper-lower "
        "split, hinge, port, indicator and exact surface design without inventing attachments."
    ),
}

_FAMILY_CLAIMS_NOT_ALLOWED = {
    "device_accessory": [
        "do not claim exact fit, drop protection, charging compatibility or thermal performance "
        "without validation on the exact device",
    ],
    "drinkware": [
        "do not claim food-contact safety, leak resistance, insulation, dishwasher durability "
        "or temperature performance without supplier test evidence",
    ],
    "pet_accessory": [
        "do not claim anti-escape strength, pet safety, food-contact safety, chew resistance or "
        "veterinary benefit without product-specific test evidence",
    ],
    "wearable_accessory": [
        "do not claim optical correction, UV or impact protection, timing accuracy, water "
        "resistance or wearable certification without product-specific test evidence",
    ],
    "vehicle_accessory": [
        "do not claim exact vehicle compatibility, airbag compatibility, pedal safety, fire "
        "performance or sensor compatibility without exact-vehicle validation",
    ],
    "sport_equipment": [
        "do not claim structural performance, competition approval, traction or athletic safety "
        "from a surface design image alone",
    ],
}


def build_professional_contract(capability: CategoryCapability) -> ProfessionalCapabilityContract:
    """Build the shared contract for every currently registered specialist."""

    family = capability.family
    subcategory = capability.subcategory or capability.product_form
    output_kinds, primary_kind = _FAMILY_OUTPUTS.get(family, (["scene", "poster"], "scene"))
    design_zones = _SUBCATEGORY_DESIGN_ZONES.get(
        subcategory, _DESIGN_ZONES.get(family, ["approved visible product surfaces"])
    )
    protected_zones = _SUBCATEGORY_PROTECTED_ZONES.get(
        subcategory, _PROTECTED_ZONES.get(family, ["load-bearing and functional regions"])
    )
    required_views = _REQUIRED_VIEWS.get(
        subcategory, ["front three-quarter product view", "human or environment scale view"]
    )
    risk_tier = _SUBCATEGORY_RISK_TIER.get(
        subcategory, _RISK_TIER.get(family, ProductRiskTier.STANDARD)
    )
    production_readiness = (
        ProductionReadiness.ENGINEERING_REQUIRED
        if risk_tier is ProductRiskTier.HIGH_SAFETY
        else ProductionReadiness.SAMPLE_TEMPLATE_REQUIRED
    )
    identity_locks = [
        "exact product silhouette, proportions and item count",
        "exact visible construction, openings, closures and connections",
        "exact surface design identity, finish, visible depth, edge behavior and placement",
    ]
    fidelity_rules = [
        *identity_locks,
        "preserve exact palette, material behavior, motif identity, placement, scale and "
        "orientation",
        "preserve every protected zone and do not invent product details",
        "change only the approved model, pose, camera, lighting, scene and surrounding layout",
    ]
    forbidden_changes = [
        "product category, silhouette or proportions",
        "visible construction, openings, closures or item count",
        "palette, material identity or finish",
        "surface design identity, visible depth, edge behavior or placement",
        "motif identity, placement, scale or orientation",
        "protected zones or functional clearances",
        "invented logos, text, accessories or product components",
    ]
    return ProfessionalCapabilityContract(
        status=_STATUS.get((family, subcategory), CapabilityStatus.INTERNAL_TEST),
        risk_tier=risk_tier,
        customization=CustomizationProfile(
            modes=_SUBCATEGORY_CUSTOMIZATION_MODES.get(
                subcategory, _CUSTOMIZATION_MODES.get(family, [CustomizationMode.CMF])
            ),
            design_zones=design_zones,
            protected_zones=protected_zones,
            critical_dimensions=_CRITICAL_DIMENSIONS.get(
                subcategory, ["overall product envelope", "human or contents fit"]
            ),
            supplier_inputs=[
                "exact supplier base product or technical template",
                "approved materials, colors and processes",
            ],
        ),
        creative_affordance=CreativeAffordanceProfile(
            allowed_mechanisms=_SUBCATEGORY_CREATIVE_MECHANISMS.get(
                subcategory,
                _FAMILY_CREATIVE_MECHANISMS.get(
                    family,
                    [
                        CreativeMechanism.MOTIF_SCALE_RHYTHM,
                        CreativeMechanism.MATERIAL_CONTRAST,
                    ],
                ),
            ),
            preferred_mechanisms=_SUBCATEGORY_PREFERRED_CREATIVE_MECHANISMS.get(
                subcategory,
                _FAMILY_PREFERRED_CREATIVE_MECHANISMS.get(
                    family, [CreativeMechanism.MATERIAL_CONTRAST]
                ),
            ),
            max_change_depth=_SUBCATEGORY_MAX_CREATIVE_DEPTH.get(
                subcategory,
                _FAMILY_MAX_CREATIVE_DEPTH.get(family, CustomizationMode.CMF),
            ),
            immutable_core=list(
                dict.fromkeys(
                    [
                        "product category and truthful use remain immediately recognizable",
                        "all protected, load-bearing, wearing, opening and safety functions",
                        *protected_zones,
                    ]
                )
            ),
            mutable_zones=design_zones,
            required_state_views=list(
                dict.fromkeys(
                    [
                        *_FAMILY_CREATIVE_STATES.get(
                            family, ["complete product", "truthful use state"]
                        ),
                        *_SUBCATEGORY_CREATIVE_STATES.get(subcategory, []),
                    ]
                )
            )[:20],
            creative_risks=list(
                dict.fromkeys(
                    [
                        "拒绝直接复制参考商品、品牌Logo、角色外观、商业标识或可识别品牌风格资产",
                        "拒绝只在产品上粘贴无关物件或图标来伪装创意；创意机制必须与品类结构、材料或真实使用发生关系",
                        "拒绝同时堆砌三个以上无关创意机制，导致产品身份、功能层级或审美焦点丢失",
                        "拒绝为追求猎奇而牺牲真实尺寸、人体或设备适配、开合、承重、清洁、维修和安全",
                        *_FAMILY_CREATIVE_RISKS.get(family, []),
                    ]
                )
            ),
        ),
        production=ProductionProfile(
            readiness=production_readiness,
            processes=_PROCESSES.get(
                family, ["supplier-specific fabrication and finishing"]
            ),
            supplier_template_required=True,
            sample_validation_required=True,
            handoff_artifacts=[
                "approved multi-view design board",
                "dimension and protected-zone specification",
                "material, color and process specification",
                "supplier template or engineering drawing before production",
            ],
            claims_not_allowed=[
                "do not claim production readiness from a concept image alone",
                "do not claim certification, legal compliance or tested performance without "
                "evidence",
                *_FAMILY_CLAIMS_NOT_ALLOWED.get(family, []),
            ],
        ),
        visual_identity=VisualIdentityProfile(
            silhouette_locks=identity_locks[:1],
            construction_locks=[*identity_locks[1:], *protected_zones],
            motif_locks=[
                "exact motif identity and count",
                "exact placement, scale, orientation and cross-view continuity",
            ],
            required_views=required_views,
        ),
        presentation=CategoryPresentationProfile(
            profile_id=f"presentation.{family}.{subcategory}",
            output_kinds=output_kinds,
            primary_kind=primary_kind,
            model_direction=_MODEL_DIRECTIONS.get(
                family, "Use natural human interaction only when it proves scale and function."
            ),
            scene_direction=_SUBCATEGORY_SCENE_DIRECTIONS.get(
                subcategory,
                _SCENE_DIRECTIONS.get(
                    family, "Use a believable premium use context at truthful scale."
                ),
            ),
            poster_direction=(
                "Use the exact product as the hero, keep clean copy space outside it and never "
                "overlay protected product zones."
            ),
            fidelity_rules=fidelity_rules,
            allowed_changes=[
                "model or user",
                "pose",
                "camera",
                "lighting",
                "scene",
                "surrounding layout",
            ],
            forbidden_changes=forbidden_changes,
        ),
        review=CategoryReviewProfile(
            min_creative_score=(0.90 if subcategory in {"phone_case", "earbud_case"} else 0.85),
            min_user_intent_score=0.90,
            min_aesthetic_score=0.85,
            min_presentation_fidelity=(
                0.95
                if risk_tier is ProductRiskTier.HIGH_SAFETY
                or subcategory in {"phone_case", "earbud_case"}
                else 0.93
            ),
            hard_constraints_must_pass=True,
            structure_must_pass=True,
            visible_rejection_cues=list(dict.fromkeys(capability.visual_risk_checks)),
        ),
    )
