import { useCallback, useEffect, useState } from "react";
import { KeyRound, LoaderCircle, Plus, ShieldCheck, Trash2 } from "lucide-react";

import {
  beginTotpEnrollment,
  getMfaSecuritySnapshot,
  unenrollTotpFactor,
  verifyTotpFactor,
  type TotpEnrollment,
} from "../../services/supabase";
import { readableMfaError,toQrCodeImageSource } from "./mfa";

export function MfaSettings() {
  const [snapshot,setSnapshot] = useState<Awaited<ReturnType<typeof getMfaSecuritySnapshot>> | null>(null);
  const [enrollment,setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code,setCode] = useState("");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const load=useCallback(async()=>{
    try { setSnapshot(await getMfaSecuritySnapshot()); }
    catch (caught) { setNotice(readableMfaError(caught)); }
  },[]);
  useEffect(()=>{ const task=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(task); },[load]);
  const start=async()=>{setBusy(true);setNotice("");try{setEnrollment(await beginTotpEnrollment(`IDO 备用验证器 ${new Date().toLocaleDateString()}`));}catch(caught){setNotice(readableMfaError(caught));}finally{setBusy(false);}};
  const confirm=async()=>{if(!enrollment||!/^\d{6}$/u.test(code))return setNotice("请输入 6 位验证码");setBusy(true);try{await verifyTotpFactor(enrollment.factorId,code);setEnrollment(null);setCode("");await load();setNotice("备用验证器已绑定");}catch(caught){setNotice(readableMfaError(caught));}finally{setBusy(false);}};
  const remove=async(factorId:string)=>{if((snapshot?.verifiedTotpFactors.length||0)<=1)return setNotice("管理员至少保留一个验证器");setBusy(true);try{await unenrollTotpFactor(factorId);await load();setNotice("验证器已移除");}catch(caught){setNotice(readableMfaError(caught));}finally{setBusy(false);}};
  const factors=snapshot?.verifiedTotpFactors||[];
  return <section className="rounded-[18px] border border-slate-200 bg-white p-4"><h4 className="flex items-center gap-2 text-[13px] font-extrabold"><ShieldCheck size={15}/>双重验证与备用验证器</h4><p className="mt-1 text-[9px] leading-4 text-slate-500">管理员可绑定多个 TOTP 验证器；任意一个都能用于会话恢复。</p>{!snapshot?<p className="mt-3 flex items-center gap-2 text-[10px] text-slate-500"><LoaderCircle size={13} className="animate-spin"/>正在读取安全设置</p>:<div className="mt-3 space-y-2">{factors.map((factor,index)=><div key={factor.id} className="flex items-center justify-between rounded-[12px] bg-slate-50 px-3 py-2"><span className="text-[10px] font-bold">{factor.friendly_name?.trim()||`验证器 ${index+1}`}</span><button type="button" disabled={busy||factors.length<=1} onClick={()=>void remove(factor.id)} aria-label="移除验证器" className="text-rose-600 disabled:opacity-30"><Trash2 size={13}/></button></div>)}</div>}{enrollment?<div className="mt-3 rounded-[14px] bg-slate-50 p-3 text-center"><img src={toQrCodeImageSource(enrollment.qrCode)} alt="备用验证器二维码" className="mx-auto h-36 w-36 bg-white p-2"/><p className="mt-2 select-all break-all font-mono text-[9px]">{enrollment.secret}</p><div className="mt-2 flex gap-2"><input value={code} onChange={event=>setCode(event.target.value.replace(/\D/gu,"").slice(0,6))} aria-label="备用验证器验证码" placeholder="6 位验证码" className="h-9 min-w-0 flex-1 rounded-[10px] bg-white px-3 text-[12px] ring-1 ring-slate-200"/><button type="button" disabled={busy} onClick={()=>void confirm()} className="rounded-[10px] bg-slate-950 px-3 text-[10px] font-extrabold text-white"><KeyRound size={13}/></button></div></div>:<button type="button" disabled={busy||factors.length>=10} onClick={()=>void start()} className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-[11px] bg-slate-950 text-[10px] font-extrabold text-white"><Plus size={13}/>绑定备用验证器</button>}{notice&&<p role="status" className="mt-2 rounded-[10px] bg-indigo-50 px-2.5 py-2 text-[9px] text-indigo-700">{notice}</p>}</section>;
}
