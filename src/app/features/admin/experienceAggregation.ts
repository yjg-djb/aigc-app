type ExperienceAggregation = Record<string,unknown>;

function finiteCount(value:unknown):number{
  return typeof value==="number"&&Number.isFinite(value)&&value>=0?Math.floor(value):0;
}

export function experienceAggregationLabel(aggregation:ExperienceAggregation):string{
  if(aggregation.source!=="minute_histogram")return "原始样本精确百分位";
  const resolution=finiteCount(aggregation.windowResolutionSeconds)||60,samples=finiteCount(aggregation.sampleCount);
  return `分钟直方图，百分位按桶上界估算，${resolution} 秒分辨率，${samples} 个样本`;
}
