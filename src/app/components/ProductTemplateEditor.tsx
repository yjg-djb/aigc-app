import { useCallback, useMemo, useState } from "react";
import {
  Factory,
  Image as ImageIcon,
  Loader2,
  Package,
  Sparkles,
} from "lucide-react";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  getMerchantProductTemplate,
  saveMerchantProductTemplate,
  type MarketApiProduct,
  type ManufacturingBindingReport,
  type MerchantManufacturingProfile,
  type MerchantProductTemplate,
  type MerchantProductTemplateInput,
  type MerchantTemplateAttribute,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";

type ProductTemplateForm = {
  title: string;
  baseModel: string;
  fixedAttributes: string;
  editableAttributes: string;
  allowedProcesses: string;
  requiredMaterials: string;
  forbiddenChanges: string;
  qualityChecks: string;
};

const EMPTY_FORM: ProductTemplateForm = {
  title: "",
  baseModel: "",
  fixedAttributes: "",
  editableAttributes: "",
  allowedProcesses: "",
  requiredMaterials: "",
  forbiddenChanges: "",
  qualityChecks: "",
};

function splitList(value: string) {
  return Array.from(new Set(
    value
      .split(/[\n,，、]/)
      .map(item => item.trim())
      .filter(Boolean),
  ));
}

function listText(value?: string[]) {
  return Array.isArray(value) ? value.join("\n") : "";
}

function attributeText(
  value: MerchantTemplateAttribute[] | undefined,
  kind: "fixed" | "editable",
) {
  if (!Array.isArray(value)) return "";
  return value.map(attribute => {
    const detail = kind === "fixed"
      ? attribute.value || ""
      : (attribute.options || []).join("、");
    return detail ? `${attribute.label}｜${detail}` : attribute.label;
  }).join("\n");
}

function parseAttributeText(
  value: string,
  kind: "fixed" | "editable",
): MerchantTemplateAttribute[] {
  return value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [rawLabel, ...rawDetail] = line.split(/[|｜]/);
      const label = rawLabel.trim();
      const detail = rawDetail.join("｜").trim();
      return {
        key: `${kind}_${index + 1}`,
        label,
        ...(kind === "fixed"
          ? detail ? { value: detail } : {}
          : detail ? { options: splitList(detail) } : {}),
      };
    })
    .filter(attribute => attribute.label);
}

function templateToForm(
  template: MerchantProductTemplate | null,
  product: MarketApiProduct,
): ProductTemplateForm {
  if (!template) {
    return {
      ...EMPTY_FORM,
      title: `${product.name}定制模板`,
    };
  }
  return {
    title: template.title,
    baseModel: template.base_model,
    fixedAttributes: attributeText(template.fixed_attributes, "fixed"),
    editableAttributes: attributeText(template.editable_attributes, "editable"),
    allowedProcesses: listText(template.manufacturing_rules.allowed_processes),
    requiredMaterials: listText(template.manufacturing_rules.required_materials),
    forbiddenChanges: listText(template.manufacturing_rules.forbidden_changes),
    qualityChecks: listText(template.manufacturing_rules.quality_checks),
  };
}

export function ProductTemplateEditor({
  product: initialProduct,
  onOpenManufacturingProfile,
}: {
  product: MarketApiProduct;
  onOpenManufacturingProfile: () => void;
}) {
  const [product, setProduct] = useState(initialProduct);
  const [template, setTemplate] = useState<MerchantProductTemplate | null>(null);
  const [profile, setProfile] = useState<MerchantManufacturingProfile | null>(null);
  const [binding, setBinding] = useState<ManufacturingBindingReport | null>(null);
  const [form, setForm] = useState<ProductTemplateForm>(() => templateToForm(null, initialProduct));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const context = await getMerchantProductTemplate(initialProduct.id);
      setProduct(context.product);
      setTemplate(context.template);
      setProfile(context.manufacturingProfile);
      setBinding(context.manufacturingBinding || null);
      setForm(templateToForm(context.template, context.product));
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "无法读取商品模板")));
    } finally {
      setLoading(false);
    }
  }, [initialProduct.id]);

  useAsyncLoad(load);

  const fixedAttributes = useMemo(
    () => parseAttributeText(form.fixedAttributes, "fixed"),
    [form.fixedAttributes],
  );
  const editableAttributes = useMemo(
    () => parseAttributeText(form.editableAttributes, "editable"),
    [form.editableAttributes],
  );
  const draftIssues = useMemo(() => {
    const issues: string[] = [];
    if (!form.title.trim()) issues.push("模板名称");
    if (!form.baseModel.trim()) issues.push("基础型号");
    return issues;
  }, [form.baseModel, form.title]);
  const activationIssues = useMemo(() => {
    const issues = [...draftIssues];
    if (product.status !== "active") issues.push("商品尚未上架");
    if (product.customizable === false) issues.push("商品未开启定制");
    if (profile?.status !== "active") issues.push("制造能力档案未启用");
    if (!fixedAttributes.length) issues.push("固定属性");
    if (fixedAttributes.some(attribute => !attribute.value)) issues.push("固定属性说明");
    if (!editableAttributes.length) issues.push("可编辑属性");
    if (editableAttributes.some(attribute => !attribute.options?.length)) issues.push("可编辑选项");
    const allowedProcesses = splitList(form.allowedProcesses);
    const requiredMaterials = splitList(form.requiredMaterials);
    if (!allowedProcesses.length) issues.push("可用工艺");
    if (!requiredMaterials.length) issues.push("必需材料");
    if (!splitList(form.forbiddenChanges).length) issues.push("禁止变更");
    if (!splitList(form.qualityChecks).length) issues.push("质检要求");
    if (profile?.status === "active") {
      const unsupportedProcesses = allowedProcesses
        .filter(item => !profile.process.includes(item));
      const unsupportedMaterials = requiredMaterials
        .filter(item => !profile.materials.includes(item));
      if (unsupportedProcesses.length) issues.push(`档案不支持工艺：${unsupportedProcesses.join("、")}`);
      if (unsupportedMaterials.length) issues.push(`档案不支持材料：${unsupportedMaterials.join("、")}`);
    }
    const fixedLabels = new Set(fixedAttributes.map(attribute => attribute.label));
    const overlap = editableAttributes
      .map(attribute => attribute.label)
      .filter(label => fixedLabels.has(label));
    if (overlap.length) issues.push(`属性冲突：${overlap.join("、")}`);
    const persistedForm = template ? templateToForm(template, product) : null;
    const formMatchesSavedTemplate = persistedForm && JSON.stringify(persistedForm) === JSON.stringify(form);
    if (binding?.status === "blocked" && formMatchesSavedTemplate) {
      issues.push(...binding.issues.map(issue => issue.message));
    }
    return Array.from(new Set(issues));
  }, [
    draftIssues,
    editableAttributes,
    fixedAttributes,
    product,
    profile,
    binding,
    form,
    template,
  ]);

  const updateForm = <K extends keyof ProductTemplateForm>(
    key: K,
    value: ProductTemplateForm[K],
  ) => setForm(current => ({ ...current, [key]: value }));

  const save = async (status: "draft" | "active") => {
    setBusy(true);
    setNotice("");
    const input: MerchantProductTemplateInput = {
      title: form.title.trim(),
      base_model: form.baseModel.trim(),
      fixed_attributes: fixedAttributes,
      editable_attributes: editableAttributes,
      manufacturing_rules: {
        allowed_processes: splitList(form.allowedProcesses),
        required_materials: splitList(form.requiredMaterials),
        forbidden_changes: splitList(form.forbiddenChanges),
        quality_checks: splitList(form.qualityChecks),
      },
      status,
    };
    try {
      const result = await saveMerchantProductTemplate(product.id, input);
      setProduct(result.product);
      setTemplate(result.template);
      setProfile(result.manufacturingProfile ?? profile);
      setBinding(result.manufacturingBinding || null);
      setForm(templateToForm(result.template, result.product));
      setNotice(status === "active"
        ? "商品模板已启用，AI 创作会严格使用这套产品边界"
        : "商品模板已保存为草稿，不会被 AI 创作读取");
    } catch (error) {
      const failure = describeApiError(error, "商品模板保存失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await load();
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取商品模板</div>;
  }

  if (loadError) {
    return (
      <section role="alert" className="rounded-[22px] bg-rose-50 px-4 py-8 text-center ring-1 ring-rose-100">
        <p className="text-[12px] font-extrabold text-rose-700">{loadError}</p>
        <button onClick={() => void load()} className="mt-3 h-9 rounded-full bg-white px-4 text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-200">
          重新加载
        </button>
      </section>
    );
  }

  return (
    <>
      <section className={`rounded-[20px] p-3.5 ring-1 ${template?.status === "active" ? "bg-violet-50 text-violet-800 ring-violet-100" : "bg-amber-50 text-amber-800 ring-amber-100"}`}>
        <div className="flex items-start gap-3">
          <Sparkles size={17} className="mt-0.5 flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-extrabold">{template?.status === "active" ? "模板已启用" : "模板尚未启用"}</p>
              {template && <span className="text-[9px] font-bold opacity-60">版本 {template.version}</span>}
            </div>
            <p className="mt-1 text-[10px] font-bold leading-4 opacity-75">
              {template?.status === "active"
                ? "消费者进入该商品创作时，AI 会读取这里确认的固定边界和制造规则。"
                : "草稿不会进入消费者创作流程；确认产品与工厂资料后再启用。"}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="mb-3 flex items-center gap-2"><Package size={17} /><h2 className="text-[15px] font-extrabold">当前商品</h2></div>
        <div className="flex gap-3">
          <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-[14px] bg-slate-100">
            {product.cover_url
              ? <img src={product.cover_url} alt={product.name} className="h-full w-full object-cover" />
              : <div className="flex h-full items-center justify-center"><ImageIcon size={18} className="text-slate-300" /></div>}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-extrabold text-slate-900">{product.name}</p>
            <p className="mt-1 text-[10px] text-slate-400">{product.category} · {product.customizable ? "支持定制" : "仅直接购买"}</p>
            <p className={`mt-2 text-[10px] font-extrabold ${product.status === "active" ? "text-emerald-600" : "text-amber-600"}`}>
              {product.status === "active" ? "商品已上架，可启用模板" : "商品需先通过平台审核并上架"}
            </p>
          </div>
        </div>
      </section>

      <section data-testid="manufacturing-binding-report" className={`rounded-[22px] p-4 shadow-sm ring-1 ${binding?.status === "ready" ? "bg-emerald-50 ring-emerald-100" : "bg-amber-50 ring-amber-100"}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2"><Factory size={17} className={binding?.status === "ready" ? "text-emerald-700" : "text-amber-700"} /><h2 className="text-[15px] font-extrabold text-slate-950">制造一致性检查</h2></div>
            <p className="mt-1 text-[9px] font-bold leading-4 text-slate-500">平台类目、店铺能力、每个 SKU 与 AI 模板必须使用同一套可制造边界。</p>
          </div>
          <span className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[9px] font-extrabold ${binding?.status === "ready" ? "bg-white text-emerald-700" : "bg-white text-amber-700"}`}>{binding?.status === "ready" ? "校验通过" : binding ? "需要处理" : "等待检查"}</span>
        </div>
        {binding ? (
          <>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[
                ["类目要求", binding.required.limitations.length + binding.required.quality_checks.length],
                ["SKU 绑定", `${binding.variants.filter(item => item.status === "ready").length}/${binding.variants.length}`],
                ["异常项", binding.issues.length],
              ].map(([label, value]) => <div key={label} className="rounded-[13px] bg-white/80 p-2.5 text-center ring-1 ring-black/5"><p className="text-[9px] font-bold text-slate-400">{label}</p><p className="mt-1 text-[13px] font-extrabold text-slate-900">{value}</p></div>)}
            </div>
            {binding.issues.length ? (
              <div className="mt-3 space-y-1.5">{binding.issues.slice(0, 5).map((issue, index) => <p key={`${issue.code}-${issue.variant_id || index}`} className="rounded-[12px] bg-white/80 px-3 py-2 text-[9px] font-bold leading-4 text-amber-800">{issue.variant_name ? `${issue.variant_name}：` : ""}{issue.message}</p>)}</div>
            ) : <p className="mt-3 rounded-[13px] bg-white/80 px-3 py-2.5 text-[10px] font-bold leading-4 text-emerald-800">全部 SKU 的制造规格均符合平台类目，店铺能力与模板规则已完整覆盖。</p>}
          </>
        ) : <p className="mt-3 rounded-[13px] bg-white/70 px-3 py-2.5 text-[9px] font-bold leading-4 text-amber-700">保存模板后会生成逐 SKU 一致性报告；服务端仍会在启用时执行最终校验。</p>}
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="mb-3 flex items-center gap-2"><Sparkles size={17} /><h2 className="text-[15px] font-extrabold">产品设计边界</h2></div>
        <div className="space-y-3">
          <label className="block">
            <span className="text-[11px] font-extrabold text-slate-700">模板名称</span>
            <input value={form.title} onChange={event => updateForm("title", event.target.value)} placeholder="例如：城市科技滑雪服" className="mt-1.5 h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200 focus:ring-violet-300" />
          </label>
          <label className="block">
            <span className="text-[11px] font-extrabold text-slate-700">基础型号</span>
            <input value={form.baseModel} onChange={event => updateForm("baseModel", event.target.value)} placeholder="必须是已经确认可生产的基础版型或型号" className="mt-1.5 h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200 focus:ring-violet-300" />
          </label>
          <label className="block">
            <span className="text-[11px] font-extrabold text-slate-700">固定属性 · AI 不可修改</span>
            <textarea value={form.fixedAttributes} onChange={event => updateForm("fixedAttributes", event.target.value)} placeholder={"每行一项，使用“名称｜不可变边界”\n例如：基础版型｜保留现有运动版型"} className="mt-1.5 h-28 w-full resize-none rounded-[15px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200 focus:ring-violet-300" />
          </label>
          <label className="block">
            <span className="text-[11px] font-extrabold text-slate-700">可编辑属性 · 允许选项</span>
            <textarea value={form.editableAttributes} onChange={event => updateForm("editableAttributes", event.target.value)} placeholder={"每行一项，使用“名称｜选项1、选项2”\n例如：颜色｜炭黑、冰蓝、信号橙"} className="mt-1.5 h-28 w-full resize-none rounded-[15px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200 focus:ring-violet-300" />
          </label>
        </div>
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2"><Factory size={17} /><h2 className="text-[15px] font-extrabold">模板制造规则</h2></div>
            <p className="mt-1 text-[9px] font-bold leading-4 text-slate-400">只能从店铺已启用的真实能力中选择工艺和材料。</p>
          </div>
          <button onClick={onOpenManufacturingProfile} className="flex-shrink-0 rounded-full bg-cyan-50 px-2.5 py-1.5 text-[9px] font-extrabold text-cyan-700 ring-1 ring-cyan-100">维护制造能力</button>
        </div>

        {profile?.status === "active" ? (
          <div className="mt-3 space-y-2 rounded-[15px] bg-emerald-50 p-3 ring-1 ring-emerald-100">
            <p className="text-[9px] font-extrabold text-emerald-700">店铺档案已启用</p>
            <p className="text-[9px] font-bold leading-4 text-emerald-700/75">可用工艺：{profile.process.join("、")}</p>
            <p className="text-[9px] font-bold leading-4 text-emerald-700/75">可用材料：{profile.materials.join("、")}</p>
          </div>
        ) : (
          <div className="mt-3 rounded-[15px] bg-amber-50 p-3 text-[9px] font-bold leading-4 text-amber-700 ring-1 ring-amber-100">制造能力档案尚未启用，模板只能保存为草稿。</div>
        )}

        <div className="mt-3 space-y-3">
          {([
            ["allowedProcesses", "本模板可用工艺", "每行一项，必须来自店铺制造档案"],
            ["requiredMaterials", "本模板必需材料", "每行一项，必须来自店铺制造档案"],
            ["forbiddenChanges", "禁止变更", "例如：不可改变整体版型、不可破坏防水结构"],
            ["qualityChecks", "质检要求", "例如：图案避开压胶线、装饰不遮挡安全结构"],
          ] as const).map(([field, label, placeholder]) => (
            <label key={field} className="block">
              <span className="text-[11px] font-extrabold text-slate-700">{label}</span>
              <textarea value={form[field]} onChange={event => updateForm(field, event.target.value)} placeholder={`${placeholder}\n每行一项`} className="mt-1.5 h-24 w-full resize-none rounded-[15px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200 focus:ring-violet-300" />
            </label>
          ))}
        </div>

        <div className={`mt-3 rounded-[14px] px-3 py-2.5 text-[10px] font-bold leading-4 ${activationIssues.length ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
          {activationIssues.length
            ? `启用前还需处理：${activationIssues.join("；")}。可以先保存草稿。`
            : "商品、产品边界与制造规则已通过启用前检查。"}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button disabled={busy || draftIssues.length > 0} onClick={() => void save("draft")} className="h-11 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40">{busy ? "正在保存..." : "保存草稿"}</button>
          <button disabled={busy || activationIssues.length > 0} onClick={() => void save("active")} className="h-11 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-35">{busy ? "正在启用..." : "确认并启用"}</button>
        </div>
      </section>

      {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
    </>
  );
}
