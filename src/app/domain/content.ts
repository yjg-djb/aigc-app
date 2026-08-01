import type { ProductItem } from "./catalog";

export type ShareKind = "product" | "scene" | "video";

export type ShareItem = {
  id: string;
  kind: ShareKind;
  product: ProductItem;
  title: string;
  desc: string;
  creator: string;
  creatorId: number | string;
  avatarImg: string;
  cover: string;
  tag: string;
  category: string;
  price: string;
  likes: number;
  comments: number;
  shares?: number;
  viewerLiked?: boolean;
  viewerSaved?: boolean;
  viewerFollowing?: boolean;
  height: number;
  duration?: string;
  location?: string;
  videoUrl?: string;
  relatedProductIds?: readonly number[];
  focusCommentId?:string | null;
};

export const CREATORS = [
  { id:1, name:"Zhang Wei", lvl:"Lv.4", works:34, fans:"2.1k", initials:"ZW", bg:"#DBEAFE" },
  { id:2, name:"Li Ming", lvl:"Lv.3", works:21, fans:"1.4k", initials:"LM", bg:"#EDE9FE" },
  { id:3, name:"Wang Fang", lvl:"Lv.5", works:58, fans:"4.8k", initials:"WF", bg:"#FCE7F3" },
  { id:4, name:"Chen Xiao", lvl:"Lv.2", works:12, fans:"870", initials:"CX", bg:"#D1FAE5" },
  { id:5, name:"Northline Lab", lvl:"Lv.5", works:72, fans:"6.2k", initials:"NL", bg:"#E0F2FE" },
  { id:6, name:"Snowline Gear", lvl:"Lv.4", works:39, fans:"3.4k", initials:"SG", bg:"#ECFDF5" },
] as const;

export const CREATOR_IMGS: Record<string, string> = {
  "Zhang Wei": "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=80&h=80&fit=crop&auto=format",
  "Li Ming": "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=80&h=80&fit=crop&auto=format",
  "Wang Fang": "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=80&h=80&fit=crop&auto=format",
  "Chen Xiao": "https://images.unsplash.com/photo-1599566150163-29194dcaad36?w=80&h=80&fit=crop&auto=format",
  "Liu Yang": "https://images.unsplash.com/photo-1527980965255-d3b416303d12?w=80&h=80&fit=crop&auto=format",
  "Ma Lin": "https://images.unsplash.com/photo-1607746882042-944635dfe10e?w=80&h=80&fit=crop&auto=format",
  "Northline Lab": "https://images.unsplash.com/photo-1551524559-8af4e6624178?w=80&h=80&fit=crop&auto=format",
  "Snowline Gear": "https://images.unsplash.com/photo-1551698618-1dfe5d97d256?w=80&h=80&fit=crop&auto=format",
};

export function getCreatorMeta(name: string) {
  const creator = CREATORS.find(candidate => candidate.name === name) ?? CREATORS[0];
  return {
    ...creator,
    avatarImg: CREATOR_IMGS[name] ?? CREATOR_IMGS["Zhang Wei"],
  };
}
