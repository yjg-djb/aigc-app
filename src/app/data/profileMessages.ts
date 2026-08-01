import type { NotificationTarget } from "../services/api/types";

type ProfileMessage = {
  cat:string;
  icon:string;
  title:string;
  sub:string;
  time:string;
  unread:boolean;
  target?:NotificationTarget;
};

export const PROFILE_MESSAGES:readonly ProfileMessage[] = [
  { cat:"订单", icon:"📦", title:"猫爪银戒已进入制作阶段", sub:"制作方已确认，预计 7 个工作日完成", time:"刚刚", unread:true },
  { cat:"订单", icon:"🚚", title:"星月项链已发货", sub:"顺丰快递 SF1234567890，预计明天到达", time:"1小时前", unread:true },
  { cat:"创作建议", icon:"✨", title:"作品可以继续优化", sub:"你的草稿「星月吊坠」有一条新的视觉建议", time:"昨天", unread:true },
  { cat:"作品", icon:"✅", title:"作品已发布", sub:"「猫爪银戒 · 极简版」已出现在你的展示空间", time:"昨天", unread:false },
  { cat:"互动", icon:"🎨", title:"有人定制了你的作品", sub:"Li Ming 基于「猫爪银戒」定制了新版本", time:"昨天", unread:false },
  { cat:"互动", icon:"🛒", title:"有人购买了你的作品", sub:"Chen Xiao 购买了「极简耳饰套装」¥560", time:"2天前", unread:false, target:{ type:"product",resource_id:"4",comment_id:null } },
  { cat:"互动", icon:"❤️", title:"Zhang Wei 收藏了你的作品", sub:"猫爪银戒 · 极简版 被收藏了", time:"2天前", unread:false, target:{ type:"product",resource_id:"1",comment_id:null } },
  { cat:"通知", icon:"🔔", title:"平台公告", sub:"新增树脂材质支持，快去试试吧！", time:"3天前", unread:false },
  { cat:"客服", icon:"💬", title:"客服回复", sub:"关于您咨询的戒指尺寸问题已有答复", time:"3天前", unread:false },
] as const;

export const PROFILE_UNREAD_COUNT = PROFILE_MESSAGES.filter(message => message.unread).length;
