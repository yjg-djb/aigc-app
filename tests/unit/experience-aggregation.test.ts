import { describe,expect,it } from "vitest";
import { experienceAggregationLabel } from "../../src/app/features/admin/experienceAggregation.ts";

describe("experience aggregation disclosure",()=>{
  it("states the bounded approximation and sample count in readable text",()=>{
    expect(experienceAggregationLabel({source:"minute_histogram",windowResolutionSeconds:60,sampleCount:6001})).toBe("分钟直方图，百分位按桶上界估算，60 秒分辨率，6001 个样本");
  });

  it("does not render non-finite server metadata",()=>{
    expect(experienceAggregationLabel({source:"minute_histogram",windowResolutionSeconds:Number.NaN,sampleCount:Number.POSITIVE_INFINITY})).toBe("分钟直方图，百分位按桶上界估算，60 秒分辨率，0 个样本");
    expect(experienceAggregationLabel({source:"raw_exact"})).toBe("原始样本精确百分位");
  });
});
