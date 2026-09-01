type FunnelAggregation = Record<string,unknown>;

function count(value:unknown):number{return typeof value==="number"&&Number.isFinite(value)&&value>=0?Math.floor(value):0;}
function date(value:unknown):string{return typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/u.test(value)?value:"未知日期";}

export function funnelAggregationLabel(aggregation:FunnelAggregation):string{
  if(aggregation.source!=="daily_rollup")return "统计口径不可用";
  if(aggregation.complete!==true)return "UTC 自然日汇总，覆盖状态不完整";
  const seconds=count(aggregation.windowResolutionSeconds),hours=seconds?Math.max(1,Math.round(seconds/3600)):24;
  return `UTC 自然日汇总，${hours} 小时分辨率，完整覆盖自 ${date(aggregation.coverageStartedAt)}，${count(aggregation.bucketRows)} 个日分组`;
}
