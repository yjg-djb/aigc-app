import {
  FASHION_COLLECTION_PRODUCTS,
  FASHION_COLLECTION_SHARE_STORIES,
} from "./fashionCollection";
import { IDO_BRAND } from "../brand";

export const TRY_ON_MODEL_OPTIONS = [
  {
    id:"female-bob",
    name:"凌霜",
    meta:"女 · 冷感短发 · 标准站姿",
    img:"/try-on/models/model-female-bob.webp",
  },
  {
    id:"female-braids",
    name:"阿雅",
    meta:"女 · 运动气质 · 标准站姿",
    img:"/try-on/models/model-female-braids.webp",
  },
  {
    id:"male-east-asian",
    name:"景川",
    meta:"男 · 都市简约 · 标准站姿",
    img:"/try-on/models/model-male-east-asian.webp",
  },
  {
    id:"male-olive",
    name:"诺亚",
    meta:"男 · 成熟质感 · 标准站姿",
    img:"/try-on/models/model-male-olive.webp",
  },
] as const;

const CORE_TRY_ON_PRODUCT_CATALOG = [
  {
    id:41,
    title:"夜航几何机能外套",
    type:"服装",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:96,
    price:"¥1,299",
    remixes:328,
    rating:4.9,
    reviews:142,
    material:"三层防水机能尼龙",
    size:"S-XL",
    tag:"可定制",
    story:"黑色建筑分割与冰蓝反光线构成未来感轮廓，可用 AI 重做配色、拼接比例与个人标识，再转化为可生产服装。",
    img:"/try-on/products/technical-shell-black.webp",
  },
  {
    id:42,
    title:"蓝线建筑廓形长外套",
    type:"服装",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:94,
    price:"¥1,499",
    remixes:246,
    rating:4.9,
    reviews:106,
    material:"复合羊毛棉",
    size:"S-L",
    tag:"可定制",
    story:"象牙白茧形长外套以钴蓝滚边勾勒结构，可继续设计领型、衣长、滚边颜色和专属图案。",
    img:"/try-on/products/architectural-coat-ivory.webp",
  },
  {
    id:43,
    title:"暮色渐变飞行夹克",
    type:"服装",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:93,
    price:"¥899",
    remixes:291,
    rating:4.8,
    reviews:118,
    material:"再生缎面尼龙",
    size:"S-XL",
    tag:"可定制",
    story:"深梅紫到琥珀色的渐变与弧形绗缝形成强烈个性，可用 AI 调整色谱、蓬松度和分割纹样。",
    img:"/try-on/products/bomber-plum-amber.webp",
  },
  {
    id:44,
    title:"银线阔腿机能裤",
    type:"裤子",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:92,
    price:"¥699",
    remixes:187,
    rating:4.8,
    reviews:79,
    material:"高密机能斜纹布",
    size:"S-XL",
    tag:"可定制",
    story:"阔腿比例、立体口袋与银色反光线适合男女穿搭，可继续设计裤长、口袋系统和反光图形。",
    img:"/try-on/products/cargo-trousers-graphite.webp",
  },
  {
    id:45,
    title:"电光蓝非对称连衣裙",
    type:"服装",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:95,
    price:"¥1,099",
    remixes:264,
    rating:4.9,
    reviews:96,
    material:"结构缎面 / 欧根纱",
    size:"XS-L",
    tag:"可定制",
    story:"雕塑感单肩与斜向垂褶突出人物线条，可用 AI 改变肩部结构、裙摆层次和主题色。",
    img:"/try-on/products/asymmetric-dress-cobalt.webp",
  },
  {
    id:46,
    title:"液态银雕塑斜挎包",
    type:"箱包",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:90,
    price:"¥599",
    remixes:213,
    rating:4.8,
    reviews:84,
    material:"金属感复合皮革",
    size:"小号 / 肩带可调",
    tag:"可定制",
    story:"不对称折叠包体呈现液态金属感，可继续设计表面纹理、肩带配色和个性化五金。",
    img:"/try-on/products/sculptural-crossbody-silver.webp",
  },
  {
    id:47,
    title:"雾砂结构短夹克",
    type:"服装",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:96,
    price:"¥899",
    remixes:284,
    rating:4.9,
    reviews:112,
    material:"矿砂色机能斜纹布",
    size:"S-XL",
    tag:"可定制",
    story:"矿砂色短廓形与深橄榄模块拼片形成克制的建筑感，可继续设计拼片位置、滚边颜色、口袋系统与个人编号。",
    img:"/try-on/products/cropped-jacket-sand.webp",
  },
  {
    id:48,
    title:"赤焰非对称针织上衣",
    type:"服装",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:95,
    price:"¥659",
    remixes:319,
    rating:4.9,
    reviews:126,
    material:"精纺美丽诺羊毛",
    size:"XS-L",
    tag:"可定制",
    story:"酒红与近黑的单肩缠绕结构让针织拥有雕塑感，可用 AI 调整包裹方式、袖型、流苏长度与渐变比例。",
    img:"/try-on/products/asymmetric-knit-crimson.webp",
  },
  {
    id:49,
    title:"月影金属百褶裙",
    type:"半身裙",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:94,
    price:"¥729",
    remixes:257,
    rating:4.8,
    reviews:91,
    material:"金属感技术缎面",
    size:"XS-L",
    tag:"可定制",
    story:"枪灰金属百褶与午夜蓝内层沿斜向开合，可继续设计裙长、褶宽、内外层配色与个性化图形。",
    img:"/try-on/products/pleated-skirt-gunmetal.webp",
  },
  {
    id:50,
    title:"靛蓝解构阔腿牛仔裤",
    type:"裤子",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:93,
    price:"¥599",
    remixes:301,
    rating:4.8,
    reviews:104,
    material:"重磅靛蓝丹宁",
    size:"S-XL",
    tag:"可定制",
    story:"弧线分割、错位工装袋与蓝色明线让宽腿牛仔更具识别度，可继续设计水洗深度、分割走向和口袋布局。",
    img:"/try-on/products/deconstructed-denim-indigo.webp",
  },
  {
    id:51,
    title:"烟晶半月手提包",
    type:"箱包",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:92,
    price:"¥799",
    remixes:238,
    rating:4.9,
    reviews:88,
    material:"烟灰粒面皮革 / 树脂饰片",
    size:"小号 / 双肩带",
    tag:"可定制",
    story:"半月包体、烟晶饰片与银色弧形手柄构成轻未来轮廓，可继续设计皮革颜色、饰片透明度、肩带和五金。",
    img:"/try-on/products/crescent-bag-smoke.webp",
  },
  {
    id:52,
    title:"星轨流苏项圈",
    type:"项链",
    creator:IDO_BRAND.labStoreName,
    lvl:"Lv.5",
    canProduce:true,
    custom:94,
    price:"¥689",
    remixes:276,
    rating:4.9,
    reviews:97,
    material:"拉丝 925 银 / 钴蓝珐琅",
    size:"38-44cm 可调",
    tag:"可定制",
    story:"交叠银色弧面围合出星轨结构，以钴蓝珐琅和不对称流苏收尾，可继续设计弧片节奏、主题色与纪念刻字。",
    img:"/try-on/products/collar-necklace-star-orbit.webp",
  },
] as const;

export const TRY_ON_PRODUCT_CATALOG = [
  ...CORE_TRY_ON_PRODUCT_CATALOG,
  ...FASHION_COLLECTION_PRODUCTS,
] as const;

export type TryOnCreationTemplate = {
  id: string;
  category: "recommended" | "shop" | "creator" | "saved";
  kind: "jewelry" | "clothing" | "gear";
  icon: string;
  productType: string;
  title: string;
  source: string;
  sourceType: string;
  img: string;
  prompt: string;
  tags: string[];
  attrs: {
    materials?: string[];
    sizes?: string[];
    colors?: [string, string][];
    mainColors?: [string, string][];
    accentColors?: [string, string][];
    positions?: string[];
    engraveLabel?: string;
  };
};

const STANDARD_APPAREL_SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"];

function standardSizeOptions(value: string) {
  const normalized = value.trim().toUpperCase();
  const [start, end, ...rest] = normalized.split("-");
  if (!rest.length && start && end) {
    const startIndex = STANDARD_APPAREL_SIZE_ORDER.indexOf(start);
    const endIndex = STANDARD_APPAREL_SIZE_ORDER.indexOf(end);
    if (startIndex >= 0 && endIndex >= startIndex) {
      return STANDARD_APPAREL_SIZE_ORDER.slice(startIndex, endIndex + 1);
    }
  }
  return value.split(/[、,，/]/).map(option => option.trim()).filter(Boolean);
}

function standardProductPositions(productType: string) {
  if (/裤子/.test(productType)) return ["腰头", "侧缝", "前片", "裤脚"];
  if (/半身裙/.test(productType)) return ["腰头", "前片", "后片", "裙摆"];
  if (/鞋履/.test(productType)) return ["鞋面", "鞋侧", "后跟", "鞋舌"];
  if (/帽子/.test(productType)) return ["帽身", "帽檐", "侧面", "后部"];
  if (/睡衣/.test(productType)) return ["上衣前片", "上衣后片", "袖口", "裤腿"];
  return ["领口", "胸前", "袖部", "下摆"];
}

function buildCreationTemplate(product: (typeof TRY_ON_PRODUCT_CATALOG)[number], index: number): TryOnCreationTemplate {
  const isJewelry = /项链|戒指|手链|耳饰|吊坠/.test(product.type);
  const isBag = product.type === "箱包";
  const isBottom = /裤子|半身裙/.test(product.type);
  const prompt = isJewelry
    ? `你希望「${product.title}」表达怎样的故事、气质或纪念意义？`
    : isBag
      ? `你希望「${product.title}」陪你出现在哪种生活场景？`
      : isBottom
        ? `你希望「${product.title}」拥有怎样的轮廓、动作感与穿搭气质？`
        : `你希望「${product.title}」穿在身上时，让人感受到怎样的个性？`;
  const tags = isJewelry
    ? ["重做结构", "主题配色", "纪念刻字", "佩戴效果", "上传参考图"]
    : isBag
      ? ["通勤搭配", "肩带设计", "材质组合", "个性五金", "上传参考图"]
      : isBottom
        ? ["廓形比例", "分割结构", "主题配色", "穿搭试验", "上传参考图"]
        : ["廓形重塑", "结构拼接", "主题配色", "虚拟试穿", "上传参考图"];
  const attrs: TryOnCreationTemplate["attrs"] = isJewelry ? {
    materials:[product.material, "925银", "钛钢", "珐琅"],
    sizes:[product.size, "短款", "标准", "可调节"],
    colors:[["星雾银", "#DDE3EA"], ["钴蓝", "#1746A2"], ["暖金", "#D5A253"], ["黑银", "#4B5563"]],
    engraveLabel:"名字 / 日期",
  } : isBag ? {
    materials:[product.material, "粒面皮革", "技术尼龙", "金属复合材质"],
    sizes:[product.size, "小号", "中号", "大号"],
    mainColors:[["烟晶灰", "#3F434A"], ["矿砂白", "#E8E2D8"], ["钴蓝", "#1746A2"], ["深酒红", "#5E1724"]],
    accentColors:[["银灰", "#CBD5E1"], ["橄榄绿", "#596044"], ["暖金", "#D5A253"], ["电光蓝", "#0EA5E9"]],
    positions:["包身", "翻盖", "肩带", "五金"],
    engraveLabel:"名字 / 包牌",
  } : {
    materials:[product.material],
    sizes:standardSizeOptions(product.size),
    mainColors:[["矿砂白", "#E8E2D8"], ["午夜蓝", "#17213A"], ["深酒红", "#641C2A"], ["炭黑", "#111827"]],
    accentColors:[["钴蓝", "#1746A2"], ["橄榄绿", "#596044"], ["银灰", "#CBD5E1"], ["暗红", "#991B1B"]],
    positions:standardProductPositions(product.type),
    engraveLabel:"名字 / 编号",
  };
  return {
    id:`standard-${product.id}`,
    category:index % 3 === 1 ? "shop" : "recommended",
    kind:isJewelry ? "jewelry" : "clothing",
    icon:isJewelry ? "necklace" : "jacket",
    productType:product.type,
    title:product.title,
    source:product.creator,
    sourceType:"标准试穿模板",
    img:product.img,
    prompt,
    tags,
    attrs,
  };
}

export const TRY_ON_CREATION_TEMPLATES: TryOnCreationTemplate[] = TRY_ON_PRODUCT_CATALOG.map(buildCreationTemplate);

const CORE_TRY_ON_SHARE_STORIES = [
  { productId:47, id:"standard-style-47", title:"矿砂与橄榄的城市短夹克", desc:"先从标准试穿素材出发，再用 AI 调整拼片、滚边和个人编号。", tag:"标准试穿灵感", likes:428, comments:52, height:292, location:"AI 穿搭实验室" },
  { productId:48, id:"standard-style-48", title:"把针织做成会流动的结构", desc:"非对称包裹与流苏会随姿态变化，适合继续生成你的专属穿搭版本。", tag:"设计师共创", likes:516, comments:67, height:304, location:"数字造型间" },
  { productId:49, id:"standard-style-49", title:"银灰百褶的动态光影", desc:"它既是可试穿的下装，也是可以重新设计褶宽、裙摆和内层色彩的数字底稿。", tag:"下装试穿", likes:391, comments:43, height:310, location:"虚拟试衣间" },
  { productId:50, id:"standard-style-50", title:"一条牛仔裤的解构实验", desc:"在标准版型上改变分割曲线、工装袋与水洗深度，快速得到只属于你的牛仔裤。", tag:"版型改造", likes:467, comments:58, height:318, location:"AI 丹宁工坊" },
  { productId:51, id:"standard-style-51", title:"烟晶半月包的通勤提案", desc:"先看完整包型，再设计皮革、烟晶饰片、手柄和肩带的组合。", tag:"配饰搭配", likes:352, comments:39, height:286, location:"数字配饰间" },
  { productId:52, id:"standard-style-52", title:"把一段星轨戴在颈间", desc:"从拉丝银弧和钴蓝轨道开始，继续加入属于你的节奏、颜色与纪念信息。", tag:"珠宝共创", likes:489, comments:61, height:298, location:"AI 珠宝工作室" },
] as const;

export const TRY_ON_SHARE_STORIES = [
  ...CORE_TRY_ON_SHARE_STORIES,
  ...FASHION_COLLECTION_SHARE_STORIES,
] as const;

export const TRY_ON_STANDARD_WORKS = TRY_ON_PRODUCT_CATALOG.map(product => ({
  id:product.id,
  title:product.title,
  type:product.type,
  tag:"标准试穿素材",
  desc:`已按虚拟试穿规范处理，可选择数字人预览${product.type === "箱包" ? "上身搭配" : /服装|T恤|长袖|裤子|半身裙|睡衣|滑雪服|帽子|鞋履/.test(product.type) ? "真实穿着" : "佩戴"}效果`,
  img:product.img,
}));

export const TRY_ON_STANDARD_WORK_IDS: ReadonlySet<number> = new Set(
  TRY_ON_STANDARD_WORKS.map(work => work.id),
);
