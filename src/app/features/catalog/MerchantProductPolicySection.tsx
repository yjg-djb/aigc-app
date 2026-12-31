import { BadgeCheck, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import type { MerchantPolicyOptionsState } from "./useMerchantPolicyOptions";
import { merchantLicenseIssue, merchantPolicySelectionIssue, type MerchantProductPolicySelection } from "./merchantProductPolicy";

function Continuation({ error, busy, onLoad, label }: { error: string; busy: boolean; onLoad: () => void; label: string }) {
  return (
    <div className="mt-2">
      {error && <p role="alert" className="mb-2 rounded-lg bg-rose-50 px-3 py-2 text-[11px] font-medium leading-4 text-rose-700">{error}</p>}
      <button type="button" disabled={busy} onClick={onLoad} className="h-9 w-full rounded-lg border border-slate-200 bg-white text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45">
        {busy ? "正在加载..." : error ? `重试${label}` : label}
      </button>
    </div>
  );
}

export function MerchantProductPolicySection({ selection, onChange, options }: {
  selection: MerchantProductPolicySelection;
  onChange: (next: MerchantProductPolicySelection) => void;
  options: MerchantPolicyOptionsState;
}) {
  const issue = merchantPolicySelectionIssue(selection, options);
  const brandMissing = Boolean(selection.brandId && !options.brands.some(item => item.id === selection.brandId));
  const licenseMissing = Boolean(selection.licenseId && !options.licenses.some(item => item.id === selection.licenseId));
  const selectLicense = (id: string) => {
    const license = options.licenses.find(item => item.id === id);
    onChange({ ...selection, licenseId: id || null, brandId: license?.brand_id ?? null });
  };

  return (
    <section aria-labelledby="merchant-policy-title" aria-busy={options.loading} className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck size={17} className="text-slate-700" aria-hidden="true" />
          <h2 id="merchant-policy-title" className="text-[15px] font-semibold text-slate-900">品牌与 IP 授权</h2>
          <InfoTip
            label="品牌与 IP 授权"
            text={`选项来自当前店铺的服务端治理快照，提交时数据库会再次校验。${options.checkedAt ? `快照时间：${new Date(options.checkedAt).toLocaleString("zh-CN", { hour12: false })}` : ""}`}
          />
        </div>
        <button
          type="button"
          disabled={options.loading}
          onClick={options.refresh}
          aria-label="刷新品牌与授权选项"
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-45"
        >
          <RefreshCw size={14} className={options.loading ? "animate-spin" : ""} />
        </button>
      </div>

      <fieldset className="mt-3">
        <legend className="mb-2 text-[12px] font-medium text-slate-600">商品授权方式</legend>
        <div className="grid grid-cols-3 gap-2">
          {([["none", "无品牌"], ["owned", "自有品牌"], ["licensed", "IP 授权"]] as const).map(([value, label]) => (
            <label
              key={value}
              className={`flex min-h-9 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-[12px] font-semibold transition ${
                selection.mode === value
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <input
                type="radio"
                name="merchant-product-policy"
                value={value}
                checked={selection.mode === value}
                onChange={() => onChange({ mode: value, brandId: null, licenseId: null, categoryId: selection.categoryId })}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {options.loading ? (
        <p role="status" aria-live="polite" className="mt-3 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-[12px] font-medium text-slate-500">
          <Loader2 size={14} className="animate-spin" />
          正在读取当前店铺的治理选项
        </p>
      ) : options.error ? (
        <div role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] font-medium leading-5 text-rose-700">
          <p>{options.error}</p>
          <button type="button" onClick={options.refresh} className="mt-2 h-8 rounded-lg border border-rose-200 bg-white px-3 text-[12px] font-semibold">
            重试读取
          </button>
        </div>
      ) : (
        <>
          {selection.mode === "owned" && (
            <div className="mt-3">
              <label htmlFor="merchant-brand" className="mb-1.5 block text-[12px] font-medium text-slate-700">当前店铺自有品牌</label>
              <select
                id="merchant-brand"
                value={selection.brandId || ""}
                onChange={event => onChange({ ...selection, brandId: event.target.value || null, licenseId: null })}
                aria-describedby={issue ? "merchant-policy-help" : undefined}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-slate-400"
              >
                <option value="">请选择自有品牌</option>
                {brandMissing && <option value={selection.brandId || ""}>{options.brandHasMore ? "所选品牌尚未加载" : "所选品牌已不可用"}</option>}
                {options.brands.map(brand => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}{brand.owner_entity_name ? ` · ${brand.owner_entity_name}` : ""}
                  </option>
                ))}
              </select>
              {options.brandHasMore && <Continuation error={options.brandError} busy={options.brandLoadingMore} onLoad={options.loadMoreBrands} label="加载更多自有品牌" />}
            </div>
          )}
          {selection.mode === "licensed" && (
            <div className="mt-3">
              <label htmlFor="merchant-license" className="mb-1.5 block text-[12px] font-medium text-slate-700">当前有效 IP 授权</label>
              <select
                id="merchant-license"
                value={selection.licenseId || ""}
                onChange={event => selectLicense(event.target.value)}
                aria-describedby={issue ? "merchant-policy-help" : undefined}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-slate-400"
              >
                <option value="">请选择 IP 授权</option>
                {licenseMissing && <option value={selection.licenseId || ""}>{options.licenseHasMore ? "所选授权尚未加载" : "所选授权已不可用"}</option>}
                {options.licenses.map(license => {
                  const unavailable = merchantLicenseIssue(license, selection.categoryId);
                  return (
                    <option key={license.id} value={license.id} disabled={Boolean(unavailable)}>
                      {license.ip_name} · {license.license_reference}{unavailable ? `（${unavailable}）` : license.linked_brand ? ` · ${license.linked_brand.name}` : ""}
                    </option>
                  );
                })}
              </select>
              {options.licenseHasMore && <Continuation error={options.licenseError} busy={options.licenseLoadingMore} onLoad={options.loadMoreLicenses} label="加载更多 IP 授权" />}
            </div>
          )}
        </>
      )}

      {issue ? (
        <div id="merchant-policy-help" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-800" role="alert" aria-live="polite">
          {issue}
        </div>
      ) : (
        <div id="merchant-policy-help" className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-emerald-700" role="status" aria-live="polite">
          <BadgeCheck size={14} aria-hidden="true" />
          授权预检已通过
        </div>
      )}
    </section>
  );
}
