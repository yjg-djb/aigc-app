import { useMemo, useState } from "react";
import { Boxes, Image as ImageIcon, Loader2, PauseCircle, Pencil, PlayCircle, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";

import { CatalogImage } from "../../components/CatalogImage";
import { uploadProductImage } from "./api";
import type { MarketApiProduct, ProductVariant, ProductVariantInput } from "./types";
import { useMerchantProductVariants } from "./useMerchantProductVariants";

type ExtraAttributeRow = { key: string; value: string };
type VariantForm = {
  name: string;
  sku: string;
  barcode: string;
  imageUrl: string;
  price: string;
  stock: string;
  lowStockThreshold: string;
  weightGrams: string;
  color: string;
  size: string;
  material: string;
  process: string;
  extraAttributes: ExtraAttributeRow[];
};

const EMPTY_FORM: VariantForm = {
  name: "",
  sku: "",
  barcode: "",
  imageUrl: "",
  price: "",
  stock: "0",
  lowStockThreshold: "5",
  weightGrams: "",
  color: "",
  size: "",
  material: "",
  process: "",
  extraAttributes: [],
};

const COLOR_KEYS = new Set(["颜色", "color", "colour", "tone", "主色", "色系"]);
const SIZE_KEYS = new Set(["尺寸", "尺码", "size", "规格", "戒围", "圈号"]);
const MATERIAL_KEYS = new Set(["材质", "material", "面料", "材质成分"]);
const fieldClass = "mt-1 h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-400";

function pickFirstAttribute(attributes: Record<string, string> | undefined, aliases: Set<string>): string {
  if (!attributes) return "";
  for (const [key, value] of Object.entries(attributes)) {
    if (aliases.has(key.trim().toLowerCase()) && value.trim()) return value.trim();
  }
  return "";
}

export function variantToForm(variant: ProductVariant): VariantForm {
  const attributes = variant.attributes || {};
  const color = pickFirstAttribute(attributes, COLOR_KEYS);
  const size = pickFirstAttribute(attributes, SIZE_KEYS);
  const attrMaterial = pickFirstAttribute(attributes, MATERIAL_KEYS);
  const extraAttributes: ExtraAttributeRow[] = [];
  for (const [key, value] of Object.entries(attributes)) {
    const cleanKey = key.trim();
    const lower = cleanKey.toLowerCase();
    if (!cleanKey || !value.trim()) continue;
    if (COLOR_KEYS.has(lower) || SIZE_KEYS.has(lower) || MATERIAL_KEYS.has(lower)) continue;
    extraAttributes.push({ key: cleanKey, value: value.trim() });
  }
  return {
    name: variant.name,
    sku: variant.sku || "",
    barcode: variant.barcode || "",
    imageUrl: variant.image_url || "",
    price: String(variant.price),
    stock: String(variant.stock),
    lowStockThreshold: String(variant.low_stock_threshold ?? 5),
    weightGrams: variant.weight_grams == null ? "" : String(variant.weight_grams),
    color,
    size,
    material: attrMaterial || String(variant.manufacturing_spec?.material || ""),
    process: String(variant.manufacturing_spec?.process || ""),
    extraAttributes,
  };
}

export function variantFormToInput(form: VariantForm, existingSpec?: Record<string, unknown>): ProductVariantInput {
  const entries: Array<[string, string]> = [];
  if (form.color.trim()) entries.push(["颜色", form.color.trim()]);
  if (form.material.trim()) entries.push(["材质", form.material.trim()]);
  if (form.size.trim()) entries.push(["尺寸", form.size.trim()]);
  const seen = new Set(entries.map(([key]) => key.toLowerCase()));
  for (const row of form.extraAttributes) {
    const key = row.key.trim();
    const value = row.value.trim();
    if (!key || !value || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    entries.push([key, value]);
  }
  return {
    name: form.name.trim(),
    sku: form.sku.trim() || null,
    barcode: form.barcode.trim() || null,
    image_url: form.imageUrl.trim() || null,
    price: Number(form.price || 0),
    stock: Number(form.stock || 0),
    low_stock_threshold: Number(form.lowStockThreshold || 0),
    weight_grams: form.weightGrams ? Number(form.weightGrams) : null,
    manufacturing_spec: {
      ...(existingSpec || {}),
      material: form.material.trim(),
      process: form.process.trim(),
    },
    attributes: Object.fromEntries(entries),
  };
}

function TextField({ label, value, onChange, placeholder, inputMode }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; inputMode?: "text" | "decimal" | "numeric" }) {
  return <label className="block text-[10px] font-bold text-slate-600"><span>{label}</span><input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} inputMode={inputMode} className={fieldClass} /></label>;
}

type AxisDraft = { label: string; values: string };
const defaultAxes = (): AxisDraft[] => [{ label: "颜色", values: "" }, { label: "尺码", values: "" }];
const PRESET_EXTRA_AXES = ["材质", "适配型号", "圈号", "版型", "款式"] as const;
const QUICK_AXIS_TEMPLATES: ReadonlyArray<{ readonly label: string; readonly axes: () => AxisDraft[] }> = [
  { label: "服装（颜色 × 尺码）", axes: () => [{ label: "颜色", values: "" }, { label: "尺码", values: "" }] },
  { label: "饰品（材质 × 圈号）", axes: () => [{ label: "材质", values: "" }, { label: "圈号", values: "" }] },
  { label: "配件/保护壳（适配型号 × 颜色）", axes: () => [{ label: "适配型号", values: "" }, { label: "颜色", values: "" }] },
];
// Standard attribute names keep canonical keys the APP already normalizes; custom axes preserve their label so APP displays them cleanly.
const AXIS_KEYS: Record<string, string> = { 颜色: "color", 尺码: "size", 尺寸: "size", 材质: "material", 适配型号: "model", 型号: "model" };

export type VisualPhotoGroup = {
  readonly axisLabel: "颜色" | "材质";
  readonly value: string;
  readonly variants: readonly ProductVariant[];
  readonly previewUrl: string | null;
  readonly syncedCount: number;
};

export function buildVisualPhotoGroups(items: readonly ProductVariant[]): readonly VisualPhotoGroup[] {
  const byColor = new Map<string, ProductVariant[]>();
  const byMaterial = new Map<string, ProductVariant[]>();
  for (const variant of items) {
    const color = pickFirstAttribute(variant.attributes, COLOR_KEYS);
    if (color) byColor.set(color, [...(byColor.get(color) ?? []), variant]);
    const material = pickFirstAttribute(variant.attributes, MATERIAL_KEYS);
    if (material) byMaterial.set(material, [...(byMaterial.get(material) ?? []), variant]);
  }
  const useColor = byColor.size > 0;
  const source = useColor ? byColor : byMaterial;
  const axisLabel: "颜色" | "材质" = useColor ? "颜色" : "材质";
  return [...source.entries()].map(([value, variants]) => {
    const previewUrl = variants.find(item => Boolean(item.image_url?.trim()))?.image_url?.trim() || null;
    const syncedCount = previewUrl ? variants.filter(item => item.image_url?.trim() === previewUrl).length : 0;
    return { axisLabel, value, variants, previewUrl, syncedCount };
  });
}
function generationAxes(drafts: AxisDraft[]) {
  return drafts
    .map(draft => {
      const label = draft.label.trim();
      return {
        key: AXIS_KEYS[label] ?? label,
        label,
        values: [...new Set(draft.values.split(/[,，、]/u).map(value => value.trim()).filter(Boolean))],
      };
    })
    .filter(axis => axis.label && axis.values.length);
}

export function MerchantProductVariantManager({ product, onChanged }: { product: MarketApiProduct; onChanged: () => Promise<void> }) {
  const controller = useMerchantProductVariants(product.id, onChanged);
  const [formOpen, setFormOpen] = useState(false);
  const [generationOpen, setGenerationOpen] = useState(false);
  const [editing, setEditing] = useState<ProductVariant | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [batchPhotoOpen, setBatchPhotoOpen] = useState(false);
  const [uploadingGroup, setUploadingGroup] = useState<string | null>(null);
  const [form, setForm] = useState<VariantForm>(EMPTY_FORM);
  const [generation, setGeneration] = useState({ axes: defaultAxes(), skuPrefix: product.sku || `SKU-${product.id.slice(0, 8)}`, price: String(product.base_price), stock: "0", lowStockThreshold: "5" });
  const locked = product.status === "pending_review" || product.status === "suspended";
  const batchPhotoLocked = locked || product.status === "active";
  const totalStock = useMemo(() => controller.items.reduce((sum, item) => sum + Number(item.stock || 0), 0), [controller.items]);
  const productPhotos = useMemo(() => [...new Set([product.cover_url, ...(product.gallery || [])].filter((url): url is string => Boolean(url && url.trim())))], [product.cover_url, product.gallery]);
  const visualPhotoGroups = useMemo(() => buildVisualPhotoGroups(controller.items), [controller.items]);
  const update = <K extends keyof VariantForm>(key: K, value: VariantForm[K]) => setForm(current => ({ ...current, [key]: value }));
  const openCreate = () => { controller.clearNotice(); setEditing(null); setForm({ ...EMPTY_FORM, price: String(product.base_price) }); setFormOpen(true); setGenerationOpen(false); };
  const openEdit = (variant: ProductVariant) => { controller.clearNotice(); setEditing(variant); setForm(variantToForm(variant)); setFormOpen(true); setGenerationOpen(false); };
  const save = async () => {
    const payload = variantFormToInput(form, editing?.manufacturing_spec);
    const succeeded = editing ? await controller.update(editing, payload) : await controller.create(payload);
    if (succeeded) { setEditing(null); setForm(EMPTY_FORM); setFormOpen(false); }
  };
  const uploadVariantPhoto = async (file?: File) => {
    if (!file || uploadingImage) return;
    setUploadingImage(true);
    controller.clearNotice();
    try {
      const uploaded = await uploadProductImage(file);
      update("imageUrl", uploaded.url);
    } catch (error) {
      controller.reportError(error instanceof Error ? error.message : "规格图上传失败");
    } finally {
      setUploadingImage(false);
    }
  };
  const uploadGroupPhoto = async (group: VisualPhotoGroup, file?: File) => {
    if (!file || uploadingImage || controller.busy || batchPhotoLocked) return;
    setUploadingImage(true);
    setUploadingGroup(group.value);
    controller.clearNotice();
    try {
      const uploaded = await uploadProductImage(file);
      await controller.batchUpdateImages(group.variants, uploaded.url, `${group.axisLabel}：${group.value}`);
    } catch (error) {
      controller.reportError(error instanceof Error ? error.message : "规格图上传失败");
    } finally {
      setUploadingImage(false);
      setUploadingGroup(null);
    }
  };
  const canDeleteVariants = product.status === "draft" || product.status === "rejected";
  const activeSellableCount = useMemo(() => controller.items.filter(item => item.manufacturing_spec?.sale_paused !== true).length, [controller.items]);
  const remove = async (variant: ProductVariant) => { if (window.confirm(`确认删除规格“${variant.name}”吗？`)) await controller.remove(variant); };
  const toggleSalePause = async (variant: ProductVariant) => {
    const paused = variant.manufacturing_spec?.sale_paused === true;
    // Sale state is strictly separated from physical inventory: pausing/resuming never zeroes or fabricates stock.
    const { pre_pause_stock: _legacyPrePauseStock, ...baseSpec } = variant.manufacturing_spec || {};
    void _legacyPrePauseStock;
    const nextSpec = { ...baseSpec, sale_paused: !paused };
    await controller.update(variant, {
      name: variant.name,
      sku: variant.sku || null,
      barcode: variant.barcode || null,
      image_url: variant.image_url || null,
      price: Number(variant.price),
      stock: Number(variant.stock),
      low_stock_threshold: Number(variant.low_stock_threshold ?? 5),
      weight_grams: variant.weight_grams ?? null,
      attributes: variant.attributes || {},
      manufacturing_spec: nextSpec,
    });
  };
  const openGeneration = () => { controller.clearNotice(); setFormOpen(false); setGenerationOpen(true); setGeneration({ axes: defaultAxes(), skuPrefix: product.sku || `SKU-${product.id.slice(0, 8)}`, price: String(product.base_price), stock: "0", lowStockThreshold: "5" }); };
  const axes = generationAxes(generation.axes), combinations = axes.reduce((count, axis) => count * axis.values.length, axes.length ? 1 : 0);
  const preview = axes.reduce<string[]>((names, axis) => names.flatMap(name => axis.values.map(value => name ? `${name} / ${value}` : value)), [""]).slice(0, 12);
  const setAxis = (index: number, patch: Partial<AxisDraft>) => setGeneration(current => ({ ...current, axes: current.axes.map((axis, position) => position === index ? { ...axis, ...patch } : axis) }));
  const generate = async () => { if (!axes.length) { controller.reportError("请至少填写一个属性和它的选项，例如 颜色：黑色，白色"); return; } const succeeded = await controller.generate({ axes, sku_prefix: generation.skuPrefix.trim(), price: Number(generation.price), stock: Number(generation.stock), low_stock_threshold: Number(generation.lowStockThreshold) }); if (succeeded) setGenerationOpen(false); };
  const validForm = Boolean(form.name.trim()) && form.price.trim() !== "" && Number.isFinite(Number(form.price)) && Number(form.price) >= 0 && form.stock.trim() !== "" && Number.isInteger(Number(form.stock)) && Number(form.stock) >= 0;

  return <section aria-label="商品规格与库存" aria-busy={controller.loading || controller.loadingMore || controller.busy || uploadingImage} className="space-y-4">
    <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-bold text-white/55">当前商品</p><h2 className="mt-1 truncate text-[15px] font-extrabold">{product.name}</h2><p className="mt-1 text-[10px] text-white/60">基础售价 ¥{Number(product.base_price).toLocaleString("zh-CN")}</p></div><div className="flex flex-shrink-0 gap-2 text-center"><div className="rounded-[14px] bg-white/10 px-3 py-2"><p className="text-[15px] font-extrabold">{controller.items.length}</p><p className="text-[9px] text-white/55">已加载规格</p></div><div className="rounded-[14px] bg-white/10 px-3 py-2"><p className="text-[15px] font-extrabold">{totalStock}</p><p className="text-[9px] text-white/55">已加载库存</p></div></div></div>
      <p className="mt-3 text-[10px] leading-4 text-white/75">创作页联动：这里配置的颜色、材质、尺码及自定义规格属性会自动同步到 APP 创作页「属性设置」。为不同颜色/材质上传独立规格图后，用户切换属性即可实时切换画布实拍底图，并锁定给 AI 与下单页。调整库存、预警阈值或停用/恢复规格均免审即时生效。</p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3"><button disabled={locked || controller.busy} onClick={openGeneration} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-950 disabled:opacity-35"><Sparkles aria-hidden="true" size={14} />批量生成组合</button><button disabled={locked || controller.busy} onClick={openCreate} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-white/10 text-[11px] font-extrabold text-white ring-1 ring-white/15 disabled:opacity-35"><Plus aria-hidden="true" size={14} />新增单个规格</button>{visualPhotoGroups.length > 0 && <button type="button" disabled={batchPhotoLocked || controller.busy || uploadingImage} onClick={() => setBatchPhotoOpen(open => !open)} aria-expanded={batchPhotoOpen} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[14px] bg-white/10 text-[11px] font-extrabold text-white ring-1 ring-white/15 disabled:opacity-35 sm:col-span-1"><ImageIcon aria-hidden="true" size={14} />按{visualPhotoGroups[0]!.axisLabel}批量配图</button>}</div>
      {product.status === "active" && visualPhotoGroups.length > 0 && (
        <p className="mt-2 text-[12px] text-white/80">在售商品更换规格图需重新审核，暂不支持直接批量配图。库存和预警仍可单独调整。</p>
      )}
    </section>

    {!batchPhotoLocked && batchPhotoOpen && visualPhotoGroups.length > 0 && (
      <section aria-label="按属性批量同步规格图" className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-extrabold text-slate-900">按{visualPhotoGroups[0]!.axisLabel}批量同步规格实拍图</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              为每个{visualPhotoGroups[0]!.axisLabel}上传或选用 1 张实拍图，自动同步到该{visualPhotoGroups[0]!.axisLabel}下全部尺码/圈号规格。
              {controller.hasMore ? "（仅作用于当前已加载规格，如需覆盖更多请先加载下一页）" : ""}
            </p>
          </div>
          <button type="button" onClick={() => setBatchPhotoOpen(false)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭批量配图"><X aria-hidden="true" size={14} /></button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {visualPhotoGroups.map(group => (
            <div key={group.value} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-200/80">
              <div className="flex items-center gap-3">
                <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[12px] bg-white ring-1 ring-slate-200">
                  {group.previewUrl ? <CatalogImage src={group.previewUrl} alt={`${group.value}规格图`} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-slate-300"><ImageIcon size={18} aria-hidden="true" /></div>}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-extrabold text-slate-900">{group.value}</p>
                  <p className="text-[11px] text-slate-500">共 {group.variants.length} 个规格 · {group.previewUrl ? `${group.syncedCount}/${group.variants.length} 已用同图` : "尚未配图"}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[10px] bg-slate-900 px-2.5 text-[11px] font-bold text-white hover:bg-slate-800">
                      <Upload size={12} aria-hidden="true" />
                      {uploadingGroup === group.value ? "同步中..." : "上传并同步"}
                      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked || controller.busy || uploadingImage} className="hidden" onChange={event => { void uploadGroupPhoto(group, event.target.files?.[0]); event.currentTarget.value = ""; }} />
                    </label>
                    {group.previewUrl && (
                      <button type="button" disabled={locked || controller.busy || uploadingImage} onClick={() => void controller.batchUpdateImages(group.variants, null, `${group.axisLabel}：${group.value}`)} className="h-8 rounded-[10px] bg-white px-2.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 disabled:opacity-40">清除本组图</button>
                    )}
                  </div>
                </div>
              </div>
              {productPhotos.length > 0 && (
                <div className="mt-2.5 border-t border-slate-200/70 pt-2">
                  <p className="mb-1.5 text-[10px] font-bold text-slate-500">或点选商品图一键同步给「{group.value}」全部规格：</p>
                  <div className="flex flex-wrap gap-1.5">
                    {productPhotos.map((url, index) => (
                      <button key={url} type="button" disabled={locked || controller.busy || uploadingImage} onClick={() => void controller.batchUpdateImages(group.variants, url, `${group.axisLabel}：${group.value}`)} aria-label={`将商品图 ${index + 1} 同步给${group.value}`}
                        className={`h-10 w-10 overflow-hidden rounded-[8px] bg-white ring-2 transition disabled:opacity-40 ${group.previewUrl === url && group.syncedCount === group.variants.length ? "ring-slate-900" : "ring-transparent hover:ring-slate-400"}`}>
                        <CatalogImage src={url} alt="" className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    )}

    {product.status === "active" && controller.items.length > 0 && activeSellableCount <= 1 && (
      <p role="status" className="rounded-[16px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] font-semibold leading-5 text-amber-900">
        {activeSellableCount === 0
          ? "当前全部规格已停售，商品已在消费者端市场自动隐藏；点击任一规格的「恢复售卖」即可重新展示。"
          : "提示：当前仅剩 1 个在售规格，若停用最后在售规格，该商品将在消费者端市场自动隐藏（随时可一键恢复售卖）。"}
      </p>
    )}

    {generationOpen && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-cyan-100">
      <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2"><Sparkles aria-hidden="true" size={17} className="text-cyan-600" /><h2 className="text-[15px] font-extrabold">批量生成规格组合</h2></div><button disabled={controller.busy} onClick={() => setGenerationOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭规格组合生成器"><X aria-hidden="true" size={15} /></button></div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-bold text-slate-500">常用组合模板：</span>
        {QUICK_AXIS_TEMPLATES.map(template => (
          <button key={template.label} type="button" onClick={() => setGeneration(current => ({ ...current, axes: template.axes() }))} className="h-7 rounded-full bg-slate-100 px-2.5 text-[10px] font-bold text-slate-700 hover:bg-slate-200">{template.label}</button>
        ))}
      </div>
      <div className="space-y-2">{generation.axes.map((axis, index) => <div key={index} className="flex items-end gap-2"><div className="w-24 shrink-0"><TextField label={`属性 ${index + 1}`} value={axis.label} placeholder="颜色" onChange={value => setAxis(index, { label: value })} /></div><div className="min-w-0 flex-1"><TextField label={`${axis.label.trim() || `属性 ${index + 1}`}的选项（逗号分隔）`} value={axis.values} placeholder={index === 0 ? "极夜黑，冰川蓝 / 925银，18K金" : "S，M，L / 12号，14号"} onChange={value => setAxis(index, { values: value })} /></div><button type="button" disabled={generation.axes.length <= 1} onClick={() => setGeneration(current => ({ ...current, axes: current.axes.filter((_, position) => position !== index) }))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-slate-50 text-slate-500 disabled:opacity-30" aria-label={`删除属性${axis.label || index + 1}`}><X aria-hidden="true" size={14} /></button></div>)}</div>
      {generation.axes.length < 3 && <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setGeneration(current => ({ ...current, axes: [...current.axes, { label: "", values: "" }] }))} className="h-9 rounded-[12px] px-3 text-[11px] font-bold text-cyan-700 ring-1 ring-cyan-100">+ 添加属性</button>
        {PRESET_EXTRA_AXES.filter(preset => !generation.axes.some(axis => axis.label.trim() === preset)).map(preset => (
          <button key={preset} type="button" onClick={() => setGeneration(current => current.axes.length < 3 ? ({ ...current, axes: [...current.axes, { label: preset, values: "" }] }) : current)} className="h-8 rounded-full bg-slate-50 px-3 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100">+ {preset}</button>
        ))}
      </div>}
      <div id="variant-generation-help" aria-live="polite" className="mt-3 rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 text-slate-600">{combinations ? <><p className={combinations > 100 ? "font-bold text-rose-700" : "font-bold text-slate-800"}>{combinations > 100 ? `共 ${combinations} 个组合，单次最多 100 个，请减少选项` : `将生成 ${combinations} 个规格`}</p><p className="mt-1 break-words">{preview.join("、")}{combinations > preview.length ? " …" : ""}</p><p className="mt-1 text-[10px] text-slate-500">生成后可点单个规格的「编辑规格」为各颜色/材质上传专属实拍图。</p></> : <p>填写属性和选项后，这里会预览全部组合。最多 3 个属性，单商品最多 500 个规格。</p>}</div>
      <div className="mt-2 grid grid-cols-2 gap-2"><TextField label="SKU 前缀" value={generation.skuPrefix} onChange={value => setGeneration(current => ({ ...current, skuPrefix: value }))} /><TextField label="统一售价" value={generation.price} inputMode="decimal" onChange={value => setGeneration(current => ({ ...current, price: value }))} /><TextField label="初始库存" value={generation.stock} inputMode="numeric" onChange={value => setGeneration(current => ({ ...current, stock: value }))} /><TextField label="低库存阈值" value={generation.lowStockThreshold} inputMode="numeric" onChange={value => setGeneration(current => ({ ...current, lowStockThreshold: value }))} /></div>
      <button disabled={controller.busy || !combinations || combinations > 100} onClick={() => void generate()} className="mt-3 h-11 w-full rounded-[14px] bg-cyan-600 text-[12px] font-extrabold text-white disabled:opacity-40">{controller.busy ? "正在生成..." : "生成全部规格组合"}</button>
    </section>}

    {formOpen && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2"><Boxes aria-hidden="true" size={17} /><h2 className="text-[15px] font-extrabold">{editing ? "编辑规格" : "新增规格"}</h2></div><button disabled={controller.busy || uploadingImage} onClick={() => setFormOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭规格表单"><X aria-hidden="true" size={15} /></button></div>
      <div className="mb-3 rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-200/70">
        <div className="flex flex-wrap items-center gap-3">
          <div className="h-[72px] w-[72px] flex-shrink-0 overflow-hidden rounded-[12px] bg-white ring-1 ring-slate-200">
            {form.imageUrl ? <CatalogImage src={form.imageUrl} alt="规格实拍图预览" className="h-full w-full object-cover" /> : <div className="flex h-full flex-col items-center justify-center gap-1 text-slate-400"><ImageIcon size={18} aria-hidden="true" /><span className="text-[9px]">未设规格图</span></div>}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <p className="text-[11px] font-extrabold text-slate-800">规格实拍图（推荐为各颜色/材质上传对应图片）</p>
              <p className="text-[10px] text-slate-500">用户在 APP 创作页「属性设置」切到此规格时，画布将实时展示该实拍图并锁定给 AI 生成。</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] bg-slate-900 px-3 text-[11px] font-bold text-white hover:bg-slate-800">
                <Upload size={13} aria-hidden="true" />
                {uploadingImage ? "正在上传..." : "上传规格图"}
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadingImage || controller.busy} className="hidden" onChange={event => { void uploadVariantPhoto(event.target.files?.[0]); event.currentTarget.value = ""; }} />
              </label>
              {form.imageUrl && <button type="button" onClick={() => update("imageUrl", "")} className="h-9 rounded-[10px] bg-white px-3 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100">清除规格图</button>}
            </div>
          </div>
        </div>
        {productPhotos.length > 0 && <div className="mt-2.5 border-t border-slate-200/70 pt-2.5">
          <p className="mb-1.5 text-[10px] font-bold text-slate-500">或从当前商品图集快速选用：</p>
          <div className="flex flex-wrap gap-1.5">
            {productPhotos.map((url, index) => (
              <button key={url} type="button" onClick={() => update("imageUrl", url)} aria-label={`选用商品图 ${index + 1}`}
                className={`h-11 w-11 overflow-hidden rounded-[9px] bg-white ring-2 transition ${form.imageUrl === url ? "ring-slate-900" : "ring-transparent hover:ring-slate-300"}`}>
                <CatalogImage src={url} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><TextField label="规格名称（必填）" value={form.name} onChange={value => update("name", value)} placeholder="如 冰川蓝 / 防水尼龙 / M" /></div>
        <div className="col-span-2"><TextField label="规格 SKU" value={form.sku} onChange={value => update("sku", value)} /></div>
        <TextField label="条码" value={form.barcode} onChange={value => update("barcode", value)} />
        <TextField label="图片 HTTPS URL" value={form.imageUrl} onChange={value => update("imageUrl", value)} placeholder="https://" />
        <TextField label="颜色" value={form.color} onChange={value => update("color", value)} placeholder="如 极夜黑 / 冰川蓝" />
        <TextField label="材质" value={form.material} onChange={value => update("material", value)} placeholder="如 防水涂层尼龙 / 925银" />
        <TextField label="尺寸" value={form.size} onChange={value => update("size", value)} placeholder="如 S / M / L / 14号" />
        <TextField label="制造工艺" value={form.process} onChange={value => update("process", value)} placeholder="如 压胶 / 刺绣" />
        <TextField label="销售价格" value={form.price} inputMode="decimal" onChange={value => update("price", value)} />
        <TextField label="库存数量" value={form.stock} inputMode="numeric" onChange={value => update("stock", value)} />
        <TextField label="低库存阈值" value={form.lowStockThreshold} inputMode="numeric" onChange={value => update("lowStockThreshold", value)} />
        <TextField label="重量（克）" value={form.weightGrams} inputMode="numeric" onChange={value => update("weightGrams", value)} />
      </div>
      <div className="mt-3 rounded-[14px] bg-slate-50 p-3 ring-1 ring-slate-200/70">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-extrabold text-slate-800">其他销售规格属性（选填）</p>
            <p className="text-[10px] text-slate-500">如 版型、款式、内胆、成色、表面工艺等，保存后会同步到 APP「属性设置」。</p>
          </div>
          <button type="button" onClick={() => update("extraAttributes", [...form.extraAttributes, { key: "", value: "" }])} className="h-8 flex-shrink-0 rounded-[10px] bg-white px-2.5 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100">+ 添加属性</button>
        </div>
        {form.extraAttributes.length > 0 && <div className="mt-2 space-y-2">
          {form.extraAttributes.map((row, index) => (
            <div key={index} className="flex items-center gap-2">
              <input aria-label={`扩展属性名 ${index + 1}`} value={row.key} placeholder="属性名（如 版型）" onChange={event => update("extraAttributes", form.extraAttributes.map((item, pos) => pos === index ? { ...item, key: event.target.value } : item))} className="h-9 w-28 rounded-[10px] bg-white px-2.5 text-[11px] outline-none ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-400" />
              <input aria-label={`扩展属性值 ${index + 1}`} value={row.value} placeholder="属性值（如 宽松廓形）" onChange={event => update("extraAttributes", form.extraAttributes.map((item, pos) => pos === index ? { ...item, value: event.target.value } : item))} className="h-9 min-w-0 flex-1 rounded-[10px] bg-white px-2.5 text-[11px] outline-none ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-400" />
              <button type="button" aria-label={`删除扩展属性 ${index + 1}`} onClick={() => update("extraAttributes", form.extraAttributes.filter((_, pos) => pos !== index))} className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-rose-50 hover:text-rose-700"><X size={13} aria-hidden="true" /></button>
            </div>
          ))}
        </div>}
      </div>
      <p className="mt-2 text-[10px] leading-4 text-slate-500">更新和删除会携带当前规格版本；若另一端已修改，服务端会拒绝本次旧版本写入并要求刷新。</p>
      <button disabled={controller.busy || uploadingImage || !validForm} onClick={() => void save()} className="mt-3 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40">{controller.busy ? "正在保存..." : editing ? "保存规格与库存" : "添加规格"}</button>
    </section>}

    {controller.notice && <p role={controller.notice.kind} aria-live={controller.notice.kind === "alert" ? "assertive" : "polite"} aria-atomic="true" className={`rounded-[14px] px-3 py-2.5 text-center text-[11px] font-bold ${controller.notice.kind === "alert" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{controller.notice.text}</p>}
    {controller.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-12 text-[12px] font-bold text-slate-500"><Loader2 aria-hidden="true" size={17} className="animate-spin" />正在读取规格库存</div>
      : controller.error ? <div role="alert" className="rounded-[22px] bg-white px-4 py-10 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold text-rose-700">{controller.error}</p><button onClick={() => void controller.reload()} className="mt-3 h-11 rounded-[14px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重试读取规格</button></div>
      : controller.items.length === 0 ? <section className="rounded-[22px] bg-white py-12 text-center ring-1 ring-slate-100"><Boxes aria-hidden="true" size={27} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">还没有商品规格</p><p className="mt-1 text-[11px] text-slate-500">可先添加颜色、材质、尺寸、实拍图和库存</p></section>
      : <div className="grid gap-3 xl:grid-cols-2">{controller.items.map(variant => {
        const attributeEntries = Object.entries(variant.attributes || {}).filter(([, value]) => Boolean(String(value).trim()));
        const paused = variant.manufacturing_spec?.sale_paused === true;
        const previewSrc = variant.image_url || product.cover_url;
        return <article key={variant.id} className={`rounded-[20px] bg-white p-3.5 shadow-sm ring-1 ${paused ? "ring-amber-200 bg-amber-50/20" : "ring-slate-100"}`}>
          <div className="flex items-start gap-3">
            <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[12px] bg-slate-100 ring-1 ring-slate-200/70">
              {previewSrc ? <CatalogImage src={previewSrc} alt={variant.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={18} className="text-slate-300" aria-hidden="true" /></div>}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h3 className="truncate text-[13px] font-extrabold text-slate-900">{variant.name}</h3>
                  <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[9px] font-extrabold ${paused ? "bg-amber-100 text-amber-800" : variant.stock > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{paused ? "已停用" : variant.stock > 0 ? "有货" : "缺货"}</span>
                </div>
                <p className="flex-shrink-0 text-[14px] font-extrabold tabular-nums text-slate-950">¥{Number(variant.price).toLocaleString("zh-CN")}</p>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                <span className="truncate">{variant.sku || "未设置 SKU"} · {variant.image_url ? "独立规格图" : "沿用主图"}</span>
                <span className="font-bold text-slate-600 tabular-nums">库存 {variant.stock}</span>
              </div>
              {attributeEntries.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">
                {attributeEntries.map(([key, value]) => <span key={key} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">{key}：{value}</span>)}
              </div>}
            </div>
          </div>
          <div className={`mt-3 grid gap-2 ${canDeleteVariants ? "grid-cols-3" : "grid-cols-2"}`}>
            <button disabled={locked || controller.busy || !variant.updated_at} onClick={() => openEdit(variant)} className="flex h-10 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100 disabled:opacity-35"><Pencil aria-hidden="true" size={12} />编辑规格</button>
            <button disabled={locked || controller.busy || !variant.updated_at} onClick={() => void toggleSalePause(variant)} className={`flex h-10 items-center justify-center gap-1 rounded-[12px] text-[10px] font-extrabold disabled:opacity-35 ${paused ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{paused ? <><PlayCircle aria-hidden="true" size={12} />恢复售卖</> : <><PauseCircle aria-hidden="true" size={12} />停用规格</>}</button>
            {canDeleteVariants && <button disabled={locked || controller.busy || !variant.updated_at} onClick={() => void remove(variant)} className="flex h-10 items-center justify-center gap-1 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-700 disabled:opacity-40"><Trash2 aria-hidden="true" size={12} />删除</button>}
          </div>
        </article>;
      })}</div>}
    {!controller.loading && !controller.error && controller.items.length > 0 && <div className="space-y-2 text-center">{controller.continuationError ? <div role="alert" className="rounded-[14px] bg-rose-50 px-3 py-3 text-[11px] font-bold text-rose-700"><p>{controller.continuationError}</p><button onClick={() => void controller.loadMore()} className="mt-2 h-11 rounded-[13px] bg-white px-5 text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-200">重试加载下一页规格</button></div> : controller.hasMore && <button disabled={controller.loadingMore} onClick={() => void controller.loadMore()} className="h-11 w-full rounded-[14px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{controller.loadingMore ? "正在加载更多规格..." : "加载更多规格"}</button>}<p role="status" aria-live="polite" aria-atomic="true" className="text-[10px] font-bold text-slate-500">{controller.loadingMore ? "正在加载下一页规格" : controller.hasMore ? `已加载 ${controller.items.length} 个规格，可继续加载` : `已加载全部 ${controller.items.length} 个规格`}</p></div>}
  </section>;
}
