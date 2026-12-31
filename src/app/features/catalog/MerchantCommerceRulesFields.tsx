import { useId } from "react";
import { Plus, X } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import { CUSTOM_FEE_MAX_YUAN, CUSTOM_FEE_MIN_YUAN } from "../merchant/appInputLimits";
import {
  DEFAULT_REALTIME_PRICING_FORM,
  commerceRuleUiIssue,
  type CommerceRuleForm,
  type RealtimeFallbackMode,
  type RealtimePricingForm,
} from "./merchantCommerceRules";

export function MerchantCommerceRulesFields({
  value,
  disabled,
  onChange,
  availableCrafts = [],
}: {
  value: CommerceRuleForm;
  disabled: boolean;
  onChange: (value: CommerceRuleForm) => void;
  availableCrafts?: readonly string[];
}) {
  const id = useId();
  const issue = commerceRuleUiIssue(value);
  const rt: RealtimePricingForm = value.realtime ?? DEFAULT_REALTIME_PRICING_FORM;

  const update = (patch: Partial<CommerceRuleForm>) => onChange({ ...value, ...patch, dirty: true });
  const updateRealtime = (patch: Partial<RealtimePricingForm>) =>
    update({ realtime: { ...rt, ...patch } });

  const inputClass =
    "mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 disabled:opacity-50";
  const compactInputClass =
    "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-slate-400 disabled:opacity-50";

  const addCraftRow = (craft = "") => {
    if (craft && rt.craftFees.some(row => row.craft.trim() === craft)) return;
    updateRealtime({ craftFees: [...rt.craftFees, { craft, fee: "0" }] });
  };

  const quickCrafts = availableCrafts.filter(
    craft => !rt.craftFees.some(row => row.craft.trim() === craft),
  );

  return (
    <fieldset disabled={disabled} className="col-span-2 mt-2 min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      <legend className="sr-only">定制购买计价</legend>
      <div className="flex items-center gap-1.5">
        <span className="text-sm font-semibold text-slate-900">定制购买计价</span>
        <InfoTip
          label="定制购买计价"
          text={`支持三种计价方式：价格已包含（APP 端不显额外定制费）、固定加收（${CUSTOM_FEE_MIN_YUAN}–${CUSTOM_FEE_MAX_YUAN} 整数元叠加在所选规格价上）、或后台同步计算实时价格（按工艺/面积/刻字核算）。运费另算。`}
        />
      </div>

      {value.unsupported && !value.dirty && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
          原规则无法在此表单中识别，普通保存会保留原值；选择新的购买方式后将替换原计价规则。
        </p>
      )}

      <div>
        <div className="flex items-center gap-1.5">
          <label className="text-sm font-medium text-slate-700" htmlFor={`${id}-mode`}>
            定制购买方式
          </label>
          <InfoTip
            label="定制购买方式"
            text="价格已包含：保留规格原价；固定加收：每件统一加收定制费；后台同步计算实时价格：按工艺、平面面积档位及刻字字数自动核算，过渡期可配置买家端兜底价。"
          />
        </div>
        <select
          id={`${id}-mode`}
          value={value.mode}
          aria-describedby={issue ? `${id}-feedback` : undefined}
          className={inputClass}
          onChange={event => {
            const nextMode = event.target.value as CommerceRuleForm["mode"];
            update({
              mode: nextMode,
              ...(nextMode === "realtime" ? { realtime: { ...rt } } : {}),
            });
          }}
        >
          <option value="unconfigured" disabled>未配置（定制作品暂不可购买）</option>
          <option value="included">价格已包含定制费</option>
          <option value="fixed">固定加收定制费</option>
          <option value="realtime">后台同步计算实时价格</option>
          <option value="disabled">暂不支持定制购买</option>
        </select>
      </div>

      {value.mode === "fixed" && (
        <div>
          <div className="flex items-center gap-1.5">
            <label className="text-sm font-medium text-slate-700" htmlFor={`${id}-fee`}>
              每件定制费（元）
            </label>
            <InfoTip
              label="每件定制费"
              text={`填写 ${CUSTOM_FEE_MIN_YUAN}–${CUSTOM_FEE_MAX_YUAN} 的整数元，买家下单时按件叠加在所选规格售价之上。`}
            />
          </div>
          <input
            id={`${id}-fee`}
            value={value.fee}
            inputMode="numeric"
            placeholder={`请输入 ${CUSTOM_FEE_MIN_YUAN}–${CUSTOM_FEE_MAX_YUAN} 的整数`}
            aria-describedby={issue ? `${id}-feedback` : undefined}
            aria-invalid={Boolean(issue && issue.startsWith("定制费"))}
            className={inputClass}
            onChange={event => update({ fee: event.target.value })}
          />
        </div>
      )}

      {value.mode === "realtime" && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3.5">
          {/* 1. Craft base fees */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-800">工艺起步加价（元）</span>
                <InfoTip
                  label="工艺起步加价"
                  text="不同工艺对应的基础起步加价（整数元），后台核算定制价格时自动叠加。"
                />
              </div>
              <button
                type="button"
                onClick={() => addCraftRow("")}
                className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <Plus size={12} aria-hidden="true" />
                添加工艺加价
              </button>
            </div>
            {quickCrafts.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {quickCrafts.map(craft => (
                  <button
                    key={craft}
                    type="button"
                    onClick={() => addCraftRow(craft)}
                    className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    + {craft}
                  </button>
                ))}
              </div>
            )}
            {rt.craftFees.length > 0 && (
              <div className="space-y-1.5">
                {rt.craftFees.map((row, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <input
                      aria-label={`工艺名称 ${index + 1}`}
                      value={row.craft}
                      placeholder="工艺名称（如 刺绣）"
                      onChange={event =>
                        updateRealtime({
                          craftFees: rt.craftFees.map((item, pos) =>
                            pos === index ? { ...item, craft: event.target.value } : item,
                          ),
                        })
                      }
                      className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-slate-400"
                    />
                    <input
                      aria-label={`工艺起步加价 ${index + 1}`}
                      value={row.fee}
                      inputMode="numeric"
                      placeholder="元"
                      onChange={event =>
                        updateRealtime({
                          craftFees: rt.craftFees.map((item, pos) =>
                            pos === index ? { ...item, fee: event.target.value } : item,
                          ),
                        })
                      }
                      className="h-9 w-24 shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-slate-400"
                    />
                    <button
                      type="button"
                      aria-label={`删除工艺加价 ${index + 1}`}
                      onClick={() =>
                        updateRealtime({
                          craftFees: rt.craftFees.filter((_, pos) => pos !== index),
                        })
                      }
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. Area 3 tiers */}
          <div className="space-y-1.5 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-800">平面面积 3 档加价（元）</span>
              <InfoTip
                label="平面面积档位"
                text="按图案最长边分小（≤10cm）、中（≤25cm）、大（>25cm）三档阶梯加价。"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor={`${id}-area-small`} className="block text-[11px] font-medium text-slate-600">小面积（元）</label>
                <input
                  id={`${id}-area-small`}
                  value={rt.areaSmallFee}
                  inputMode="numeric"
                  className={compactInputClass}
                  onChange={event => updateRealtime({ areaSmallFee: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`${id}-area-medium`} className="block text-[11px] font-medium text-slate-600">中面积（元）</label>
                <input
                  id={`${id}-area-medium`}
                  value={rt.areaMediumFee}
                  inputMode="numeric"
                  className={compactInputClass}
                  onChange={event => updateRealtime({ areaMediumFee: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`${id}-area-large`} className="block text-[11px] font-medium text-slate-600">大面积（元）</label>
                <input
                  id={`${id}-area-large`}
                  value={rt.areaLargeFee}
                  inputMode="numeric"
                  className={compactInputClass}
                  onChange={event => updateRealtime({ areaLargeFee: event.target.value })}
                />
              </div>
            </div>
          </div>

          {/* 3. Lettering */}
          <div className="space-y-1.5 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-800">刻字计价</span>
              <InfoTip
                label="刻字计价"
                text="刻字基础起步费请在上方「工艺起步加价」配置激光刻字；在起步含字数内不另收超字费，超出部分按每字加价累计。"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={`${id}-letter-chars`} className="block text-[11px] font-medium text-slate-600">起步含字数</label>
                <input
                  id={`${id}-letter-chars`}
                  value={rt.letteringIncludedChars}
                  inputMode="numeric"
                  className={compactInputClass}
                  onChange={event => updateRealtime({ letteringIncludedChars: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`${id}-letter-extra`} className="block text-[11px] font-medium text-slate-600">超字加价（元/字）</label>
                <input
                  id={`${id}-letter-extra`}
                  value={rt.letteringExtraCharFee}
                  inputMode="numeric"
                  className={compactInputClass}
                  onChange={event => updateRealtime({ letteringExtraCharFee: event.target.value })}
                />
              </div>
            </div>
          </div>

          {/* 4. Fallback mode + fee */}
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-1.5">
              <label htmlFor={`${id}-fallback-mode`} className="text-xs font-semibold text-slate-800">
                过渡期买家端兜底方式
              </label>
              <InfoTip
                label="过渡期兜底方式"
                text="当「对买家端启用实时计价」关闭，或单笔定制缺少面积/刻字数据时，买家端自动按此兜底方式结算，确保随时可正常下单。"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                id={`${id}-fallback-mode`}
                value={rt.fallbackMode}
                className={compactInputClass}
                onChange={event => {
                  const next = event.target.value as RealtimeFallbackMode;
                  updateRealtime({ fallbackMode: next, ...(next === "included" ? { fallbackFee: "" } : {}) });
                }}
              >
                <option value="included">价格已包含定制费（0 元兜底）</option>
                <option value="fixed">固定加收兜底费</option>
              </select>
              {rt.fallbackMode === "fixed" && (
                <div>
                  <input
                    id={`${id}-fallback-fee`}
                    aria-label="兜底定制费（元）"
                    value={rt.fallbackFee}
                    inputMode="numeric"
                    placeholder={`兜底费（${CUSTOM_FEE_MIN_YUAN}–${CUSTOM_FEE_MAX_YUAN} 元）`}
                    className={compactInputClass}
                    onChange={event => updateRealtime({ fallbackFee: event.target.value })}
                  />
                </div>
              )}
            </div>
          </div>

          {/* 5. Customer visibility toggle (default OFF) */}
          <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-2">
              <input
                id={`${id}-customer-visible`}
                type="checkbox"
                checked={rt.customerVisible}
                onChange={event => updateRealtime({ customerVisible: event.target.checked })}
                className="h-4 w-4 rounded border-slate-300 accent-slate-900"
              />
              <label htmlFor={`${id}-customer-visible`} className="cursor-pointer text-xs font-semibold text-slate-800">
                对买家端启用实时计价
              </label>
              <InfoTip
                label="买家端实时计价开关"
                text="默认关闭：后台先保存并同步核算规则，买家端仍按兜底方式展示与结算；确认试算无误后再开启展示给买家。"
              />
            </div>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${rt.customerVisible ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}>
              {rt.customerVisible ? "已对买家启用" : "仅后台试算"}
            </span>
          </div>
        </div>
      )}

      {value.mode !== "unconfigured" && (
        <div>
          <div className="flex items-center gap-1.5">
            <label className="text-sm font-medium text-slate-700" htmlFor={`${id}-scope`}>
              {value.mode === "disabled" ? "暂停说明（选填）" : "定制范围（必填）"}
            </label>
            <InfoTip
              label="定制范围"
              text={
                value.mode === "disabled"
                  ? "仅关闭定制作品购买，不影响商品普通直接购买。"
                  : "展示在 APP 商品详情页「定制说明」中，说明这笔定制费包含哪些制作内容。"
              }
            />
          </div>
          <textarea
            id={`${id}-scope`}
            value={value.scope}
            rows={2}
            aria-describedby={issue ? `${id}-feedback` : undefined}
            aria-invalid={Boolean(issue && !issue.startsWith("定制费") && !issue.startsWith("兜底") && !issue.startsWith("实时"))}
            className="mt-1 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 disabled:opacity-50"
            placeholder={value.mode === "disabled" ? "例如：当前产能已满，暂停定制" : "例如：支持正面印花或左胸刺绣"}
            onChange={event => update({ scope: event.target.value })}
          />
        </div>
      )}

      {issue && (
        <p id={`${id}-feedback`} role="alert" className="text-xs font-medium leading-5 text-rose-700">
          {issue}
        </p>
      )}
    </fieldset>
  );
}
