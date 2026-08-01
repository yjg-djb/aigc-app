const CATEGORY_IDS = {
  jewelry:"61000000-0000-4000-8000-000000000001",
  ring:"61000000-0000-4000-8000-000000000002",
  necklace:"61000000-0000-4000-8000-000000000003",
  apparel:"61000000-0000-4000-8000-000000000004",
  clothing:"61000000-0000-4000-8000-000000000005",
  ski:"61000000-0000-4000-8000-000000000006",
  lifestyle:"61000000-0000-4000-8000-000000000007",
  bag:"61000000-0000-4000-8000-000000000008",
  gift:"61000000-0000-4000-8000-000000000009",
};

const REQUIREMENTS = {
  jewelry:{
    allowed_materials:["925银", "18K金", "铂金", "镀金银", "玫瑰金色", "925银镀金", "珍珠母贝", "银镀金", "天然石"],
    allowed_processes:["激光刻字", "镶嵌", "抛光", "电镀", "珐琅"],
    required_limitations:["不可改变承力结构"],
    required_quality_checks:["边缘无锐角"],
  },
  apparel:{
    allowed_materials:["三层防水面料", "三层防水复合面料", "四向弹力防水面料", "三层防水布", "抓绒内胆", "防泼水尼龙", "轻量软壳", "再生聚酯", "矿砂棉"],
    allowed_processes:["数码印花", "激光切割", "刺绣", "反光热贴", "压胶", "车缝"],
    required_limitations:["不可改变整体版型"],
    required_quality_checks:["图案避开压胶线"],
  },
  lifestyle:{
    allowed_materials:["帆布", "尼龙", "皮革边", "防泼水织物", "铝合金", "硅胶", "植鞣皮", "ABS"],
    allowed_processes:["数码印花", "激光切割", "刺绣", "热压", "车缝"],
    required_limitations:["不可破坏承重与闭合结构"],
    required_quality_checks:["承重连接点通过拉力检查"],
  },
};

export const DEFAULT_PRODUCT_CATEGORIES = [
  { id:CATEGORY_IDS.jewelry, parent_id:null, name:"珠宝饰品", slug:"jewelry", allows_products:false, manufacturing_requirements:REQUIREMENTS.jewelry, status:"active", sort_order:10 },
  { id:CATEGORY_IDS.ring, parent_id:CATEGORY_IDS.jewelry, name:"戒指", slug:"rings", allows_products:true, status:"active", sort_order:11 },
  { id:CATEGORY_IDS.necklace, parent_id:CATEGORY_IDS.jewelry, name:"项链", slug:"necklaces", allows_products:true, status:"active", sort_order:12 },
  { id:CATEGORY_IDS.apparel, parent_id:null, name:"服装与运动", slug:"apparel-sports", allows_products:false, manufacturing_requirements:REQUIREMENTS.apparel, status:"active", sort_order:20 },
  { id:CATEGORY_IDS.clothing, parent_id:CATEGORY_IDS.apparel, name:"服装", slug:"clothing", allows_products:true, status:"active", sort_order:21 },
  { id:CATEGORY_IDS.ski, parent_id:CATEGORY_IDS.apparel, name:"滑雪装备", slug:"ski-equipment", allows_products:true, status:"active", sort_order:22 },
  { id:CATEGORY_IDS.lifestyle, parent_id:null, name:"箱包与礼物", slug:"bags-gifts", allows_products:false, manufacturing_requirements:REQUIREMENTS.lifestyle, status:"active", sort_order:30 },
  { id:CATEGORY_IDS.bag, parent_id:CATEGORY_IDS.lifestyle, name:"箱包", slug:"bags", allows_products:true, status:"active", sort_order:31 },
  { id:CATEGORY_IDS.gift, parent_id:CATEGORY_IDS.lifestyle, name:"礼物推荐", slug:"gifts", allows_products:true, status:"active", sort_order:32 },
];

const attribute = (id, categoryId, key, label, layer, valueType, required, options, sortOrder, unit = null) => ({
  id:`62000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
  category_id:categoryId,
  key,
  label,
  layer,
  value_type:valueType,
  required,
  unit,
  options,
  applies_to_descendants:true,
  status:"active",
  sort_order:sortOrder,
});

export const DEFAULT_CATEGORY_ATTRIBUTES = [
  attribute(1, CATEGORY_IDS.jewelry, "size", "销售尺码", "sales", "select", true, ["10号", "12号", "14号", "16号", "18号"], 10),
  attribute(2, CATEGORY_IDS.jewelry, "material", "主体材质", "display", "select", true, ["925银", "18K金", "镀金银", "玫瑰金色"], 20),
  attribute(3, CATEGORY_IDS.jewelry, "production_process", "制造工艺", "manufacturing", "text", true, [], 30),
  attribute(4, CATEGORY_IDS.jewelry, "engraving", "刻字内容", "ai_editable", "text", false, [], 40),
  attribute(5, CATEGORY_IDS.apparel, "size", "销售尺码", "sales", "select", true, ["XS", "S", "M", "L", "XL", "XXL"], 10),
  attribute(6, CATEGORY_IDS.apparel, "material", "面料与材质", "display", "text", true, [], 20),
  attribute(7, CATEGORY_IDS.apparel, "production_process", "生产工艺", "manufacturing", "text", true, [], 30),
  attribute(8, CATEGORY_IDS.apparel, "design_color", "可编辑配色", "ai_editable", "text", false, [], 40),
  attribute(9, CATEGORY_IDS.lifestyle, "size", "销售规格", "sales", "text", true, [], 10),
  attribute(10, CATEGORY_IDS.lifestyle, "material", "主体材质", "display", "text", true, [], 20),
  attribute(11, CATEGORY_IDS.lifestyle, "production_process", "生产工艺", "manufacturing", "text", true, [], 30),
  attribute(12, CATEGORY_IDS.lifestyle, "personal_mark", "个性标识", "ai_editable", "text", false, [], 40),
  attribute(13, CATEGORY_IDS.apparel, "color", "成品配色", "sales", "select", true, ["石墨黑", "雾岩灰", "冰川白", "钴蓝"], 15),
];
