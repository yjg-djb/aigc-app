export type ProductEntryKey = "discover" | "create" | "studio" | "market" | "profile";

export type ProductEntry = {
  key: ProductEntryKey;
  label: string;
  accessibilityLabel: string;
};

export const PRODUCT_ENTRIES: readonly ProductEntry[] = [
  { key: "discover", label: "首页", accessibilityLabel: "进入首页" },
  { key: "create", label: "创作", accessibilityLabel: "进入创作" },
  { key: "studio", label: "展示", accessibilityLabel: "进入展示" },
  { key: "market", label: "市场", accessibilityLabel: "进入市场" },
  { key: "profile", label: "我的", accessibilityLabel: "进入我的" },
];
