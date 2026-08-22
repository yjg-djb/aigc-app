export type TabRoute = "/discover" | "/create" | "/studio" | "/market" | "/profile";

export type AppRoute =
  | TabRoute
  | `/product/${string}`
  | `/result/${string}`
  | "/orders"
  | "/route-check";

export const tabRoutes: ReadonlyArray<{ key: string; label: string; path: TabRoute }> = [
  { key: "discover", label: "首页", path: "/discover" },
  { key: "create", label: "创作", path: "/create" },
  { key: "studio", label: "展示", path: "/studio" },
  { key: "market", label: "市场", path: "/market" },
  { key: "profile", label: "我的", path: "/profile" },
];
