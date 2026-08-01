import { IDO_BRAND } from "../brand";

export type HomeVideoStoryConfig = {
  id: string;
  productId: number;
  title: string;
  desc: string;
  creator: string;
  creatorMetaName: string;
  cover: string;
  videoUrl: string;
  relatedProductIds: number[];
  tag: string;
  category: string;
  likes: number;
  comments: number;
  height: number;
  duration: string;
  location: string;
  sourceCredit?: string;
  sourceUrl?: string;
  sourceLicenseUrl?: string;
};

const SHARE_VIDEO_ROOT = "/share-videos";
const POSTER_ROOT = `${SHARE_VIDEO_ROOT}/posters`;

export const HOME_VIDEO_STORIES: HomeVideoStoryConfig[] = [
  {
    id:"video-ski-campaign",
    productId:64,
    title:"雪线跃迁：极昼 × 熔岩",
    desc:"真实运动员完成腾跃与高速切雪，白黑雪场造型和熔岩红造型分别关联两套可继续创作的滑雪模板。",
    creator:IDO_BRAND.labStoreName,
    creatorMetaName:"Northline Lab",
    cover:`${POSTER_ROOT}/ski-campaign.webp`,
    videoUrl:`${SHARE_VIDEO_ROOT}/ski-campaign.mp4`,
    relatedProductIds:[64,63],
    tag:"极限雪场",
    category:"滑雪服",
    likes:1328,
    comments:146,
    height:316,
    duration:"00:08",
    location:"高山自由式雪场",
    sourceCredit:"Alex Moliski、Ella Wei / Pexels",
    sourceUrl:"https://www.pexels.com/video/dynamic-freestyle-skiing-jump-in-spring-snow-31940035/",
    sourceLicenseUrl:"https://www.pexels.com/license/",
  },
  {
    id:"video-urban-capsule",
    productId:53,
    title:"黑白轮廓：城市步行造型",
    desc:"真实模特在建筑街区完成行走与转身，白色内搭、黑色外层、深色裤装和短靴映射为可继续创作的四件套。",
    creator:IDO_BRAND.labStoreName,
    creatorMetaName:"Northline Lab",
    cover:`${POSTER_ROOT}/urban-capsule.webp`,
    videoUrl:`${SHARE_VIDEO_ROOT}/urban-capsule.mp4`,
    relatedProductIds:[53,56,58,68],
    tag:"都市造型",
    category:"T恤",
    likes:986,
    comments:119,
    height:308,
    duration:"00:08",
    location:"城市建筑街区",
    sourceCredit:"Leeloo The First / Pexels",
    sourceUrl:"https://www.pexels.com/video/a-woman-wearing-black-and-white-outfit-posing-while-walking-on-street-5901084/",
    sourceLicenseUrl:"https://www.pexels.com/license/",
  },
  {
    id:"video-editorial-motion",
    productId:55,
    title:"海风中的雾紫轮廓",
    desc:"真实模特在海风中展示紫色廓形与身体动态，关联雾紫上装和不对称裙装两件可创作模板。",
    creator:IDO_BRAND.labStoreName,
    creatorMetaName:"Northline Lab",
    cover:`${POSTER_ROOT}/editorial-motion.webp`,
    videoUrl:`${SHARE_VIDEO_ROOT}/editorial-motion.mp4`,
    relatedProductIds:[55,59],
    tag:"造型短片",
    category:"长袖",
    likes:842,
    comments:97,
    height:312,
    duration:"00:08",
    location:"海岸时装片场",
    sourceCredit:"Caleb Lamb / Pexels",
    sourceUrl:"https://www.pexels.com/video/a-young-woman-in-a-lilac-dress-posing-by-the-sea-17672630/",
    sourceLicenseUrl:"https://www.pexels.com/license/",
  },
  {
    id:"video-sleepwear-dawn",
    productId:61,
    title:"把清晨穿成自己的故事",
    desc:"真实模特穿着灰色成套睡衣在晨光空间中自然走动，展示面料垂坠、光泽和完整比例。",
    creator:IDO_BRAND.labStoreName,
    creatorMetaName:"Northline Lab",
    cover:`${POSTER_ROOT}/sleepwear-dawn.webp`,
    videoUrl:`${SHARE_VIDEO_ROOT}/sleepwear-dawn.mp4`,
    relatedProductIds:[61],
    tag:"生活方式",
    category:"睡衣",
    likes:735,
    comments:81,
    height:300,
    duration:"00:08",
    location:"晨光卧室",
    sourceCredit:"KATRIN BOLOVTSOVA / Pexels",
    sourceUrl:"https://www.pexels.com/video/a-woman-modeling-in-sleepwear-6918928/",
    sourceLicenseUrl:"https://www.pexels.com/license/",
  },
];
