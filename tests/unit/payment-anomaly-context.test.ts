import { describe,expect,it } from "vitest";

import {
  decodePaymentAnomalyCursor,encodePaymentAnomalyCursor,normalizePaymentAnomalyQuery,normalizePaymentAnomalyWindowDays,
} from "../../server/context/payment.ts";

const eventId="94000000-0000-4000-8000-000000000001";

describe("payment anomaly read boundaries",()=>{
  it("preserves PostgreSQL microseconds in a versioned scope-bound cursor",()=>{const at="2026-08-30T00:00:00.123456Z",cursor=encodePaymentAnomalyCursor(at,eventId,"late_succeeded");expect(decodePaymentAnomalyCursor(cursor,"late_succeeded")).toEqual({at,id:eventId});expect(()=>decodePaymentAnomalyCursor(cursor,"amount_mismatch")).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_CURSOR_INVALID"}));});

  it("enforces exact anomaly scopes and strict 1 to 50 page sizes",()=>{expect(normalizePaymentAnomalyQuery({outcome:null,cursor:null,limit:null})).toEqual({outcome:"all",cursor:null,limit:20});expect(()=>normalizePaymentAnomalyQuery({outcome:"succeeded",cursor:null,limit:20})).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_SCOPE_INVALID"}));for(const limit of [0,51,1.5,"many"]){expect(()=>normalizePaymentAnomalyQuery({outcome:"all",cursor:null,limit})).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_LIMIT_INVALID"}));}});

  it("bounds summary windows to 1 through 90 whole days",()=>{expect(normalizePaymentAnomalyWindowDays(null)).toBe(30);expect(normalizePaymentAnomalyWindowDays("90")).toBe(90);for(const days of [0,91,2.5,"forever"]){expect(()=>normalizePaymentAnomalyWindowDays(days)).toThrowError(expect.objectContaining({code:"PAYMENT_ANOMALY_WINDOW_INVALID"}));}});
});
