import raw from "./chinaRegions.json";

/**
 * Mainland China provinces, cities and districts (31 / 341 / 3,056), names only.
 * Source: china-division 2.7.0 dist/pca-code.json (modood/Administrative-divisions-of-China, National Bureau of
 * Statistics divisions; MIT package, WTFPL repository licence), derived by scripts/china-regions/derive.py.
 * Municipalities list their districts directly: 北京市 › 北京市 › 东城区.
 */
export type ChinaRegionTree = readonly (readonly [string, readonly (readonly [string, readonly string[]])[]])[];
export const chinaRegions = raw as unknown as ChinaRegionTree;

export function citiesOf(province: string): readonly (readonly [string, readonly string[]])[] {
  return chinaRegions.find(([name]) => name === province)?.[1] ?? [];
}

export function districtsOf(province: string, city: string): readonly string[] {
  return citiesOf(province).find(([name]) => name === city)?.[1] ?? [];
}

/** True when all three names come from the list (an address typed by hand, or outside the mainland, is not). */
export function isListedRegion(province: string, city: string, district: string): boolean {
  return districtsOf(province.trim(), city.trim()).includes(district.trim());
}
