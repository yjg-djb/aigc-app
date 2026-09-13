import { useState } from "react";
import { apiRequest } from "../../services/httpClient";
import { useManagementPage } from "./useManagementPage";
import { UserRoleEditor } from "./UserRoleEditor";
type Domain = "store" | "platform";
interface Account { id:string;display_name:string;identity_subject:string;status:"active"|"suspended";version:number;store_id:string|null;store_name:string|null;roles:{role:string;status:string}[] }
const control="min-h-11 rounded-lg border border-slate-300 bg-white px-3";
export function ManagementAccounts({domain,canManage}:{domain:Domain;canManage:boolean}) {
  const path=`/api/admin/management-accounts?domain=${domain}`, {page,error,busy,refresh,more}=useManagementPage<Account>(path);
  const [create,setCreate]=useState(false);
  return <section><h2 className="text-2xl font-bold">{domain==="store"?"店铺管理账号":"平台管理账号"}</h2>
    <p className="my-4 text-sm leading-6 text-slate-600">{domain==="store"?"店铺管理员使用独立账号登录，仅能管理明确绑定的店铺。APP 用户和店铺所有者不会自动获得后台权限。":"平台管理员使用独立账号登录，完成双重验证后按岗位授权操作。APP 用户和店铺管理员不能通过角色升级进入平台后台。"}</p>
    <div className="flex flex-wrap gap-3"><button className={control} onClick={refresh}>刷新账号</button>{canManage&&<button className={control} onClick={()=>setCreate(v=>!v)}>{create?"收起登记":"登记管理账号"}</button>}</div>
    {create&&canManage&&<Register domain={domain} onSaved={()=>{setCreate(false);refresh();}}/>}
    {error&&<p role="alert" className="my-4 text-rose-700">{error}</p>}
    {!page&&!error?<p role="status" className="my-4">正在读取管理账号…</p>:page?.items.length===0?<p className="my-5">尚未登记此类管理账号。</p>:page?.items.map(account=><AccountCard key={`${account.id}:${account.version}`} account={account} domain={domain} canManage={canManage} onSaved={refresh}/>)}
    {page?.next_cursor&&<button className={control} disabled={busy} onClick={()=>void more()}>加载更多账号</button>}
  </section>;
}
function Register({domain,onSaved}:{domain:Domain;onSaved:()=>void}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[intent,setIntent]=useState<{signature:string;key:string}|null>(null);
  const submit=async(form:FormData)=>{setBusy(true);setError("");const values=Object.fromEntries(form.entries()),body={...values,domain},signature=JSON.stringify(body),key=intent?.signature===signature?intent.key:crypto.randomUUID();setIntent({signature,key});
    try{await apiRequest("/api/admin/management-accounts",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...body,idempotency_key:key})});onSaved();}
    catch(e){setError(e instanceof Error?e.message:"登记失败");}finally{setBusy(false);}};
  const fields=[["display_name","管理账号名称",40],["subject","独立身份账号编号（Subject）",255],...(domain==="store"?[["store_id","绑定店铺 ID",36]]:[]),["reason","登记原因",500]] as const;
  return <form className="my-5 max-w-2xl rounded-xl border bg-white p-5" onSubmit={e=>{e.preventDefault();void submit(new FormData(e.currentTarget));}}><h3 className="font-bold">登记{domain==="store"?"店铺":"平台"}账号</h3><p className="my-3 text-sm leading-6 text-slate-600">请先在对应的独立身份服务中创建登录账号，再登记其编号。此处不会创建密码，也不会将已有 APP 用户转换成管理账号。</p>{error&&<p role="alert" className="my-3 text-rose-700">{error}</p>}<fieldset disabled={busy} className="space-y-4">{fields.map(([name,label,max])=><label key={name} className="block text-sm">{label}<input name={String(name)} required maxLength={Number(max)} className={`${control} mt-2 w-full`}/></label>)}<button className={control}>{busy?"正在登记…":"保存账号登记"}</button></fieldset></form>;
}
function AccountCard({account,domain,canManage,onSaved}:{account:Account;domain:Domain;canManage:boolean;onSaved:()=>void}) {
  const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[intent,setIntent]=useState<{signature:string;key:string}|null>(null);
  const save=async()=>{const body={status:account.status==="active"?"suspended":"active",expected_version:account.version,reason},signature=JSON.stringify(body),key=intent?.signature===signature?intent.key:crypto.randomUUID();setIntent({signature,key});setBusy(true);setError("");
    try{await apiRequest(`/api/admin/management-accounts/${account.id}`,{method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({...body,idempotency_key:key})});onSaved();}catch(e){setError(e instanceof Error?e.message:"账号操作失败");}finally{setBusy(false);}};
  return <article className="my-4 rounded-xl border bg-white p-5"><h3 className="font-bold">{account.display_name} · {account.status==="active"?"启用":"已停用"}</h3><p className="my-3 break-all text-xs leading-6 text-slate-500">管理账号 ID：{account.id}<br/>身份账号编号：{account.identity_subject}</p>{domain==="store"?<p className="break-all text-sm">绑定店铺：{account.store_name||account.store_id}</p>:<p className="text-sm">平台岗位：{account.roles.filter(r=>r.status==="active").map(r=>r.role).join("、")||"尚未授权"}</p>}
    {canManage&&<><form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();void save();}}><label className="min-w-0 flex-1 text-sm">账号状态变更原因<input value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} className={`${control} mt-2 w-full`}/></label><button disabled={busy||reason.trim().length<4} className={`${control} disabled:opacity-40`}>{account.status==="active"?"停用账号":"恢复账号"}</button></form>{domain==="platform"&&<UserRoleEditor id={account.id} onChanged={async()=>onSaved()}/>}</>}
    {error&&<p role="alert" className="my-3 text-rose-700">{error}</p>}
  </article>;
}
