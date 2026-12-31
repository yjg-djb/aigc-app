import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Factory, Loader2, Save, ShieldCheck } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import type { MarketApiProduct } from "../catalog/types";
import { getManufacturingProfile, getProductTemplate, saveManufacturingProfile, saveProductTemplate } from "./api";
import type { ManufacturingProfile, ProductTemplateContext } from "./types";
import { ChipField, EditableRows, FixedRows, type EditableRow, type FixedRow } from "./ManufacturingFields";
import { PRODUCT_CRAFT_MAX_ITEMS, PRODUCT_CUSTOM_SCOPE_MAX_ITEMS, validateCustomScopeLabel } from "./appInputLimits";
import { MANUFACTURING_PRESETS as presets, type ManufacturingListKey } from "./manufacturingPresets";
import { DesignZoneEditor } from "./DesignZoneEditor";
import { filterCompatibleZones, type StoredZone } from "./designZones";

const EMPTY_PROFILE = { equipment: [], materials: [], process: [], limitations: [], quality_checks: [], status: "draft" as const };
type ProfileDraft = Omit<ManufacturingProfile, "id" | "store_id" | "version" | "created_at" | "updated_at">;

const CORE_PROFILE_FIELDS: readonly { key: ManufacturingListKey; label: string; hint: string }[] = [
  { key: "process", label: "工艺", hint: "店铺实际支持做的定制工艺（每项 2–6 字）。单件商品模板将从中选用。" },
  { key: "materials", label: "材料", hint: "店铺备有、可用于定制生产的工业底材（选填）。" },
];

const ADVANCED_PROFILE_FIELDS: readonly { key: ManufacturingListKey; label: string; hint: string }[] = [
  { key: "equipment", label: "设备", hint: "主要生产设备，供平台审核参考（选填）。" },
  { key: "limitations", label: "生产限制", hint: "例如颜色数、尺寸、字数上限，AI 创作会按此约束（选填）。" },
  { key: "quality_checks", label: "质检能力", hint: "出货前可执行的检查项（选填）。" },
];

export function MerchantManufacturingPanel({
  products,
  hasMoreProducts,
  productsBusy,
  productsError,
  onLoadMoreProducts,
  onRetryProducts,
}: {
  products: MarketApiProduct[];
  hasMoreProducts: boolean;
  productsBusy: boolean;
  productsError: string;
  onLoadMoreProducts: () => void;
  onRetryProducts: () => void;
}) {
  const [profile, setProfile] = useState<ProfileDraft>(EMPTY_PROFILE);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [template, setTemplate] = useState<ProductTemplateContext | null>(null);
  const [baseModel, setBaseModel] = useState("");
  const [fixed, setFixed] = useState<readonly FixedRow[]>([]);
  const [editable, setEditable] = useState<readonly EditableRow[]>([]);
  const [allowedProcesses, setAllowedProcesses] = useState<readonly string[]>([]);
  const [requiredMaterials, setRequiredMaterials] = useState<readonly string[]>([]);
  const [forbiddenChanges, setForbiddenChanges] = useState<readonly string[]>([]);
  const [qualityChecks, setQualityChecks] = useState<readonly string[]>([]);
  const [exposeProcessesToBuyer, setExposeProcessesToBuyer] = useState(false);
  const [templateStatus, setTemplateStatus] = useState<"draft" | "active">("draft");
  const [zones, setZones] = useState<readonly StoredZone[]>([]);
  const [zonesTouched, setZonesTouched] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    void getManufacturingProfile()
      .then(current => {
        if (current) {
          setProfile({
            equipment: current.equipment,
            materials: current.materials,
            process: current.process,
            limitations: current.limitations,
            quality_checks: current.quality_checks,
            status: current.status,
          });
        }
      })
      .catch(error => setNotice(error instanceof Error ? error.message : "无法读取店铺能力库"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      void getProductTemplate(selectedId)
        .then(context => {
          if (!active) return;
          setTemplate(context);
          const current = context.template;
          setBaseModel(current?.base_model || context.product.name || "");
          setFixed((current?.fixed_attributes || []).map(item => ({ label: item.label, value: item.value || "" })));
          setEditable((current?.editable_attributes || []).map(item => ({ label: item.label, options: item.options || [] })));
          setAllowedProcesses(current?.manufacturing_rules.allowed_processes || []);
          setRequiredMaterials(current?.manufacturing_rules.required_materials || []);
          setForbiddenChanges(current?.manufacturing_rules.forbidden_changes || []);
          setQualityChecks(current?.manufacturing_rules.quality_checks || []);
          setExposeProcessesToBuyer(current?.manufacturing_rules.expose_processes_to_buyer === true);
          setTemplateStatus(current?.status === "active" ? "active" : "draft");
          setZones(current?.manufacturing_rules.design_zones || []);
          setZonesTouched(false);
        })
        .catch(error => {
          if (active) setNotice(error instanceof Error ? error.message : "无法读取商品模板");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => { active = false; };
  }, [selectedId]);

  const saveProfile = async () => {
    setBusy(true);
    setNotice("");
    try {
      const result = await saveManufacturingProfile(profile);
      setNotice(`店铺能力库已保存${result.templatesDeactivated ? `，${result.templatesDeactivated} 个不兼容模板已转为草稿` : ""}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "店铺能力库保存失败");
    } finally {
      setBusy(false);
    }
  };

  const saveTemplate = async () => {
    if (!selectedId) return;
    const product = products.find(item => item.id === selectedId);
    const nonEmptyEditable = editable.filter(row => row.label.trim());
    const initialLabels = new Set((template?.template?.editable_attributes || []).map(item => item.label.trim()));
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
    const resolvedBaseModel = baseModel.trim() || product?.name || "标准款";
    try {
      const result = await saveProductTemplate(selectedId, {
        title: `${product?.name || "商品"}定制模板`,
        base_model: resolvedBaseModel,
        status: templateStatus,
        fixed_attributes: fixed.filter(row => row.label.trim()).map((row, index) => ({ key: `fixed_${index + 1}`, label: row.label.trim(), value: row.value.trim() })),
        editable_attributes: nonEmptyEditable.map((row, index) => ({ key: `editable_${index + 1}`, label: row.label.trim(), options: [...row.options] })),
        manufacturing_rules: {
          allowed_processes: [...allowedProcesses],
          required_materials: [...requiredMaterials],
          forbidden_changes: [...forbiddenChanges],
          quality_checks: [...qualityChecks],
          expose_processes_to_buyer: exposeProcessesToBuyer,
          ...(zonesTouched || keptZones.length !== zones.length ? { design_zones: keptZones } : {}),
        },
      });
      setTemplate(result);
      setZones(result.template?.manufacturing_rules.design_zones || keptZones);
      setZonesTouched(false);
      const dropped = zones.length - keptZones.length;
      setNotice(
        (result.template?.status === "active"
          ? result.manufacturingBinding.status === "ready"
            ? "商品定制模板已启用，已同步到 AI 创作引擎"
            : "商品定制模板已启用（商品上架后即生效）"
          : "商品定制模板已保存为草稿") +
        (dropped ? `；${dropped} 个设计区域的位置或工艺已不在模板里，已移除` : ""),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "商品模板保存失败");
    } finally {
      setBusy(false);
    }
  };

  if (loading && !template) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-medium text-slate-400">
        <Loader2 size={16} className="animate-spin" />
        正在读取店铺能力库
      </div>
    );
  }

  const fromProfile = "只能从上方店铺能力库已有的项里选；需要新工艺请先在上方添加并保存。";
  const templateReady = template !== null && template.product.id === selectedId;
  const advancedCount = profile.equipment.length + profile.limitations.length + profile.quality_checks.length;

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2">
          <Factory size={17} aria-hidden="true" className="text-slate-700" />
          <h2 className="text-[15px] font-semibold text-slate-900">店铺能力库</h2>
          <InfoTip
            label="店铺能力库"
            text="维护店铺实际支持的定制工艺与工业底材。单件商品的 AI 边界与安全区仅可从这里选用，未配置的商品不会暴露无关工艺。"
          />
        </div>

        {CORE_PROFILE_FIELDS.map(field => (
          <ChipField
            key={field.key}
            label={field.label}
            hint={field.hint}
            value={profile[field.key]}
            presets={presets[field.key]}
            craftMode={field.key === "process"}
            onChange={value => setProfile(current => ({ ...current, [field.key]: [...value] }))}
          />
        ))}

        <div className="rounded-lg border border-slate-200 bg-slate-50/40">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen(open => !open)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <span className="flex items-center gap-1.5">
              {advancedOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
              高级配置（设备 / 通用限制 / 质检能力）
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200">
              {advancedCount > 0 ? `已填 ${advancedCount} 项` : "选填"}
            </span>
          </button>
          {advancedOpen && (
            <div className="space-y-3 border-t border-slate-200 p-3">
              {ADVANCED_PROFILE_FIELDS.map(field => (
                <ChipField
                  key={field.key}
                  label={field.label}
                  hint={field.hint}
                  value={profile[field.key]}
                  presets={presets[field.key]}
                  onChange={value => setProfile(current => ({ ...current, [field.key]: [...value] }))}
                />
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={profile.status}
            onChange={event => setProfile(current => ({ ...current, status: event.target.value as "draft" | "active" }))}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-900"
          >
            <option value="draft">保存草稿</option>
            <option value="active">启用能力库</option>
          </select>
          <button
            disabled={busy}
            onClick={() => void saveProfile()}
            className="flex h-10 items-center justify-center gap-2 rounded-lg bg-slate-900 text-[13px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <Save size={14} aria-hidden="true" />
            保存制造档案
          </button>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck size={17} aria-hidden="true" className="text-slate-700" />
          <h2 className="text-[15px] font-semibold text-slate-900">商品定制模板配置</h2>
          <InfoTip
            label="商品定制模板配置"
            text="单件商品的工艺边界与安全区已整合至「商品管理 → 编辑 → ③ AI 边界、安全区与定价」，也可在此按商品快捷管理。"
          />
        </div>
        <select
          value={selectedId}
          onChange={event => {
            const productId = event.target.value;
            setSelectedId(productId);
            if (!productId) setTemplate(null);
          }}
          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[13px] text-slate-900"
        >
          <option value="">选择商品</option>
          {products.map(product => (
            <option key={product.id} value={product.id}>
              {product.name} · {product.status === "active" ? "已上架" : product.status === "pending_review" ? "待审核" : product.status === "rejected" ? "已驳回" : "草稿"}
            </option>
          ))}
        </select>
        {productsError ? (
          <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-3 text-[12px] text-rose-700">
            <p>{productsError}</p>
            <button onClick={onRetryProducts} className="mt-2 h-9 rounded-lg border border-rose-200 bg-white px-4 text-[12px] font-medium">重试读取商品</button>
          </div>
        ) : hasMoreProducts && (
          <button
            disabled={productsBusy}
            onClick={onLoadMoreProducts}
            className="h-10 w-full rounded-lg border border-slate-200 bg-white text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            {productsBusy ? "正在加载更多商品..." : "加载更多可配置商品"}
          </button>
        )}
        {selectedId && !templateReady && <p role="status" className="text-[12px] text-slate-500">正在读取商品模板</p>}
        {selectedId && templateReady && (
          <>
            <input
              value={baseModel}
              onChange={event => setBaseModel(event.target.value)}
              placeholder="基础款型名称（选填，留空默认使用商品名称）"
              aria-label="基础型号"
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400"
            />
            <ChipField
              label="可用工艺"
              hint="这件商品允许使用的定制工艺，最多 3 项。"
              value={allowedProcesses}
              onChange={setAllowedProcesses}
              restrictTo={profile.process}
              restrictHint={fromProfile}
              maxItems={PRODUCT_CRAFT_MAX_ITEMS}
              craftMode
            />
            <ChipField
              label="必需材料"
              hint="这件商品必须使用的材料（选填）。"
              value={requiredMaterials}
              onChange={setRequiredMaterials}
              restrictTo={profile.materials}
              restrictHint={fromProfile}
            />
            <EditableRows rows={editable} onChange={setEditable} labels={presets.editable_labels} maxRows={PRODUCT_CUSTOM_SCOPE_MAX_ITEMS} />
            <DesignZoneEditor
              category={products.find(item => item.id === selectedId)?.category || ""}
              options={[...new Set(editable.flatMap(row => row.options))]}
              allowedProcesses={allowedProcesses}
              photos={[...new Set([
                ...zones.map(zone => zone.photo.url),
                ...(() => {
                  const product = products.find(item => item.id === selectedId);
                  return [product?.cover_url, ...(product?.gallery || [])].filter((url): url is string => Boolean(url));
                })(),
              ])]}
              zones={zones}
              onChange={next => { setZones(next); setZonesTouched(true); }}
            />
            <FixedRows rows={fixed} onChange={setFixed} labels={presets.fixed_labels} />
            <ChipField label="禁止变更" hint="无论买家如何描述都不能改变的部位（选填）。" value={forbiddenChanges} onChange={setForbiddenChanges} presets={presets.forbidden_changes} />
            <ChipField label="质检要求" hint="这件商品出货前要检查的项目（选填）。" value={qualityChecks} onChange={setQualityChecks} presets={[...new Set([...profile.quality_checks, ...presets.quality_checks])]} />
            {template && (
              <div className={`rounded-lg border px-3 py-2 text-[12px] font-medium ${template.manufacturingBinding.status === "ready" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                {template.manufacturingBinding.status === "ready" ? "制造绑定检查通过" : template.manufacturingBinding.issues.map(item => item.message).join("；")}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <select
                value={templateStatus}
                onChange={event => setTemplateStatus(event.target.value as "draft" | "active")}
                className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-900"
              >
                <option value="draft">保存草稿</option>
                <option value="active">启用模板</option>
              </select>
              <button
                disabled={busy}
                onClick={() => void saveTemplate()}
                className="h-10 rounded-lg bg-slate-900 text-[13px] font-semibold text-white hover:bg-slate-800 disabled:opacity-35"
              >
                保存商品模板
              </button>
            </div>
          </>
        )}
      </section>
      {notice && <p className="rounded-lg bg-slate-900 px-3 py-2.5 text-center text-[12px] font-medium text-white">{notice}</p>}
    </div>
  );
}
