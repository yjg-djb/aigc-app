export type MarketNativeList = { readonly restores: number[]; scroll: (offset: number) => void; drag: (offset: number) => void; contentSize: (height: number) => void; layout: (height: number) => void };
export const marketNativeLists = new Map<string, MarketNativeList>();
