export const productFavoritesCopy = {
  retry: "重试收藏", products: "商品", unavailableProduct: "商品已下架", loading: "正在读取收藏",
  signIn: "登录后查看收藏商品", signInToSave: "请先登录，再收藏商品。",
  empty: "还没有收藏商品", emptyBody: "逛逛市场，收藏心仪的可定制好物", explore: "去市场看看", more: "加载更多",
  listError: "收藏暂时无法读取，点击重试", readError: "暂时无法读取收藏，请重试。",
  uncertain: "收藏结果尚未确认，点击重试会核对同一请求。", invalid: "收藏结果尚未确认，请重试。",
  view: (name: string) => `查看${name}`,
} as const;

export const savedWorksCopy = {
  loading: "正在读取收藏作品",
  signIn: "登录后查看收藏作品",
  empty: "还没有收藏作品",
  emptyBody: "在首页看到喜欢的作品可随时收藏",
  explore: "去首页看看",
  more: "加载更多",
  listError: "收藏作品暂时无法读取，点击重试",
  video: "视频",
  view: (title: string) => `查看${title}`,
} as const;
