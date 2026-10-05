import { readProductReviewCommerce } from "./productReviewCommerce";

export function ProductReviewCommerceSection({ value, versionId }: { value: unknown; versionId: string | null }) {
  const rule = readProductReviewCommerce(value, versionId);
  const problem = !rule || rule.status === "unavailable" ? "本次审核的计价记录缺失或版本不匹配，无法核对；请刷新队列或补齐审核记录。"
    : rule.status === "invalid" ? "本次提交的计价规则异常，无法确认定制收费；请让商家修正规则后重新提交。"
    : rule.status === "unconfigured" ? "本次提交未配置定制计价，不会按免费定制处理；定制作品暂不可购买。" : null;
  return <section aria-label="本次提交的定制计价" className="min-w-0 rounded-[22px] bg-white p-4 text-sm leading-6 text-slate-700 shadow-sm ring-1 ring-slate-100">
    <h3 className="mb-2 font-extrabold text-slate-900">本次提交的定制计价</h3>
    {problem ? <p role="status" className="rounded-[12px] bg-amber-50 p-3 text-amber-800">{problem}</p> : rule && <dl className="space-y-2">
      <div><dt className="font-bold">购买方式</dt><dd>{rule.mode === "included" ? "商品价格已包含定制费" : rule.mode === "fixed" ? "每件另收定制费" : "暂不支持定制购买"}</dd></div>
      {rule.mode !== "disabled" && <div><dt className="font-bold">每件定制附加费</dt><dd>¥{(rule.fee_minor! / 100).toFixed(2)}</dd></div>}
      <div><dt className="font-bold">{rule.mode === "disabled" ? "暂停说明" : "定制范围"}</dt><dd className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{rule.scope || "未填写"}</dd></div>
    </dl>}
    <p className="mt-3 text-xs leading-5 text-slate-600">来自当前关联审核版本的提交记录，不随商品后续编辑而改写。附加费按件计算，运费另算；审核通过不等于定制作品已具备全部购买条件。</p>
  </section>;
}
