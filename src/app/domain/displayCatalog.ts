import {
  TRY_ON_MODEL_OPTIONS,
  TRY_ON_STANDARD_WORK_IDS,
  TRY_ON_STANDARD_WORKS,
} from "../data/tryOnAssets";
import { isValidCreationPayload,type CreatedProductPayload } from "./creation";
import {
  PRODUCT_ASSETS,
  PRODUCTS,
  type ProductItem,
} from "./catalog";
import type { DisplaySubjectKind } from "../utils/displayCompatibility";

export type DisplayWork = {
  id:number;
  title:string;
  type:string;
  tag:string;
  desc:string;
  img:string;
  product?:ProductItem;
};

export type DisplaySubjectOption = {
  id:string;
  name:string;
  meta:string;
  img:string;
};

export const DISPLAY_SUBJECT_OPTIONS:Record<DisplaySubjectKind,DisplaySubjectOption[]> = {
  person:[
    ...TRY_ON_MODEL_OPTIONS,
    { id:"ski",name:"雪场运动模特",meta:"滑雪 · 真人穿搭",img:PRODUCT_ASSETS.ski[4] },
  ],
  vehicle:[
    { id:"vehicle-city",name:"城市轿跑",meta:"外观 · 城市出行",img:PRODUCT_ASSETS.carAccessories[0] },
    { id:"vehicle-premium",name:"高级座舱",meta:"内饰 · 近景搭配",img:"https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=900&h=1200&fit=crop&auto=format" },
  ],
  device:[
    { id:"device-desk",name:"创意桌面",meta:"数码设备 · 桌面使用",img:"https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=900&h=1200&fit=crop&auto=format" },
    { id:"device-mobile",name:"移动设备",meta:"手机 · 随身使用",img:"https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=900&h=1200&fit=crop&auto=format" },
  ],
  sport:[
    { id:"sport-slope",name:"雪场运动主体",meta:"滑雪 · 动态展示",img:PRODUCT_ASSETS.ski[4] },
    { id:"sport-gear",name:"雪山装备场",meta:"装备 · 完整陈列",img:PRODUCT_ASSETS.ski[3] },
  ],
  scene:[
    { id:"scene-lifestyle",name:"生活方式空间",meta:"自然光 · 高级日常",img:"https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85?w=900&h=1200&fit=crop&auto=format" },
    { id:"scene-gift",name:"礼物展示台",meta:"暖光 · 仪式感",img:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1200&fit=crop&auto=format" },
  ],
};

const BASE_CREATED_WORKS:DisplayWork[] = [
  ...TRY_ON_STANDARD_WORKS,
  {
    id:2,title:"星月故事项链",type:"项链",tag:"搭配展示",
    desc:"暖光下的项链佩戴氛围",
    img:"https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?w=900&h=1100&fit=crop&auto=format",
  },
  {
    id:3,title:"流云轻叠手链",type:"手链",tag:"生活方式",
    desc:"适合叠戴的轻盈手腕细节",
    img:"https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=900&h=1100&fit=crop&auto=format",
  },
  {
    id:4,title:"冬日礼物灵感",type:"礼物",tag:"场景展示",
    desc:"礼盒、首饰和故事感的组合",
    img:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format",
  },
  {
    id:8,title:"曜石丝巾扣",type:"服装配饰",tag:"搭配展示",
    desc:"丝巾、包带和外套领口都能使用的配饰模板",
    img:PRODUCT_ASSETS.fashionAccessories[0],
  },
  {
    id:9,title:"星环车载香氛",type:"汽车配饰",tag:"车内场景",
    desc:"车内氛围、名字缩写和香型标签的展示图",
    img:PRODUCT_ASSETS.carAccessories[0],
  },
  {
    id:10,title:"透明磁吸手机壳",type:"电子饰品",tag:"电子饰品",
    desc:"手机壳图案、磁吸环和桌面搭配效果",
    img:PRODUCT_ASSETS.electronics[0],
  },
  {
    id:11,title:"云朵托特包",type:"箱包",tag:"生活方式",
    desc:"通勤、礼物和包带定制的场景展示",
    img:PRODUCT_ASSETS.bags[0],
  },
];

const SAVED_WORKS:DisplayWork[] = [
  {
    id:11,title:"极简耳饰套装",type:"耳饰",tag:"收藏作品",
    desc:"干净的镜面工艺与通勤穿搭",
    img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=900&h=1100&fit=crop&auto=format",
  },
  {
    id:12,title:"礼盒佩戴记录",type:"场景",tag:"收藏场景",
    desc:"适合发布的送礼氛围图",
    img:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format",
  },
  {
    id:13,title:"珍珠叠戴灵感",type:"穿搭",tag:"生活方式",
    desc:"柔和白色系的配饰展示",
    img:"https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=900&h=1100&fit=crop&auto=format",
  },
  {
    id:16,title:"珍珠链条腰饰",type:"服装配饰",tag:"收藏搭配",
    desc:"适合礼物和穿搭内容的配饰灵感",
    img:PRODUCT_ASSETS.fashionAccessories[1],
  },
  {
    id:18,title:"皮革钥匙扣",type:"汽车配饰",tag:"收藏车品",
    desc:"车钥匙、包挂和送礼场景都适合",
    img:PRODUCT_ASSETS.carAccessories[1],
  },
  {
    id:19,title:"星轨耳机保护套",type:"电子饰品",tag:"收藏电子饰品",
    desc:"情侣款和礼物款电子小配件",
    img:PRODUCT_ASSETS.electronics[1],
  },
  {
    id:20,title:"城市通勤斜挎包",type:"箱包",tag:"收藏箱包",
    desc:"包身主色、肩带图案和挂饰搭配",
    img:PRODUCT_ASSETS.bags[1],
  },
];

const RETIRED_DISPLAY_TITLES = new Set([
  "雪线定制滑雪服","极光自由式滑雪板","雪峰机能滑雪裤",
  "极镜一体滑雪头盔","云境机能冲锋衣","山野机能外套",
]);
const SKI_TYPES = new Set(["滑雪服","滑雪裤","滑雪头盔","滑雪板"]);

export function buildDisplayWorkCollections(
  createdProducts:CreatedProductPayload[],
  cartItems:ProductItem[],
) {
  const generatedWorks:DisplayWork[] = createdProducts
    .filter(isValidCreationPayload)
    .filter(payload => !RETIRED_DISPLAY_TITLES.has(payload.item.title))
    .map(payload => ({
      id:10000 + payload.item.id,
      title:payload.item.title,
      type:payload.item.type,
      tag:"AI 定制作品",
      desc:payload.attrs.prompt || `已完成${payload.attrs.material || payload.item.material}版本，可继续生成佩戴或场景展示`,
      img:payload.item.img,
      product:payload.item,
    }));
  const createdWorks=[
    ...generatedWorks,
    ...BASE_CREATED_WORKS.filter(work => (
      !generatedWorks.some(created => created.title === work.title)
    )),
  ].sort((left,right) => (
    Number(right.id >= 10000) - Number(left.id >= 10000)
    || Number(TRY_ON_STANDARD_WORK_IDS.has(right.id)) - Number(TRY_ON_STANDARD_WORK_IDS.has(left.id))
    || Number(SKI_TYPES.has(right.type)) - Number(SKI_TYPES.has(left.type))
  ));
  const cartWorks:DisplayWork[] = cartItems
    .filter(item => !RETIRED_DISPLAY_TITLES.has(item.title))
    .map(item => ({
      id:20000 + item.id,
      title:item.title,
      type:item.type,
      tag:"购物车 · 可生成场景",
      desc:`已加入购物车，可直接生成${["服装","滑雪服","滑雪裤","滑雪头盔"].includes(item.type) ? "穿搭" : "使用"}场景或继续定制`,
      img:item.img,
      product:item,
    }));
  return { createdWorks,savedWorks:[...SAVED_WORKS],cartWorks };
}

export function resolveDisplayProduct(
  work:DisplayWork,
  catalog:ProductItem[]=PRODUCTS,
) {
  return work.product
    ?? catalog.find(product => product.title === work.title)
    ?? catalog.find(product => product.type === work.type);
}
