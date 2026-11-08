export const studioWearableCopy = Object.freeze({
  overall: "整体", hand: "手部", ear: "耳部", neck: "颈部",
  group: "切换展示视角",
  limit: "当前一次最多展示 6 件商品，请先调整已选商品。",
  detailTitle: (name: string) => `生成${name}细节？`,
  detailCost: (name: string, _credits: number) => { void _credits; return `将基于当前整体效果生成${name}细节。`; },
  generateDetail: "生成细节",
});
