import { describe,expect,it } from "vitest";

import {
  decodePlatformQueueCursor,
  encodePlatformQueueCursor,
  normalizePlatformQueuePageSize,
  paginatePlatformQueue,
} from "../../server/services/platform-queue-pagination.mjs";

const rows=[
  { id:"case-d",created_at:"2026-07-31T10:00:00.000Z" },
  { id:"case-c",created_at:"2026-07-31T10:00:00.000Z" },
  { id:"case-b",created_at:"2026-07-31T09:00:00.000Z" },
  { id:"case-a",created_at:"2026-07-31T08:00:00.000Z" },
];

describe("platform queue pagination",() => {
  it("keeps a stable descending timestamp and id order without duplicates",() => {
    const first=paginatePlatformQueue(rows,{ limit:2,getAt:item => item.created_at });
    expect(first.items.map(item => item.id)).toEqual(["case-d","case-c"]);
    expect(first.hasMore).toBe(true);

    const cursor=decodePlatformQueueCursor(encodePlatformQueueCursor({
      scope:"content-cases:reported:all",
      at:first.items.at(-1).created_at,
      id:first.items.at(-1).id,
    }),"content-cases:reported:all");
    const second=paginatePlatformQueue(rows,{ cursor,limit:2,getAt:item => item.created_at });
    expect(second.items.map(item => item.id)).toEqual(["case-b","case-a"]);
    expect(second.hasMore).toBe(false);
  });

  it("continues after the same cursor when an earlier queue item changes state",() => {
    const first=paginatePlatformQueue(rows,{ limit:2,getAt:item => item.created_at });
    const cursor=decodePlatformQueueCursor(encodePlatformQueueCursor({
      scope:"content-cases:reported:all",
      at:first.items.at(-1).created_at,
      id:first.items.at(-1).id,
    }),"content-cases:reported:all");
    const afterModeration=rows.filter(item => item.id !== "case-d");
    expect(paginatePlatformQueue(afterModeration,{ cursor,limit:2,getAt:item => item.created_at }).items.map(item => item.id))
      .toEqual(["case-b","case-a"]);
  });

  it("binds a cursor to its filter scope and rejects invalid page sizes",() => {
    const cursor=encodePlatformQueueCursor({
      scope:"product-reviews:pending_review",
      at:"2026-07-31T10:00:00.000Z",
      id:"product-1",
    });
    expect(() => decodePlatformQueueCursor(cursor,"product-reviews:active")).toThrow("游标不正确");
    expect(() => decodePlatformQueueCursor("not-a-cursor","product-reviews:pending_review")).toThrow("游标不正确");
    expect(() => encodePlatformQueueCursor({ scope:"product-reviews:pending_review",at:"2026-07-31T10:00:00.000Z",id:"product-1),status.eq.active" })).toThrow("游标不正确");
    expect(() => normalizePlatformQueuePageSize(0)).toThrow("1 到 50");
    expect(() => normalizePlatformQueuePageSize(51)).toThrow("1 到 50");
    expect(normalizePlatformQueuePageSize(null)).toBe(20);
    expect(normalizePlatformQueuePageSize("50")).toBe(50);
  });
});
