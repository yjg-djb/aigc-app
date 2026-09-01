import { useEffect,useState } from "react";
import { Factory,Loader2,Save,ShieldCheck } from "lucide-react";
import type { MarketApiProduct } from "../catalog/types";
import { getManufacturingProfile,getProductTemplate,saveManufacturingProfile,saveProductTemplate } from "./api";
import type { ManufacturingProfile,ProductTemplateContext } from "./types";

const EMPTY_PROFILE={ equipment:[],materials:[],process:[],limitations:[],quality_checks:[],status:"draft" as const };
function lines(value: string): string[] { return [...new Set(value.split(/[\n,，]/u).map(item=>item.trim()).filter(Boolean))]; }
function show(value: readonly string[]|undefined): string { return (value || []).join("\n"); }

export function MerchantManufacturingPanel({ products,hasMoreProducts,productsBusy,productsError,onLoadMoreProducts,onRetryProducts }: { products:MarketApiProduct[];hasMoreProducts:boolean;productsBusy:boolean;productsError:string;onLoadMoreProducts:()=>void;onRetryProducts:()=>void }) {
  const [profile,setProfile]=useState<Omit<ManufacturingProfile,"id"|"store_id"|"version"|"created_at"|"updated_at">>(EMPTY_PROFILE);
  const [selectedId,setSelectedId]=useState("");
  const [template,setTemplate]=useState<ProductTemplateContext|null>(null);
  const [baseModel,setBaseModel]=useState("");
  const [fixed,setFixed]=useState("");
  const [editable,setEditable]=useState("");
  const [allowedProcesses,setAllowedProcesses]=useState("");
  const [requiredMaterials,setRequiredMaterials]=useState("");
  const [forbiddenChanges,setForbiddenChanges]=useState("");
  const [qualityChecks,setQualityChecks]=useState("");
  const [templateStatus,setTemplateStatus]=useState<"draft"|"active">("draft");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");

  useEffect(()=>{ void getManufacturingProfile().then(current=>{
    if (current) setProfile({ equipment:current.equipment,materials:current.materials,process:current.process,limitations:current.limitations,quality_checks:current.quality_checks,status:current.status });
  }).catch(error=>setNotice(error instanceof Error ? error.message : "无法读取制造档案")).finally(()=>setLoading(false)); },[]);

  useEffect(()=>{
    if (!selectedId)return;let active=true;queueMicrotask(()=>{if(!active)return;setLoading(true);void getProductTemplate(selectedId).then(context=>{
      if(!active)return;setTemplate(context);const current=context.template;
      setBaseModel(current?.base_model || "");setFixed((current?.fixed_attributes || []).map(item=>`${item.label}=${item.value || ""}`).join("\n"));
      setEditable((current?.editable_attributes || []).map(item=>`${item.label}=${(item.options || []).join("|")}`).join("\n"));
      setAllowedProcesses(show(current?.manufacturing_rules.allowed_processes));setRequiredMaterials(show(current?.manufacturing_rules.required_materials));
      setForbiddenChanges(show(current?.manufacturing_rules.forbidden_changes));setQualityChecks(show(current?.manufacturing_rules.quality_checks));
      setTemplateStatus(current?.status==="active" ? "active" : "draft");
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
    try {
      const result=await saveProductTemplate(selectedId,{
        title:`${product?.name || "商品"}定制模板`,base_model:baseModel,status:templateStatus,
        fixed_attributes:lines(fixed).map((item,index)=>{ const [label,...rest]=item.split("=");return { key:`fixed_${index+1}`,label,value:rest.join("=").trim() }; }),
        editable_attributes:lines(editable).map((item,index)=>{ const [label,...rest]=item.split("=");return { key:`editable_${index+1}`,label,options:rest.join("=").split("|").map(value=>value.trim()).filter(Boolean) }; }),
        manufacturing_rules:{ allowed_processes:lines(allowedProcesses),required_materials:lines(requiredMaterials),forbidden_changes:lines(forbiddenChanges),quality_checks:lines(qualityChecks) },
      });setTemplate(result);setNotice(result.manufacturingBinding.status==="ready" ? "商品模板已保存，制造绑定检查通过" : "商品模板已保存为草稿");
    } catch(error) { setNotice(error instanceof Error ? error.message : "商品模板保存失败"); }
    finally { setBusy(false); }
  };

  const field=(key:keyof typeof profile,label:string)=><textarea value={show(profile[key] as string[])} onChange={event=>setProfile(current=>({ ...current,[key]:lines(event.target.value) }))} placeholder={`${label}，每行一项`} className="h-20 w-full resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] outline-none ring-1 ring-slate-200"/>;
  if (loading && !template) return <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={16} className="animate-spin"/>正在读取制造配置</div>;
  return <div className="space-y-4">
    <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="mb-3 flex items-center gap-2"><Factory size={17}/><h2 className="text-[15px] font-extrabold">店铺制造能力档案</h2></div><div className="grid grid-cols-2 gap-2">{field("equipment","设备")}{field("materials","材料")}{field("process","工艺")}{field("limitations","生产限制")}{field("quality_checks","质检能力")}</div>
      <div className="mt-3 grid grid-cols-2 gap-2"><select value={profile.status} onChange={event=>setProfile(current=>({ ...current,status:event.target.value as "draft"|"active" }))} className="h-11 rounded-[13px] bg-slate-50 px-3 text-[11px] font-bold ring-1 ring-slate-200"><option value="draft">保存草稿</option><option value="active">启用档案</option></select><button disabled={busy} onClick={()=>void saveProfile()} className="flex h-11 items-center justify-center gap-2 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-40"><Save size={14}/>保存制造档案</button></div>
    </section>
    <section className="space-y-3 rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center gap-2"><ShieldCheck size={17}/><h2 className="text-[15px] font-extrabold">商品 AI 模板与制造绑定</h2></div>
      <select value={selectedId} onChange={event=>{const productId=event.target.value;setSelectedId(productId);if(!productId)setTemplate(null);}} className="h-11 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"><option value="">选择商品</option>{products.map(product=><option key={product.id} value={product.id}>{product.name} · {product.status || "draft"}</option>)}</select>
      {productsError?<div role="alert" className="rounded-[13px] bg-rose-50 px-3 py-3 text-[10px] font-bold text-rose-700"><p>{productsError}</p><button onClick={onRetryProducts} className="mt-2 h-11 rounded-[12px] bg-white px-4 ring-1 ring-rose-200">重试读取商品</button></div>:hasMoreProducts&&<button disabled={productsBusy} onClick={onLoadMoreProducts} className="h-11 w-full rounded-[13px] bg-slate-50 text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40">{productsBusy?"正在加载更多商品...":"加载更多可配置商品"}</button>}
      <p role="status" aria-live="polite" aria-atomic="true" className="text-[10px] font-bold text-slate-400">{productsBusy?"正在更新商品选项":hasMoreProducts?`已加载 ${products.length} 件商品，可继续加载`:`已加载全部 ${products.length} 件商品`}</p>
      {selectedId && <><input value={baseModel} onChange={event=>setBaseModel(event.target.value)} placeholder="基础型号" className="h-11 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"/><textarea value={fixed} onChange={event=>setFixed(event.target.value)} placeholder={'固定属性，每行“名称=不可变边界”'} className="h-24 w-full resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/><textarea value={editable} onChange={event=>setEditable(event.target.value)} placeholder={'可编辑属性，每行“名称=选项1|选项2”'} className="h-24 w-full resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/>
        <div className="grid grid-cols-2 gap-2"><textarea value={allowedProcesses} onChange={event=>setAllowedProcesses(event.target.value)} placeholder="可用工艺" className="h-20 resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/><textarea value={requiredMaterials} onChange={event=>setRequiredMaterials(event.target.value)} placeholder="必需材料" className="h-20 resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/><textarea value={forbiddenChanges} onChange={event=>setForbiddenChanges(event.target.value)} placeholder="禁止变更" className="h-20 resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/><textarea value={qualityChecks} onChange={event=>setQualityChecks(event.target.value)} placeholder="质检要求" className="h-20 resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/></div>
        {template && <div className={`rounded-[13px] px-3 py-2 text-[10px] font-bold ${template.manufacturingBinding.status==="ready" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{template.manufacturingBinding.status==="ready" ? "制造绑定检查通过" : template.manufacturingBinding.issues.map(item=>item.message).join("；")}</div>}
        <div className="grid grid-cols-2 gap-2"><select value={templateStatus} onChange={event=>setTemplateStatus(event.target.value as "draft"|"active")} className="h-11 rounded-[13px] bg-slate-50 px-3 text-[11px] font-bold ring-1 ring-slate-200"><option value="draft">保存草稿</option><option value="active">启用模板</option></select><button disabled={busy || !baseModel.trim()} onClick={()=>void saveTemplate()} className="h-11 rounded-[13px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">保存商品模板</button></div></>}
    </section>
    {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
  </div>;
}
