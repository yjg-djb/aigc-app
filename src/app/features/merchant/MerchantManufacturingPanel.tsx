import { useEffect,useState } from "react";
import { Factory,Loader2,Save,ShieldCheck } from "lucide-react";
import type { MarketApiProduct } from "../catalog/types";
import { getManufacturingProfile,getProductTemplate,saveManufacturingProfile,saveProductTemplate } from "./api";
import type { ManufacturingProfile,ProductTemplateContext } from "./types";
import { ChipField,EditableRows,FixedRows,type EditableRow,type FixedRow } from "./ManufacturingFields";
import { MANUFACTURING_PRESETS as presets,type ManufacturingListKey } from "./manufacturingPresets";
import { DesignZoneEditor } from "./DesignZoneEditor";
import type { StoredZone } from "./designZones";

const EMPTY_PROFILE={ equipment:[],materials:[],process:[],limitations:[],quality_checks:[],status:"draft" as const };
type ProfileDraft=Omit<ManufacturingProfile,"id"|"store_id"|"version"|"created_at"|"updated_at">;

const PROFILE_FIELDS:readonly { key:ManufacturingListKey;label:string;hint:string }[]=[
  { key:"process",label:"工艺",hint:"店铺实际能做的工艺。AI 只会用这里列出的工艺设计图案。" },
  { key:"materials",label:"材料",hint:"店铺备有、能用于定制的材料。" },
  { key:"equipment",label:"设备",hint:"主要生产设备，供平台审核与 AI 参考。" },
  { key:"limitations",label:"生产限制",hint:"做不到或有上限的地方，例如颜色数、尺寸、字数。AI 设计时会遵守。" },
  { key:"quality_checks",label:"质检能力",hint:"出货前能做的检查。" },
];

export function MerchantManufacturingPanel({ products,hasMoreProducts,productsBusy,productsError,onLoadMoreProducts,onRetryProducts }: { products:MarketApiProduct[];hasMoreProducts:boolean;productsBusy:boolean;productsError:string;onLoadMoreProducts:()=>void;onRetryProducts:()=>void }) {
  const [profile,setProfile]=useState<ProfileDraft>(EMPTY_PROFILE);
  const [selectedId,setSelectedId]=useState("");
  const [template,setTemplate]=useState<ProductTemplateContext|null>(null);
  const [baseModel,setBaseModel]=useState("");
  const [fixed,setFixed]=useState<readonly FixedRow[]>([]);
  const [editable,setEditable]=useState<readonly EditableRow[]>([]);
  const [allowedProcesses,setAllowedProcesses]=useState<readonly string[]>([]);
  const [requiredMaterials,setRequiredMaterials]=useState<readonly string[]>([]);
  const [forbiddenChanges,setForbiddenChanges]=useState<readonly string[]>([]);
  const [qualityChecks,setQualityChecks]=useState<readonly string[]>([]);
  const [templateStatus,setTemplateStatus]=useState<"draft"|"active">("draft");
  const [zones,setZones]=useState<readonly StoredZone[]>([]);
  const [zonesTouched,setZonesTouched]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");

  useEffect(()=>{ void getManufacturingProfile().then(current=>{
    if (current) setProfile({ equipment:current.equipment,materials:current.materials,process:current.process,limitations:current.limitations,quality_checks:current.quality_checks,status:current.status });
  }).catch(error=>setNotice(error instanceof Error ? error.message : "无法读取制造档案")).finally(()=>setLoading(false)); },[]);

  useEffect(()=>{
    if (!selectedId)return;let active=true;queueMicrotask(()=>{if(!active)return;setLoading(true);void getProductTemplate(selectedId).then(context=>{
      if(!active)return;setTemplate(context);const current=context.template;
      setBaseModel(current?.base_model || "");
      setFixed((current?.fixed_attributes || []).map(item=>({ label:item.label,value:item.value || "" })));
      setEditable((current?.editable_attributes || []).map(item=>({ label:item.label,options:item.options || [] })));
      setAllowedProcesses(current?.manufacturing_rules.allowed_processes || []);setRequiredMaterials(current?.manufacturing_rules.required_materials || []);
      setForbiddenChanges(current?.manufacturing_rules.forbidden_changes || []);setQualityChecks(current?.manufacturing_rules.quality_checks || []);
      setTemplateStatus(current?.status==="active" ? "active" : "draft");
      setZones(current?.manufacturing_rules.design_zones || []);setZonesTouched(false);
    }).catch(error=>{if(active)setNotice(error instanceof Error ? error.message : "无法读取商品模板");}).finally(()=>{if(active)setLoading(false);});});return()=>{active=false;};
  },[selectedId]);

  const saveProfile=async()=>{
    setBusy(true);setNotice("");
    try { const result=await saveManufacturingProfile(profile);setNotice(`制造档案已保存${result.templatesDeactivated ? `，${result.templatesDeactivated} 个不兼容模板已转为草稿` : ""}`); }
    catch(error) { setNotice(error instanceof Error ? error.message : "制造档案保存失败"); }
    finally { setBusy(false); }
  };

  const saveTemplate=async()=>{
    if (!selectedId) return;setBusy(true);setNotice("");
    const product=products.find(item=>item.id===selectedId);
    // Zones are sent only after an edit here (an omitted list keeps the stored zones), and only at positions the
    // template still offers, with processes it still allows.
    const offered=new Set(editable.flatMap(row=>row.options));
    const keptZones=zones.filter(zone=>offered.has(zone.option)&&zone.processes.every(process=>allowedProcesses.includes(process)));
    try {
      const result=await saveProductTemplate(selectedId,{
        title:`${product?.name || "商品"}定制模板`,base_model:baseModel,status:templateStatus,
        fixed_attributes:fixed.filter(row=>row.label.trim()).map((row,index)=>({ key:`fixed_${index+1}`,label:row.label.trim(),value:row.value.trim() })),
        editable_attributes:editable.filter(row=>row.label.trim()).map((row,index)=>({ key:`editable_${index+1}`,label:row.label.trim(),options:[...row.options] })),
        manufacturing_rules:{ allowed_processes:[...allowedProcesses],required_materials:[...requiredMaterials],forbidden_changes:[...forbiddenChanges],quality_checks:[...qualityChecks],
          ...(zonesTouched||keptZones.length!==zones.length ? { design_zones:keptZones } : {}) },
      });setTemplate(result);setZones(result.template?.manufacturing_rules.design_zones || keptZones);setZonesTouched(false);
      const dropped=zones.length-keptZones.length;
      setNotice((result.manufacturingBinding.status==="ready" ? "商品模板已保存，制造绑定检查通过" : "商品模板已保存为草稿")+(dropped ? `；${dropped} 个设计区域的位置或工艺已不在模板里，已移除` : ""));
    } catch(error) { setNotice(error instanceof Error ? error.message : "商品模板保存失败"); }
    finally { setBusy(false); }
  };

  if (loading && !template) return <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={16} className="animate-spin"/>正在读取制造配置</div>;
  const fromProfile="只能从上方店铺档案已有的项里选；需要新的请先在店铺档案里添加并保存。";
  // Edits start only after the selected product's template has loaded, so a late response never overwrites them.
  const templateReady=template!==null && template.product.id===selectedId;
  return <div className="space-y-4">
    <section className="space-y-3 rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center gap-2"><Factory size={17}/><h2 className="text-[15px] font-extrabold">店铺制造能力档案</h2></div>
      <p className="text-[10px] font-bold text-slate-400">整个店铺能做什么。商品模板里的工艺和材料只能从这里选。</p>
      {PROFILE_FIELDS.map(field=><ChipField key={field.key} label={field.label} hint={field.hint} value={profile[field.key]} presets={presets[field.key]}
        onChange={value=>setProfile(current=>({ ...current,[field.key]:[...value] }))}/>)}
      <div className="grid grid-cols-2 gap-2"><select value={profile.status} onChange={event=>setProfile(current=>({ ...current,status:event.target.value as "draft"|"active" }))} className="h-11 rounded-[13px] bg-slate-50 px-3 text-[11px] font-bold ring-1 ring-slate-200"><option value="draft">保存草稿</option><option value="active">启用档案</option></select><button disabled={busy} onClick={()=>void saveProfile()} className="flex h-11 items-center justify-center gap-2 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-40"><Save size={14}/>保存制造档案</button></div>
    </section>
    <section className="space-y-3 rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center gap-2"><ShieldCheck size={17}/><h2 className="text-[15px] font-extrabold">商品 AI 模板与制造绑定</h2></div>
      <p className="text-[10px] font-bold text-slate-400">单件商品具体允许怎么改。启用后，这里的「可用工艺」和「可调整属性」会自动同步到 APP 创作页「属性设置 · 模板定制选项」，AI 也会严格遵守；颜色/材质/尺码等物理底图切换则在商品「规格」里配置。</p>
      <select value={selectedId} onChange={event=>{const productId=event.target.value;setSelectedId(productId);if(!productId)setTemplate(null);}} className="h-11 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"><option value="">选择商品</option>{products.map(product=><option key={product.id} value={product.id}>{product.name} · {product.status || "draft"}</option>)}</select>
      {productsError?<div role="alert" className="rounded-[13px] bg-rose-50 px-3 py-3 text-[10px] font-bold text-rose-700"><p>{productsError}</p><button onClick={onRetryProducts} className="mt-2 h-11 rounded-[12px] bg-white px-4 ring-1 ring-rose-200">重试读取商品</button></div>:hasMoreProducts&&<button disabled={productsBusy} onClick={onLoadMoreProducts} className="h-11 w-full rounded-[13px] bg-slate-50 text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40">{productsBusy?"正在加载更多商品...":"加载更多可配置商品"}</button>}
      <p role="status" aria-live="polite" aria-atomic="true" className="text-[10px] font-bold text-slate-400">{productsBusy?"正在更新商品选项":hasMoreProducts?`已加载 ${products.length} 件商品，可继续加载`:`已加载全部 ${products.length} 件商品`}</p>
      {selectedId && !templateReady && <p role="status" className="text-[10px] font-bold text-slate-400">正在读取商品模板</p>}
      {selectedId && templateReady && <>
        <input value={baseModel} onChange={event=>setBaseModel(event.target.value)} placeholder="基础型号，例如：TEE-01 落肩短袖" aria-label="基础型号" className="h-11 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"/>
        <ChipField label="可用工艺" hint="这件商品能用的工艺。" value={allowedProcesses} onChange={setAllowedProcesses} restrictTo={profile.process} restrictHint={fromProfile}/>
        <ChipField label="必需材料" hint="这件商品必须使用的材料。" value={requiredMaterials} onChange={setRequiredMaterials} restrictTo={profile.materials} restrictHint={fromProfile}/>
        <FixedRows rows={fixed} onChange={setFixed} labels={presets.fixed_labels}/>
        <EditableRows rows={editable} onChange={setEditable} labels={presets.editable_labels}/>
        <DesignZoneEditor category={products.find(item=>item.id===selectedId)?.category || ""} options={[...new Set(editable.flatMap(row=>row.options))]} allowedProcesses={allowedProcesses}
          photos={[...new Set([...zones.map(zone=>zone.photo.url),...(()=>{const product=products.find(item=>item.id===selectedId);return [product?.cover_url,...(product?.gallery || [])].filter((url):url is string=>Boolean(url));})()])]}
          zones={zones} onChange={next=>{setZones(next);setZonesTouched(true);}}/>
        <ChipField label="禁止变更" hint="无论用户怎么要求都不能改的地方。" value={forbiddenChanges} onChange={setForbiddenChanges} presets={presets.forbidden_changes}/>
        <ChipField label="质检要求" hint="这件商品出货前要检查的项目。" value={qualityChecks} onChange={setQualityChecks} presets={[...new Set([...profile.quality_checks,...presets.quality_checks])]}/>
        {template && <div className={`rounded-[13px] px-3 py-2 text-[10px] font-bold ${template.manufacturingBinding.status==="ready" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{template.manufacturingBinding.status==="ready" ? "制造绑定检查通过" : template.manufacturingBinding.issues.map(item=>item.message).join("；")}</div>}
        <div className="grid grid-cols-2 gap-2"><select value={templateStatus} onChange={event=>setTemplateStatus(event.target.value as "draft"|"active")} className="h-11 rounded-[13px] bg-slate-50 px-3 text-[11px] font-bold ring-1 ring-slate-200"><option value="draft">保存草稿</option><option value="active">启用模板</option></select><button disabled={busy || !baseModel.trim()} onClick={()=>void saveTemplate()} className="h-11 rounded-[13px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">保存商品模板</button></div></>}
    </section>
    {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
  </div>;
}
