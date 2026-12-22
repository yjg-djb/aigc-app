import { useId } from "react";
import { CUSTOM_FEE_MAX_YUAN, CUSTOM_FEE_MIN_YUAN } from "../merchant/appInputLimits";
import { commerceRuleUiIssue, type CommerceRuleForm } from "./merchantCommerceRules";

export function MerchantCommerceRulesFields({ value, disabled, onChange }: {
  value: CommerceRuleForm; disabled: boolean; onChange: (value: CommerceRuleForm) => void;
}) {
  const id = useId(), issue = commerceRuleUiIssue(value);
  const update = (patch: Partial<CommerceRuleForm>) => onChange({ ...value, ...patch, dirty: true });
  const inputClass = "mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 disabled:opacity-50";
  return <fieldset disabled={disabled} className="col-span-2 mt-2 min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
    <legend className="px-1 text-sm font-semibold text-slate-900">定制购买计价</legend>
    <p id={`${id}-help`} className="text-xs leading-5 text-slate-600">新商品默认定制附加费 0 元，保留商品或规格原价。开启另收定制费时，可填写 {CUSTOM_FEE_MIN_YUAN}–{CUSTOM_FEE_MAX_YUAN} 元整数附加费；运费另算。</p>
    {value.unsupported && !value.dirty && <p role="status" className="text-xs leading-5 text-amber-800">原规则无法在此表单中识别，普通保存会保留原值；选择新的购买方式后将替换原计价规则。</p>}
    <label className="block text-sm font-medium text-slate-700" htmlFor={`${id}-mode`}>定制购买方式</label>
    <select id={`${id}-mode`} value={value.mode} aria-describedby={`${id}-help ${id}-feedback`} className={inputClass}
      onChange={event => update({ mode: event.target.value as CommerceRuleForm["mode"] })}>
      <option value="unconfigured" disabled>未配置（定制作品暂不可购买）</option>
      <option value="included">商品价格已包含定制费</option>
      <option value="fixed">每件另收定制费</option>
      <option value="disabled">暂不支持定制购买</option>
    </select>
    {value.mode === "fixed" && <label className="block text-sm font-medium text-slate-700" htmlFor={`${id}-fee`}>每件定制费（元）
      <input id={`${id}-fee`} value={value.fee} inputMode="numeric" placeholder={`请输入 ${CUSTOM_FEE_MIN_YUAN}–${CUSTOM_FEE_MAX_YUAN} 的整数`} aria-describedby={`${id}-feedback`} aria-invalid={Boolean(issue && issue.startsWith("定制费"))}
        className={inputClass} onChange={event => update({ fee: event.target.value })} />
    </label>}
    {value.mode !== "unconfigured" && <label className="block text-sm font-medium text-slate-700" htmlFor={`${id}-scope`}>{value.mode === "disabled" ? "暂停说明（选填）" : "定制范围（必填）"}
      <textarea id={`${id}-scope`} value={value.scope} rows={3} aria-describedby={`${id}-feedback`} aria-invalid={Boolean(issue && !issue.startsWith("定制费"))}
        className={`${inputClass} resize-y`} onChange={event => update({ scope: event.target.value })} />
    </label>}
    <p id={`${id}-feedback`} role={issue ? "alert" : "status"} className={`text-xs leading-5 ${issue ? "text-rose-700" : "text-slate-600"}`}>
      {issue || (value.mode === "unconfigured" ? "尚未配置，不会按免费定制处理。可先保存商品，再补齐规则。" : value.mode === "disabled" ? "此设置关闭定制作品购买；不代表关闭商品的普通直接购买。" : value.mode === "included" ? "定制附加费为 0 元，定制范围将展示在 APP 商品详情页「定制说明」中。" : `填写每件附加费（${CUSTOM_FEE_MIN_YUAN}–${CUSTOM_FEE_MAX_YUAN} 整数元，按件累计），费用与范围将展示在 APP 商品详情页「定制说明」中。`)}
    </p>
  </fieldset>;
}
