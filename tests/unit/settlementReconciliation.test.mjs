import { describe, expect, it } from "vitest";
import {
  exportSettlementReconciliationCsv,
  parseSettlementStatementCsv,
  settlementStatementFingerprint,
} from "../../server/services/settlement-reconciliation.mjs";

describe("settlement reconciliation statements", () => {
  it("normalizes channel aliases, quoted values and statuses", () => {
    const rows = parseSettlementStatementCsv("渠道流水号,金额,币种,状态,打款时间,结算批次号\r\n\"po_001,part\",100.25,CNY,成功,2026-07-29T10:00:00+08:00,ST001\r\n");
    expect(rows).toEqual([expect.objectContaining({
      source_row:2,
      provider_reference:"po_001,part",
      provider_amount:100.25,
      currency:"CNY",
      provider_status:"paid",
      provider_paid_at:"2026-07-29T02:00:00.000Z",
      batch_no:"ST001",
    })]);
  });

  it("rejects duplicate references and invalid amounts before database writes", () => {
    expect(() => parseSettlementStatementCsv("reference,amount\npo_001,10\npo_001,20\n")).toThrow("渠道流水号重复");
    expect(() => parseSettlementStatementCsv("reference,amount\npo_001,-1\n")).toThrow("金额不正确");
  });

  it("builds stable fingerprints and Excel-compatible CSV exports", () => {
    const input = { provider:"stripe", filename:"statement.csv", rows:[{ provider_reference:"po_1", provider_amount:100 }] };
    expect(settlementStatementFingerprint(input)).toBe(settlementStatementFingerprint(input));
    const csv = exportSettlementReconciliationCsv([{ import_no:"RC1", provider:"stripe", provider_reference:"po,1", batch_no:"ST1", provider_amount:100, internal_amount:90, difference_amount:-10, currency:"CNY", provider_status:"paid", internal_status:"paid", difference_type:"amount_mismatch", created_at:"2026-07-29" }]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("\"po,1\"");
    expect(csv).toContain("金额差异");
  });
});
