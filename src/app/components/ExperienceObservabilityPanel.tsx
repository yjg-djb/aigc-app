import {
  Activity,
  CircleCheck,
  Database,
  Gauge,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";

import type {
  ExperienceMetricSummary,
  ExperienceObservabilitySnapshot,
  ObservabilitySloObjective,
} from "../services/api/types";

const ISSUE_LABELS:Record<string,string> = {
  api_error_rate_high:"API 错误率超过关注线",
  api_latency_p95_high:"API P95 延迟超过 2.5 秒",
  cls_p75_high:"页面布局稳定性需要优化",
  frontend_runtime_errors:"检测到前端运行异常",
  interaction_latency_p75_high:"交互响应延迟需要优化",
  lcp_p75_high:"主要内容呈现时间需要优化",
  persistent_storage_unavailable:"持久化观测存储暂不可用，当前已降级为进程内短期汇总",
};

const ROUTE_LABELS:Record<string,string> = {
  auth:"登录与安全",
  checkout:"结算",
  create:"创作",
  display:"展示",
  home:"首页",
  market:"市场",
  merchant:"商家后台",
  order_detail:"订单详情",
  platform:"平台后台",
  product_detail:"商品详情",
  profile:"个人中心",
  unknown:"其他页面",
};

function duration(value:number | null) {
  if (value === null) return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${Math.round(value)}ms`;
}

function cls(value:number | null) {
  return value === null ? "—" : value.toFixed(3);
}

function sloValue(value:number, unit:ObservabilitySloObjective["unit"]) {
  if (unit === "milliseconds") return duration(value);
  if (unit === "seconds") return value >= 60 ? `${Math.round(value / 60)}分钟` : `${Math.round(value)}秒`;
  if (unit === "percent") return `${value}%`;
  if (unit === "ratio") return value.toFixed(3);
  return String(Math.round(value));
}

function sloTone(status:ObservabilitySloObjective["status"]) {
  if (status === "critical") return "bg-rose-50 text-rose-700";
  if (status === "warning") return "bg-amber-50 text-amber-700";
  if (status === "met") return "bg-emerald-50 text-emerald-700";
  return "bg-slate-100 text-slate-500";
}

const SLO_STATUS_LABELS:Record<ObservabilitySloObjective["status"],string> = {
  critical:"严重",
  warning:"关注",
  met:"达标",
  insufficient_data:"待样本",
};

function MetricCell({
  label,
  summary,
  formatter = duration,
}:{
  label:string;
  summary:ExperienceMetricSummary;
  formatter?:(value:number | null)=>string;
}) {
  return (
    <div className="rounded-[13px] bg-white/10 p-2.5">
      <p className="text-[15px] font-extrabold">{formatter(summary.p75)}</p>
      <p className="mt-1 text-[8px] text-white/50">{label} · P75</p>
    </div>
  );
}

export function ExperienceObservabilityPanel({
  snapshot,
  error,
}:{
  snapshot:ExperienceObservabilitySnapshot | null;
  error:string;
}) {
  if (error && !snapshot) {
    return (
      <section role="alert" className="rounded-[20px] bg-white p-6 text-center ring-1 ring-rose-100">
        <TriangleAlert size={22} className="mx-auto text-rose-500" />
        <p className="mt-3 text-[11px] font-bold text-rose-700">{error}</p>
      </section>
    );
  }
  if (!snapshot) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-[11px] font-bold text-slate-400">
        <Activity size={17} />正在汇总体验质量
      </div>
    );
  }

  const headline = snapshot.status === "healthy"
    ? "体验指标运行正常"
    : snapshot.status === "attention"
      ? "体验指标需要关注"
      : "正在等待真实样本";
  const storageNote = snapshot.storage === "demo"
    ? "演示样本，不会外发。"
    : snapshot.storage === "database"
      ? `${snapshot.deploymentScope?.toUpperCase() || "当前"} 作用域 · 数据库持久化${snapshot.retentionDays ? ` ${snapshot.retentionDays} 天` : ""}`
      : "当前为进程内短期聚合，持久化存储未启用。";
  const objectives = snapshot.slo?.objectives || [];

  return (
    <>
      <section className="rounded-[22px] bg-slate-950 p-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[9px] font-extrabold text-cyan-300">体验飞行记录 · {snapshot.windowMinutes} 分钟窗口</p>
            <h2 className="mt-1 text-[16px] font-extrabold">{headline}</h2>
            <p className="mt-1 text-[9px] text-white/50">
              {storageNote}
            </p>
          </div>
          {snapshot.status === "attention"
            ? <TriangleAlert size={21} className="text-amber-300" />
            : <Gauge size={21} className="text-emerald-300" />}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <MetricCell label="主要内容呈现" summary={snapshot.vitals.lcp} />
          <MetricCell label="交互最长响应" summary={snapshot.vitals.interactionLatency} />
          <MetricCell label="布局偏移" summary={snapshot.vitals.cls} formatter={cls} />
          <div className="rounded-[13px] bg-white/10 p-2.5">
            <p className="text-[15px] font-extrabold">{duration(snapshot.api.p95)}</p>
            <p className="mt-1 text-[8px] text-white/50">API · P95</p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-[15px] bg-white px-3 py-3 text-center ring-1 ring-slate-100">
          <p className="text-[17px] font-extrabold text-slate-950">{snapshot.sampleCount}</p>
          <p className="mt-1 text-[9px] font-bold text-slate-600">有效样本</p>
        </div>
        <div className="rounded-[15px] bg-white px-3 py-3 text-center ring-1 ring-slate-100">
          <p className="text-[17px] font-extrabold text-slate-950">{snapshot.api.errorRate}%</p>
          <p className="mt-1 text-[9px] font-bold text-slate-600">API 错误率</p>
        </div>
        <div className="rounded-[15px] bg-white px-3 py-3 text-center ring-1 ring-slate-100">
          <p className="text-[17px] font-extrabold text-slate-950">
            {snapshot.frontend.errors + snapshot.frontend.unhandledRejections}
          </p>
          <p className="mt-1 text-[9px] font-bold text-slate-600">运行异常</p>
        </div>
      </div>

      <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100">
        <div className="flex items-center gap-2">
          <ShieldCheck size={17} className="text-indigo-600" />
          <div>
            <h3 className="text-[12px] font-extrabold text-slate-900">隐私最小化采集</h3>
            <p className="mt-1 text-[10px] text-slate-600">不采集账号、原始网址、错误正文、提示词或素材。</p>
          </div>
        </div>
        {snapshot.issues.length ? (
          <div className="mt-3 space-y-2">
            {snapshot.issues.map(issue => (
              <p key={issue} className="rounded-[13px] bg-amber-50 px-3 py-2.5 text-[9px] font-bold text-amber-700">
                {ISSUE_LABELS[issue] || issue}
              </p>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-[13px] bg-emerald-50 px-3 py-2.5 text-[9px] font-bold text-emerald-700">
            当前窗口没有达到告警阈值的体验指标。
          </p>
        )}
      </section>

      <section className="overflow-hidden rounded-[20px] bg-white ring-1 ring-slate-100">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Database size={17} className="text-indigo-600" aria-hidden="true" />
            <div>
              <h3 className="text-[12px] font-extrabold text-slate-900">运行红线</h3>
              <p className="mt-1 text-[9px] text-slate-600">体验、队列、额度、售后与批量任务使用同一套 SLO。</p>
            </div>
          </div>
          <div
            role="status"
            className={`rounded-full px-2.5 py-1 text-[8px] font-extrabold ${
              snapshot.slo?.status === "critical"
                ? "bg-rose-50 text-rose-700"
                : snapshot.slo?.status === "warning"
                  ? "bg-amber-50 text-amber-700"
                  : snapshot.slo?.status === "healthy"
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-500"
            }`}
          >
            {snapshot.slo?.status === "critical"
              ? `${snapshot.slo.criticalCount} 项严重`
              : snapshot.slo?.status === "warning"
                ? `${snapshot.slo.warningCount} 项关注`
                : snapshot.slo?.status === "healthy"
                  ? "全部达标"
                  : "等待样本"}
          </div>
        </div>
        {objectives.length ? (
          <ul className="grid grid-cols-2 bg-slate-100">
            {[...objectives]
              .sort((left,right) => {
                const order = { critical:0,warning:1,insufficient_data:2,met:3 };
                return order[left.status] - order[right.status];
              })
              .map(objective => (
                <li key={objective.code} className="min-w-0 bg-white px-3 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[9px] font-extrabold text-slate-800">{objective.label}</p>
                    <span className={`flex-shrink-0 rounded-full px-1.5 py-0.5 text-[8px] font-extrabold ${sloTone(objective.status)}`}>
                      {SLO_STATUS_LABELS[objective.status]}
                    </span>
                  </div>
                  <p className="mt-2 text-[12px] font-extrabold text-slate-950">
                    {sloValue(objective.actual,objective.unit)}
                    <span className="ml-1 text-[9px] font-bold text-slate-600">
                      / {sloValue(objective.target,objective.unit)}
                    </span>
                  </p>
                </li>
              ))}
          </ul>
        ) : (
          <div className="flex items-center gap-2 px-4 py-4 text-[9px] text-slate-500">
            <CircleCheck size={15} className="text-slate-300" aria-hidden="true" />
            当前服务版本尚未返回统一 SLO，请在 API 升级后刷新。
          </div>
        )}
        <p className="border-t border-slate-100 px-4 py-3 text-[9px] leading-4 text-slate-600">
          告警状态变化会留下结构化证据；短信、邮件或值班平台通知仍由部署配置决定。
        </p>
      </section>

      <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100">
        <h3 className="text-[12px] font-extrabold text-slate-900">页面样本分布</h3>
        <div className="mt-3 space-y-2">
          {snapshot.routes.length ? snapshot.routes.map(route => (
            <div key={route.routeGroup} className="flex items-center justify-between rounded-[13px] bg-slate-50 px-3 py-2.5">
              <div>
                <p className="text-[10px] font-extrabold text-slate-800">
                  {ROUTE_LABELS[route.routeGroup] || route.routeGroup}
                </p>
                <p className="mt-1 text-[9px] text-slate-600">需关注 {route.poorCount} 条</p>
              </div>
              <p className="text-[11px] font-extrabold text-slate-700">{route.count}</p>
            </div>
          )) : (
            <p className="rounded-[13px] bg-slate-50 px-3 py-3 text-[9px] leading-4 text-slate-500">
              发布后收到真实访问样本时，这里会按首页、创作、市场、结算和后台分类展示。
            </p>
          )}
        </div>
      </section>
    </>
  );
}
