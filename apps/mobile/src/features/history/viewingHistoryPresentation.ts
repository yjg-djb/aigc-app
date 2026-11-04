import type { ViewingHistoryEntry } from "../../shared/history/viewingHistoryRepository.ts";

const DAY = 24 * 60 * 60 * 1000;
const startOfDay = (time: number) => { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime(); };
const clock = (date: Date) => `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

/** Local-day grouping of the existing layout: "今天" or "更早". */
export function viewingSection(viewedAt: string, now: number): "today" | "earlier" {
  return Date.parse(viewedAt) >= startOfDay(now) ? "today" : "earlier";
}

/** The card's time line: 今天 09:42 / 昨天 21:05 / 3 天前 / 9月12日. */
export function viewingTimeLabel(viewedAt: string, now: number): string {
  const at = Date.parse(viewedAt), date = new Date(at), days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days <= 0) return `今天 ${clock(date)}`;
  if (days === 1) return `昨天 ${clock(date)}`;
  if (days < 7) return `${days} 天前`;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** Day groups, newest first: 今天, 昨天, then one group per calendar day (11月1日; earlier years add the year). */
export function viewingDayGroups(entries: readonly ViewingHistoryEntry[], now: number): { key: string; title: string; entries: ViewingHistoryEntry[] }[] {
  const groups: { key: string; title: string; entries: ViewingHistoryEntry[] }[] = [];
  for (const entry of entries) {
    const at = Date.parse(entry.viewedAt), date = new Date(at), days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
    const key = days <= 0 ? "today" : days === 1 ? "yesterday" : `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const title = days <= 0 ? "今天" : days === 1 ? "昨天"
      : date.getFullYear() === new Date(now).getFullYear() ? `${date.getMonth() + 1}月${date.getDate()}日` : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
    const group = groups.find(item => item.key === key);
    if (group) group.entries.push(entry); else groups.push({ key, title, entries: [entry] });
  }
  return groups;
}

export function matchesViewingQuery(entry: ViewingHistoryEntry, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase("zh-CN");
  return !normalized || entry.title.toLocaleLowerCase("zh-CN").includes(normalized);
}
