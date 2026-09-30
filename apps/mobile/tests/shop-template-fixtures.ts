import type { CreateTemplate } from "../src/features/create/CreatePanels";
export const testShopTemplates: CreateTemplate[] = [
  { id: "lava", productId: "80000000-0000-4000-8000-000000000801", title: "熔岩雪脊滑雪服", productType: "滑雪服", source: "测试店铺", sourceType: "随机推荐", category: "recommended", image: { uri: "https://synthetic.invalid/lava.png" } },
  { id: "glacier", productId: "80000000-0000-4000-8000-000000000802", title: "极昼冰川滑雪服", productType: "滑雪服", source: "测试店铺", sourceType: "随机推荐", category: "recommended", image: { uri: "https://synthetic.invalid/glacier.png" } },
];
export const testShopCatalog = { mode: "recommended" as const, setMode: () => {}, query: "", setQuery: () => {}, requiresLogin: false, items: testShopTemplates, nextCursor: null, loading: false, error: null, more: async () => {}, retry: () => {}, shuffle: () => {} };
