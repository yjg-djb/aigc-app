export const creationDraftCopy = {
  open: "创作草稿", close: "关闭草稿", empty: "还没有创作草稿", loading: "正在加载草稿…", more: "更多草稿", retry: "重试",
  error: "草稿暂时无法加载，请重试", saveError: "草稿尚未保存，请重试", conflict: "此草稿已在其他设备更新，当前输入仍保留在本机",
  pending: "这条描述的发送结果待确认，请重试读取草稿",
  unavailable: "草稿服务尚未启用，当前输入仍保留在本机", local: "待保存", unnamed: "尚未发送的创作", login: "登录后查看草稿",
  filterAll: "全部", filterActive: "进行中", statusActive: "可继续", statusBlank: "未发送",
  emptyActive: "还没有已发送或填写过的创作草稿",
  count: (total: number) => `共 ${total} 条记录`,
  points: (cost: number | undefined, remaining: number | null | undefined) => `（消耗 ${cost ?? "—"} 积分 · 剩余 ${remaining ?? "—"}）`,
} as const;
