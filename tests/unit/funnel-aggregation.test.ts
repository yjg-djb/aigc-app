import { describe,expect,it } from "vitest";
import { funnelAggregationLabel } from "../../src/app/features/admin/funnelAggregation.ts";

describe("funnel aggregation disclosure",()=>{
  it("states the UTC calendar resolution and complete coverage",()=>{expect(funnelAggregationLabel({source:"daily_rollup",complete:true,windowResolutionSeconds:86400,coverageStartedAt:"2026-08-03",bucketRows:12})).toBe("UTC 自然日汇总，24 小时分辨率，完整覆盖自 2026-08-03，12 个日分组");});
  it("does not present missing, partial, or malformed metadata as complete",()=>{expect(funnelAggregationLabel({})).toBe("统计口径不可用");expect(funnelAggregationLabel({source:"daily_rollup",complete:false})).toBe("UTC 自然日汇总，覆盖状态不完整");expect(funnelAggregationLabel({source:"daily_rollup",complete:true,coverageStartedAt:"private",bucketRows:Number.NaN})).toContain("未知日期，0 个日分组");});
});
