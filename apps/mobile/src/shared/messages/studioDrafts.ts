export const studioDraftCopy = {
  open: "展示草稿", empty: "还没有生成的搭配展示", loading: "正在读取展示草稿", more: "加载更多", retry: "重新加载",
  unavailable: "作品已过期或不可用", result: "搭配展示", scene: "场景展示", generating: "正在生成展示", generated: "展示已生成",
  previewOnly: "本地预览不保存展示作品", signIn: "登录查看展示草稿", openWork: (title: string) => `打开${title}`,
  readyBadge: "可查看", expiredBadge: "已过期",
  noAvailable: "当前没有可直接打开的展示作品",
  noAvailableHint: "较早的展示记录已超过保留有效期，可展开下方历史查看。",
  expiredToggle: (count: number, expanded: boolean) => `${expanded ? "收起" : "查看"}已过期记录（${count}）`,
} as const;
