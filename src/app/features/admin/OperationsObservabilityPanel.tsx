import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { getAlertDelivery, getExperienceSnapshot, getFunnelSnapshot } from "./api";
import { experienceAggregationLabel } from "./experienceAggregation";
import { funnelAggregationLabel } from "./funnelAggregation";
import { alertRequeueIntent, useAlertRequeue } from "./useAlertRequeue";

type Item = Record<string, unknown>;

const FUNNEL_LABELS: Record<string, string> = {
  sessions: "发起会话",
  generations: "生成任务",
  completed: "生成完成",
  failed: "生成失败",
  published: "公开发布",
  orders: "创建订单",
  paid: "已付款订单",
  shipped: "已发货订单",
  refunded: "退款订单",
  after_sales: "售后申请",
  checkout_started: "进入结算",
  order_created: "创建订单",
  payment_succeeded: "支付成功",
};

const SLO_STATUS_LABELS: Record<string, string> = {
  healthy: "健康",
  degraded: "降级",
  breached: "已违约",
  unknown: "待采样",
};

const ALERT_JOB_STATUS_LABELS: Record<string, string> = {
  pending: "待发送",
  retry: "待重试",
  sent: "已送达",
  delivered: "已送达",
  dead_letter: "投递失败",
  failed: "投递失败",
};

const ALERT_SEVERITY_LABELS: Record<string, string> = {
  critical: "严重",
  high: "高",
  warning: "警告",
  medium: "中",
  info: "提示",
  low: "低",
};

function entries(value: unknown): [string, number][] {
  return value && typeof value === "object"
    ? Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, number] => typeof entry[1] === "number")
    : [];
}

export function OperationsObservabilityPanel() {
  const [experience, setExperience] = useState<Item | null>(null);
  const [funnel, setFunnel] = useState<Item | null>(null);
  const [alerts, setAlerts] = useState<Item | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setNotice("");
    try {
      const [nextExperience, nextFunnel, nextAlerts] = await Promise.all([getExperienceSnapshot(), getFunnelSnapshot(), getAlertDelivery()]);
      setExperience(nextExperience);
      setFunnel(nextFunnel);
      setAlerts(nextAlerts);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "运行监控数据读取失败");
    } finally {
      setLoading(false);
    }
  }, []);

  const { busyIntent, retry } = useAlertRequeue(load, setNotice);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (loading) {
    return (
      <div className="flex justify-center rounded-xl border border-slate-200 bg-white py-16" role="status" aria-label="正在读取可观测性数据">
        <Loader2 className="animate-spin text-slate-400" />
      </div>
    );
  }

  const slo = (experience?.slo || {}) as Item;
  const aggregation = (experience?.aggregation || {}) as Item;
  const funnelAggregation = (funnel?.aggregation || {}) as Item;
  const objectives = (slo.objectives || []) as Item[];
  const creation = (funnel?.creation || {}) as Item;
  const commerce = (funnel?.commerce || {}) as Item;
  const adapter = (alerts?.adapter || {}) as Item;
  const capabilities = (alerts?.capabilities || {}) as Item;
  const jobs = (alerts?.items || []) as Item[];
  const aggregationLabel = experienceAggregationLabel(aggregation);
  const funnelAggregationText = funnelAggregationLabel(funnelAggregation);
  const sloStatus = String(slo.status || "unknown");

  return (
    <div className="space-y-4">
      {notice && <p role="alert" aria-live="assertive" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">{notice}</p>}

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">服务运行指标</h3>
              <span className={`rounded-md px-2.5 py-0.5 text-xs font-semibold ${sloStatus === "healthy" ? "bg-emerald-50 text-emerald-700" : sloStatus === "breached" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
                {SLO_STATUS_LABELS[sloStatus] || sloStatus}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              发布 <span className="font-mono">{String(experience?.releaseSha || "未绑定")}</span> · {String(experience?.deploymentScope || "--")}
            </p>
            <p className="mt-1 text-xs text-slate-500" aria-label={`统计口径：${aggregationLabel}`}>统计口径：{aggregationLabel}</p>
          </div>
          <button
            type="button"
            aria-label="刷新可观测性数据"
            onClick={() => void load()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw size={13} aria-hidden="true" />
            刷新监控
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {objectives.map(item => {
            const st = String(item.status || "unknown");
            return (
              <div key={String(item.code)} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700">{String(item.label)}</span>
                  <strong className={st === "healthy" ? "text-emerald-700" : st === "breached" ? "text-rose-700" : "text-amber-700"}>
                    {SLO_STATUS_LABELS[st] || st}
                  </strong>
                </div>
                <p className="mt-1.5 text-base font-bold tabular-nums text-slate-900">
                  {String(item.actual)} / {String(item.target)} <span className="text-xs font-normal text-slate-500">{String(item.unit)}</span>
                </p>
              </div>
            );
          })}
        </div>
      </section>

      <p className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600" aria-label={`转化统计口径：${funnelAggregationText}`}>
        转化统计口径：{funnelAggregationText}
      </p>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h4 className="text-sm font-bold text-slate-900">创作漏斗（30 天）</h4>
          <div className="mt-3 divide-y divide-slate-100">
            {entries(creation).map(([name, value]) => (
              <p key={name} className="flex items-center justify-between py-2 text-xs text-slate-600">
                <span title={name}>{FUNNEL_LABELS[name] || name}</span>
                <b className="text-sm tabular-nums text-slate-900">{value.toLocaleString("zh-CN")}</b>
              </p>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h4 className="text-sm font-bold text-slate-900">交易漏斗（30 天）</h4>
          <div className="mt-3 divide-y divide-slate-100">
            {entries(commerce).map(([name, value]) => (
              <p key={name} className="flex items-center justify-between py-2 text-xs text-slate-600">
                <span title={name}>{FUNNEL_LABELS[name] || name}</span>
                <b className="text-sm tabular-nums text-slate-900">{value.toLocaleString("zh-CN")}</b>
              </p>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <AlertTriangle size={15} aria-hidden="true" className="text-amber-600" />
          <h4 className="text-sm font-bold text-slate-900">告警投递 · {adapter.ready ? "供应商就绪" : "供应商未配置"}</h4>
        </div>
        <div className="mt-3 space-y-2.5">
          {jobs.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">暂无状态变化告警</p>
          ) : (
            jobs.map(item => {
              const intent = alertRequeueIntent(item);
              const isBusy = busyIntent === intent;
              return (
                <div key={String(item.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <span>{String(item.objectiveCode)}</span>
                      <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700" title={String(item.status)}>
                        {ALERT_JOB_STATUS_LABELS[String(item.status)] || String(item.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      级别：{ALERT_SEVERITY_LABELS[String(item.severity)] || String(item.severity)} · 尝试 {String(item.attemptCount)}/{String(item.maxAttempts)}
                    </p>
                  </div>
                  {Boolean(capabilities.canRequeue) && ["dead_letter", "retry"].includes(String(item.status)) && (
                    <button
                      type="button"
                      aria-label={`安全重排 ${String(item.objectiveCode)}`}
                      aria-busy={isBusy}
                      disabled={busyIntent !== null}
                      onClick={() => void retry(item)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      {isBusy ? "正在重排" : "安全重排"}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

