import { MobileApiError } from "../../platform/network/apiError.ts";
export const MARKET_MAX_LOADED = 100;
const MAX_PAGES = 5;
type Page<T> = { readonly items: readonly T[]; readonly nextCursor: string | null };
export type MarketPagedData<T> = Page<T> & { readonly pages: number; readonly capped: boolean; readonly cursors: readonly string[] };
const invalid = () => new MobileApiError({ kind: "protocol", code: "MARKET_PAGE_CURSOR_INVALID", message: "市场分页已变化，请重新读取。" });
function append<T extends { readonly id: string }>(current: MarketPagedData<T> | undefined, page: Page<T>, cursor: string | null): MarketPagedData<T> {
  const cursors = [...(current?.cursors ?? []), ...(cursor ? [cursor] : [])];
  if (page.nextCursor && cursors.includes(page.nextCursor)) throw invalid();
  const seen = new Set(current?.items.map(item => item.id));
  const items = [...(current?.items ?? []), ...page.items.filter(item => { if (seen.has(item.id)) return false; seen.add(item.id); return true; })].slice(0, MARKET_MAX_LOADED);
  const pages = (current?.pages ?? 0) + 1;
  const capped = items.length >= MARKET_MAX_LOADED || pages >= MAX_PAGES && page.nextCursor !== null;
  return { items, pages, capped, cursors, nextCursor: capped ? null : page.nextCursor };
}
/** Re-read the previously loaded window with newly issued cursors, then commit it atomically. Never append a new head to old pages. */
export async function reloadMarketPages<T extends { readonly id: string }>(load: (cursor: string | null) => Promise<Page<T>>, previous?: MarketPagedData<T>): Promise<MarketPagedData<T>> {
  let result: MarketPagedData<T> | undefined;
  const cursors = new Set<string>();
  for (let page = 0; page < Math.min(MAX_PAGES, previous?.pages ?? 1); page++) {
    const cursor = result?.nextCursor ?? null;
    if (cursor) { if (cursors.has(cursor)) throw invalid(); cursors.add(cursor); }
    result = append(result, await load(cursor), cursor);
    if (result.nextCursor === null) break;
  }
  return result!;
}
export async function loadMoreMarketPages<T extends { readonly id: string }>(load: (cursor: string) => Promise<Page<T>>, current: MarketPagedData<T>): Promise<MarketPagedData<T>> {
  if (!current.nextCursor || current.capped) return current;
  const page = await load(current.nextCursor);
  if (page.nextCursor === current.nextCursor) throw invalid();
  return append(current, page, current.nextCursor);
}
