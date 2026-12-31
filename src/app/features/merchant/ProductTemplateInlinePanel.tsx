import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Factory, Loader2, Save, ShieldCheck, Sliders } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import type { MarketApiProduct } from "../catalog/types";
import { getManufacturingProfile, getProductTemplate, saveProductTemplate } from "./api";
import { PRODUCT_CRAFT_MAX_ITEMS, PRODUCT_CUSTOM_SCOPE_MAX_ITEMS, validateCustomScopeLabel } from "./appInputLimits";
import { DesignZoneEditor } from "./DesignZoneEditor";
import { filterCompatibleZones, type StoredZone } from "./designZones";
import { ChipField, EditableRows, type EditableRow, type FixedRow } from "./ManufacturingFields";
import { MANUFACTURING_PRESETS as presets } from "./manufacturingPresets";
import type { ManufacturingProfile, ProductTemplateContext } from "./types";

export interface ProductTemplateDraftState {
  readonly productId: string | null;
  readonly loading: boolean;
  readonly error: string;
  readonly busy: boolean;
  readonly notice: string;
  readonly profile: ManufacturingProfile | null;
  readonly context: ProductTemplateContext | null;
  readonly editable: readonly EditableRow[];
  readonly setEditable: (rows: readonly EditableRow[]) => void;
  readonly allowedProcesses: readonly string[];
  readonly setAllowedProcesses: (items: readonly string[]) => void;
  readonly forbiddenChanges: readonly string[];
  readonly setForbiddenChanges: (items: readonly string[]) => void;
  readonly exposeProcessesToBuyer: boolean;
  readonly setExposeProcessesToBuyer: (value: boolean) => void;
  readonly zones: readonly StoredZone[];
  readonly setZones: (items: readonly StoredZone[]) => void;
  readonly templateStatus: "draft" | "active";
  readonly setTemplateStatus: (value: "draft" | "active") => void;
  readonly reload: () => void;
  readonly save: (modeHint?: "options" | "boundaries") => Promise<void>;
}

/**
 * Shared per-product template state across Tab ② (buyer custom options) and
 * Tab ③ (AI manufacturing boundaries + safe zones), lazy-loaded on demand so
 * Tab ① never fires extra requests or clobbers edits between tabs.
 */
export function useProductTemplateDraft(
  product: MarketApiProduct | null,
  enabled: boolean,
): ProductTemplateDraftState {
  const productId = product?.id ?? null;
  const loadedForRef = useRef<string | null>(null);
  const [profile, setProfile] = useState<ManufacturingProfile | null>(null);
  const [context, setContext] = useState<ProductTemplateContext | null>(null);
  const [baseModel, setBaseModel] = useState("");
  const [fixed, setFixed] = useState<readonly FixedRow[]>([]);
  const [editable, setEditable] = useState<readonly EditableRow[]>([]);
  const [allowedProcesses, setAllowedProcesses] = useState<readonly string[]>([]);
  const [requiredMaterials, setRequiredMaterials] = useState<readonly string[]>([]);
  const [forbiddenChanges, setForbiddenChanges] = useState<readonly string[]>([]);
  const [qualityChecks, setQualityChecks] = useState<readonly string[]>([]);
  const [exposeProcessesToBuyer, setExposeProcessesToBuyer] = useState(false);
  const [zones, setZonesState] = useState<readonly StoredZone[]>([]);
  const [zonesTouched, setZonesTouched] = useState(false);
  const [templateStatus, setTemplateStatus] = useState<"draft" | "active">("active");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (loadedForRef.current !== productId) {
      loadedForRef.current = null;
      setContext(null);
      setNotice("");
      setError("");
      setZonesTouched(false);
    }
  }, [productId]);

  useEffect(() => {
    if (!enabled || !productId) return;
    if (loadedForRef.current === productId) return;
    let active = true;
    setLoading(true);
    setError("");
    setNotice("");
    void Promise.all([getManufacturingProfile(), getProductTemplate(productId)])
      .then(([loadedProfile, loadedContext]) => {
        if (!active) return;
        setProfile(loadedProfile ?? loadedContext.manufacturingProfile ?? null);
        setContext(loadedContext);
        const current = loadedContext.template;
        setBaseModel(current?.base_model || loadedContext.product.name || "");
        setFixed((current?.fixed_attributes || []).map(item => ({ label: item.label, value: item.value || "" })));
        setEditable((current?.editable_attributes || []).map(item => ({ label: item.label, options: item.options || [] })));
        setAllowedProcesses(current?.manufacturing_rules.allowed_processes || []);
        setRequiredMaterials(current?.manufacturing_rules.required_materials || []);
        setForbiddenChanges(current?.manufacturing_rules.forbidden_changes || []);
        setQualityChecks(current?.manufacturing_rules.quality_checks || []);
        setExposeProcessesToBuyer(current?.manufacturing_rules.expose_processes_to_buyer === true);
        setZonesState(current?.manufacturing_rules.design_zones || []);
        setZonesTouched(false);
        setTemplateStatus(current?.status === "draft" ? "draft" : "active");
        loadedForRef.current = productId;
      })
      .catch(caught => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : "无法读取商品定制边界配置");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [enabled, productId, reloadTick]);

  const setZones = useCallback((items: readonly StoredZone[]) => {
    setZonesState(items);
    setZonesTouched(true);
  }, []);

  const reload = useCallback(() => {
    loadedForRef.current = null;
    setReloadTick(tick => tick + 1);
  }, []);

  const save = useCallback(async (modeHint?: "options" | "boundaries") => {
    if (!productId || !product) return;
    const nonEmptyEditable = editable.filter(row => row.label.trim());
    const initialLabels = new Set((context?.template?.editable_attributes || []).map(item => item.label.trim()));
    for (let i = 0; i < nonEmptyEditable.length; i += 1) {
      const label = nonEmptyEditable[i]!.label.trim();
      if (!initialLabels.has(label)) {
        const others = nonEmptyEditable.filter((_, pos) => pos !== i).map(item => item.label);
        const issue = validateCustomScopeLabel(label, others);
        if (issue) {
          setNotice(issue);
          return;
        }
      }
    }

    setBusy(true);
    setNotice("");
    const keptZones = filterCompatibleZones(zones, nonEmptyEditable, allowedProcesses);
    const resolvedBaseModel = baseModel.trim() || product.name || "标准款";
    try {
      const result = await saveProductTemplate(productId, {
        title: `${product.name}定制模板`,
        base_model: resolvedBaseModel,
        status: templateStatus,
        fixed_attributes: fixed
          .filter(row => row.label.trim())
          .map((row, index) => ({ key: `fixed_${index + 1}`, label: row.label.trim(), value: row.value.trim() })),
        editable_attributes: nonEmptyEditable.map((row, index) => ({
          key: `editable_${index + 1}`,
          label: row.label.trim(),
          options: [...row.options],
        })),
        manufacturing_rules: {
          allowed_processes: [...allowedProcesses],
          required_materials: [...requiredMaterials],
          forbidden_changes: [...forbiddenChanges],
          quality_checks: [...qualityChecks],
          expose_processes_to_buyer: exposeProcessesToBuyer,
          ...(zonesTouched || keptZones.length !== zones.length ? { design_zones: keptZones } : {}),
        },
      });
      setContext(result);
      setZonesState(result.template?.manufacturing_rules.design_zones || keptZones);
      setZonesTouched(false);
      const dropped = zones.length - keptZones.length;
      const baseText = modeHint === "options"
        ? "买家定制选项已保存"
        : result.template?.status === "active"
          ? "AI 边界与安全区已保存并启用"
          : "AI 边界与安全区已保存为草稿";
      setNotice(baseText + (dropped ? `；${dropped} 个不匹配当前位置或工艺的安全区已移除` : ""));
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "保存失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }, [
    allowedProcesses,
    baseModel,
    context?.template?.editable_attributes,
    editable,
    exposeProcessesToBuyer,
    fixed,
    forbiddenChanges,
    product,
    productId,
    qualityChecks,
    requiredMaterials,
    templateStatus,
    zones,
    zonesTouched,
  ]);

  return {
    productId,
    loading,
    error,
    busy,
    notice,
    profile,
    context,
    editable,
    setEditable,
    allowedProcesses,
    setAllowedProcesses,
    forbiddenChanges,
    setForbiddenChanges,
    exposeProcessesToBuyer,
    setExposeProcessesToBuyer,
    zones,
    setZones,
    templateStatus,
    setTemplateStatus,
    reload,
    save,
  };
}

/** Tab ② lower section: optional buyer-selectable customization preferences (do not split inventory). */
export function BuyerCustomOptionsInlinePanel({
  draft,
  disabled = false,
}: {
  draft: ProductTemplateDraftState;
  disabled?: boolean;
}) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="buyer-custom-options-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sliders size={16} className="text-slate-700" aria-hidden="true" />
          <h2 id="buyer-custom-options-title" className="text-[15px] font-semibold text-slate-900">
            买家定制选项（不拆库存，选填）
          </h2>
          <InfoTip
            label="买家定制选项"
            text="默认留空即可。仅在需要让买家在创作页选择不拆库存的偏好（如定制位置、刻字字体）时添加；颜色、尺码、材质、型号请在上方「销售规格与库存」维护。"
          />
        </div>
        <button
          type="button"
          disabled={disabled || draft.busy || draft.loading}
          onClick={() => void draft.save("options")}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
        >
          <Save size={13} aria-hidden="true" />
          {draft.busy ? "保存中..." : "保存买家选项"}
        </button>
      </div>

      {draft.loading ? (
        <p role="status" className="flex items-center gap-2 py-4 text-[12px] text-slate-500">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          正在读取买家定制选项…
        </p>
      ) : draft.error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">
          <span>{draft.error}</span>
          <button type="button" onClick={draft.reload} className="h-8 rounded-md border border-rose-200 bg-white px-3 font-semibold">
            重试
          </button>
        </div>
      ) : (
        <EditableRows
          rows={draft.editable}
          onChange={draft.setEditable}
          labels={presets.editable_labels}
          maxRows={PRODUCT_CUSTOM_SCOPE_MAX_ITEMS}
          title="买家可选定制项"
        />
      )}

      {draft.notice && (
        <p role="status" className="rounded-lg bg-slate-900 px-3 py-2 text-[12px] font-medium text-white">
          {draft.notice}
        </p>
      )}
    </section>
  );
}

/** Tab ③ upper section: AI manufacturing boundaries, safe zones, and hard prohibitions (hidden from buyers by default). */
export function ProductTemplateInlinePanel({
  product,
  photos,
  draft,
  onOpenCapabilities,
  disabled = false,
}: {
  product: MarketApiProduct;
  photos: readonly string[];
  draft: ProductTemplateDraftState;
  onOpenCapabilities: () => void;
  disabled?: boolean;
}) {
  const profileProcesses = draft.profile?.process ?? [];
  const zoneOptions = [...new Set(draft.editable.flatMap(row => row.options))];
  const allPhotos = [...new Set([...draft.zones.map(zone => zone.photo.url), ...photos])];

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="ai-boundary-section-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck size={17} className="text-slate-700" aria-hidden="true" />
          <h2 id="ai-boundary-section-title" className="text-[15px] font-semibold text-slate-900">
            AI 生产边界与安全区
          </h2>
          <InfoTip
            label="AI 生产边界与安全区"
            text="面向 AI 创作引擎与工厂生产，默认不对买家暴露专业工艺术语。启用后 AI 将严格遵守所选工艺、安全框尺寸和禁止变更部位。"
          />
        </div>
        <button
          type="button"
          onClick={onOpenCapabilities}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
        >
          <Factory size={13} aria-hidden="true" />
          管理店铺能力库
        </button>
      </div>

      {draft.loading ? (
        <p role="status" className="flex items-center gap-2 py-8 text-[12px] text-slate-500">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" />
          正在读取 AI 边界与安全区配置…
        </p>
      ) : draft.error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">
          <span className="flex items-center gap-1.5"><AlertCircle size={14} aria-hidden="true" />{draft.error}</span>
          <button type="button" onClick={draft.reload} className="h-8 rounded-md border border-rose-200 bg-white px-3 font-semibold">
            重试
          </button>
        </div>
      ) : (
        <>
          {profileProcesses.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900">
              <span>店铺能力库尚未配置支持工艺，请先前往维护后再勾选本商品工艺边界。</span>
              <button
                type="button"
                onClick={onOpenCapabilities}
                className="h-8 shrink-0 whitespace-nowrap rounded-md bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800"
              >
                去配置店铺能力库
              </button>
            </div>
          )}

          <ChipField
            label="生产工艺边界"
            hint="从店铺能力库勾选本商品支持的工艺（最多 3 项），用于约束 AI 出图与生产落地。"
            value={draft.allowedProcesses}
            onChange={draft.setAllowedProcesses}
            restrictTo={profileProcesses}
            restrictHint="仅可从店铺能力库中已保存的工艺选择。"
            maxItems={PRODUCT_CRAFT_MAX_ITEMS}
            craftMode
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <input
                id="expose-processes-to-buyer"
                type="checkbox"
                checked={draft.exposeProcessesToBuyer}
                onChange={event => draft.setExposeProcessesToBuyer(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-slate-900"
              />
              <label htmlFor="expose-processes-to-buyer" className="cursor-pointer text-[12px] font-medium text-slate-800">
                在 APP 买家端展示工艺选项
              </label>
              <InfoTip
                label="买家端展示工艺"
                text="默认关闭：工艺仅在后台约束 AI 创作与工厂制作，避免复杂工艺术语打扰买家决策。"
              />
            </div>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${draft.exposeProcessesToBuyer ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>
              {draft.exposeProcessesToBuyer ? "买家可见" : "仅约束 AI"}
            </span>
          </div>

          <DesignZoneEditor
            category={product.category || ""}
            options={zoneOptions}
            allowedProcesses={draft.allowedProcesses}
            photos={allPhotos}
            zones={draft.zones}
            onChange={draft.setZones}
          />

          <ChipField
            label="硬性生产限制（选填）"
            hint="无论买家如何描述都不能改变的部位，如版型、领口、五金位置等。"
            value={draft.forbiddenChanges}
            onChange={draft.setForbiddenChanges}
            presets={presets.forbidden_changes}
          />

          {draft.context && (
            <div
              className={`rounded-lg border px-3 py-2 text-[12px] font-medium ${
                draft.context.manufacturingBinding.status === "ready"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-900"
              }`}
            >
              {draft.context.manufacturingBinding.status === "ready"
                ? "AI 生产绑定检查通过"
                : draft.context.manufacturingBinding.issues.map(item => item.message).join("；")}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <select
              aria-label="模板状态"
              value={draft.templateStatus}
              onChange={event => draft.setTemplateStatus(event.target.value as "draft" | "active")}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-900"
            >
              <option value="active">启用 AI 边界</option>
              <option value="draft">保存草稿</option>
            </select>
            <button
              type="button"
              disabled={disabled || draft.busy}
              onClick={() => void draft.save("boundaries")}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-4 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              <Save size={13} aria-hidden="true" />
              {draft.busy ? "保存中..." : "保存 AI 边界与安全区"}
            </button>
          </div>
        </>
      )}

      {draft.notice && (
        <p role="status" className="rounded-lg bg-slate-900 px-3 py-2 text-[12px] font-medium text-white">
          {draft.notice}
        </p>
      )}
    </section>
  );
}
