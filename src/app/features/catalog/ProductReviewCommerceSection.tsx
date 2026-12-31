import { InfoTip } from "../../components/InfoTip";
import { readProductReviewCommerce, type ProductReviewRealtimePricingSummary } from "./productReviewCommerce";

function formatYuan(minor: number): string {
  return `¥${(minor / 100).toFixed(2)}`;
}

function RealtimeRulesDetail({ config }: { config: ProductReviewRealtimePricingSummary }) {
  const craftEntries = Object.entries(config.craft_fees_minor);
  const hasArea = Boolean(config.area_tiers_minor);
  const hasLettering = Boolean(config.lettering);

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700">
      <p>
        <strong className="text-slate-800">未测算兜底：</strong>
        {config.fallback_mode === "fixed"
          ? `固定定制费 ${formatYuan(config.fallback_fee_minor)}`
          : "售价已含定制费（¥0.00）"}
      </p>
      {craftEntries.length > 0 && (
        <div>
          <p className="font-semibold text-slate-800">工艺附加费</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {craftEntries.map(([craft, fee]) => (
              <span
                key={craft}
                className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
              >
                {craft} <span className="font-semibold tabular-nums text-slate-900">{formatYuan(fee)}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {hasArea && config.area_tiers_minor && (
        <p>
          <strong className="text-slate-800">面积阶梯：</strong>
          小尺寸 ≤10cm <span className="font-semibold tabular-nums text-slate-900">{formatYuan(config.area_tiers_minor.small)}</span>
          {" · "}中尺寸 ≤25cm <span className="font-semibold tabular-nums text-slate-900">{formatYuan(config.area_tiers_minor.medium)}</span>
          {" · "}大尺寸 &gt;25cm <span className="font-semibold tabular-nums text-slate-900">{formatYuan(config.area_tiers_minor.large)}</span>
        </p>
      )}
      {hasLettering && config.lettering && (
        <p>
          <strong className="text-slate-800">刻字计费：</strong>
          免费包含 {config.lettering.included_chars} 字，超出每字加收{" "}
          <span className="font-semibold tabular-nums text-slate-900">{formatYuan(config.lettering.extra_char_minor)}</span>
        </p>
      )}
    </div>
  );
}

export function ProductReviewCommerceSection({ value, versionId }: { value: unknown; versionId: string | null }) {
  const rule = readProductReviewCommerce(value, versionId);
  const problem = !rule || rule.status === "unavailable"
    ? "本次审核的计价记录缺失或版本不匹配，无法核对；请刷新队列或补齐审核记录。"
    : rule.status === "invalid"
      ? "本次提交的计价规则异常，无法确认定制收费；请让商家修正规则后重新提交。"
      : rule.status === "unconfigured"
        ? "本次提交未配置定制计价，不会按免费定制处理；定制作品暂不可购买。"
        : null;

  const isShadow = Boolean(
    rule && rule.status === "configured"
    && (rule.mode === "included" || rule.mode === "fixed")
    && rule.realtime_pricing
    && !rule.realtime_pricing.customer_visible,
  );

  const modeSummary = rule && rule.status === "configured"
    ? rule.mode === "included"
      ? "售价已含定制费"
      : rule.mode === "fixed"
        ? `固定定制费 ${formatYuan(rule.fee_minor ?? 0)}`
        : rule.mode === "realtime"
          ? "实时定制计价（已对买家生效）"
          : "暂不支持定制购买"
    : "";

  return (
    <section
      aria-label="本次提交的定制计价"
      className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-bold text-slate-900">本次提交的定制计价</h3>
          <InfoTip
            label="定制计价说明"
            text="来自当前关联审核版本的提交记录，不随商品后续编辑而改写。附加费按件计算，运费另算；审核通过不等于定制作品已具备全部购买条件。"
          />
        </div>
        {isShadow && (
          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
            后台影子试算中
            <InfoTip
              label="后台影子试算"
              align="right"
              text="买家下单仍按当前售价或固定定制费结算，后台同步按实时规则试算费用用于校准。"
            />
          </span>
        )}
        {rule?.status === "configured" && rule.mode === "realtime" && (
          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
            对买家生效
          </span>
        )}
      </div>

      {problem ? (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
          {problem}
        </p>
      ) : rule && (
        <dl className="space-y-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="font-semibold text-slate-800">计价模式</dt>
            <dd className="font-semibold text-slate-900">{modeSummary}</dd>
          </div>
          {rule.mode === "included" && (
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="font-semibold text-slate-800">每件定制附加费</dt>
              <dd className="font-semibold tabular-nums text-slate-900">¥0.00</dd>
            </div>
          )}
          {rule.mode === "fixed" && (
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="font-semibold text-slate-800">每件定制附加费</dt>
              <dd className="font-semibold tabular-nums text-slate-900">{formatYuan(rule.fee_minor ?? 0)}</dd>
            </div>
          )}
          {rule.realtime_pricing && (
            <div>
              <dt className="mb-1.5 font-semibold text-slate-800">
                {rule.mode === "realtime" ? "实时计价细则" : "影子试算规则"}
              </dt>
              <dd>
                <RealtimeRulesDetail config={rule.realtime_pricing} />
              </dd>
            </div>
          )}
          <div>
            <dt className="font-semibold text-slate-800">{rule.mode === "disabled" ? "暂停说明" : "定制范围"}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words text-slate-700 [overflow-wrap:anywhere]">
              {rule.scope || "未填写"}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
