import { describe,expect,it } from "vitest";

import {
  decodePaymentAnomalyCursor,decodePaymentOrphanCursor,decodePaymentQueryBacklogCursor,encodePaymentAnomalyCursor,encodePaymentOrphanCursor,encodePaymentQueryBacklogCursor,normalizePaymentAnomalyQuery,normalizePaymentAnomalyWindowDays,normalizePaymentOrphanQuery,normalizePaymentQueryBacklogQuery,normalizePaymentQueryStaleMinutes,
} from "../../server/context/payment.ts";

const eventId="94000000-0000-4000-8000-000000000001";

describe("payment anomaly read boundaries",()=>{
  it("preserves PostgreSQL microseconds in a versioned scope-bound cursor",()=>{const at="2026-08-30T00:00:00.123456Z",cursor=encodePaymentAnomalyCursor(at,eventId,"late_succeeded");expect(decodePaymentAnomalyCursor(cursor,"late_succeeded")).toEqual({at,id:eventId});expect(()=>decodePaymentAnomalyCursor(cursor,"amount_mismatch")).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_CURSOR_INVALID"}));});

  it("enforces exact anomaly scopes and strict 1 to 50 page sizes",()=>{expect(normalizePaymentAnomalyQuery({outcome:null,cursor:null,limit:null})).toEqual({outcome:"all",cursor:null,limit:20});expect(()=>normalizePaymentAnomalyQuery({outcome:"succeeded",cursor:null,limit:20})).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_SCOPE_INVALID"}));for(const limit of [0,51,1.5,"many"]){expect(()=>normalizePaymentAnomalyQuery({outcome:"all",cursor:null,limit})).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_LIMIT_INVALID"}));}});

  it("bounds summary windows to 1 through 90 whole days",()=>{expect(normalizePaymentAnomalyWindowDays(null)).toBe(30);expect(normalizePaymentAnomalyWindowDays("90")).toBe(90);for(const days of [0,91,2.5,"forever"]){expect(()=>normalizePaymentAnomalyWindowDays(days)).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_WINDOW_INVALID"}));}});

  it("binds orphan cursors to an exact provider scope",()=>{const at="2026-08-30T00:00:00.123456Z",cursor=encodePaymentOrphanCursor(at,eventId,"contract_pay");expect(decodePaymentOrphanCursor(cursor,"contract_pay")).toEqual({at,id:eventId});expect(()=>decodePaymentOrphanCursor(cursor,"other_pay")).toThrowError(expect.objectContaining({code:"PAYMENT_ORPHAN_CURSOR_INVALID"}));expect(normalizePaymentOrphanQuery({provider:null,cursor:null,limit:null})).toEqual({provider:null,cursor:null,limit:20});});

  it("pins query backlog cursors to snapshot, provider and staleness",()=>{const at="2026-08-30T00:00:00.123456Z",asOf="2026-08-30T01:00:00.654321Z",cursor=encodePaymentQueryBacklogCursor(at,eventId,asOf,"contract_pay",15);expect(decodePaymentQueryBacklogCursor(cursor,"contract_pay",15)).toEqual({at,id:eventId,asOf});expect(()=>decodePaymentQueryBacklogCursor(cursor,"contract_pay",30)).toThrowError(expect.objectContaining({code:"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID"}));expect(()=>decodePaymentQueryBacklogCursor(cursor,"other_pay",15)).toThrowError(expect.objectContaining({code:"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID"}));});

  it("strictly bounds payment operations filters and page sizes",()=>{expect(normalizePaymentQueryStaleMinutes(null)).toBe(15);expect(normalizePaymentQueryBacklogQuery({provider:"contract_pay",staleMinutes:"60",cursor:null,limit:"50"})).toEqual({provider:"contract_pay",staleMinutes:60,cursor:null,limit:50});for(const minutes of [0,1_441,1.5,"later"]){expect(()=>normalizePaymentQueryStaleMinutes(minutes)).toThrowError(expect.objectContaining({code:"PAYMENT_QUERY_STALE_MINUTES_INVALID"}));}for(const input of [{provider:"bad/provider",cursor:null,limit:20},{provider:null,cursor:null,limit:51}]){expect(()=>normalizePaymentOrphanQuery(input)).toThrow();}});
});
