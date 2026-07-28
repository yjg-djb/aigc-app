export type ProfileIdentity = {
  displayName: string;
  email?: string;
  avatarUrl: string;
  isDemo: boolean;
};

export type WorkStatus = "创作中"|"已生成场景"|"待发布"|"已发布"|"已购买";
