import { useEffect, useState } from "react";
import { KeyRound, LoaderCircle, LogOut, ShieldCheck } from "lucide-react";

import { requestMfa, signOut, type AuthSession } from "../../services/identity";
import { isPlatformAdmin } from "./authSecurity";

export function MfaGate({ session,onReady,onSignedOut }: {
  session: AuthSession;
  onReady: () => void;
  onSignedOut: () => void;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const admin = isPlatformAdmin(session.user.app_metadata);
  const ready = !admin || session.assuranceLevel === "aal2";

  useEffect(()=>{ if (ready) onReady(); },[onReady,ready]);

  if (ready) {
    return <div className="flex h-full items-center justify-center bg-[#f5f5f4] text-[13px] font-bold text-slate-500"><LoaderCircle size={17} className="mr-2 animate-spin"/>正在建立安全会话</div>;
  }

  const verify=async()=>{
    setBusy(true);setError("");
    try { await requestMfa(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "无法启动双重验证");setBusy(false); }
  };

  return <div className="flex h-full flex-col bg-[#f5f5f4] px-6 pb-8 pt-12 text-slate-950">
    <div className="mb-8 flex h-12 w-12 items-center justify-center rounded-[16px] bg-slate-950 text-white"><ShieldCheck size={20}/></div>
    <h1 className="text-[28px] font-black tracking-tight">管理员双重验证</h1>
    <p className="mt-2 text-[13px] leading-6 text-slate-500">平台管理操作要求 Keycloak 确认密码与 TOTP。验证完成后会自动返回当前页面。</p>
    <button type="button" disabled={busy} onClick={()=>void verify()} className="mt-7 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white disabled:opacity-60">
      {busy?<LoaderCircle size={17} className="animate-spin"/>:<><KeyRound size={17}/>继续双重验证</>}
    </button>
    {error&&<p role="alert" className="mt-4 rounded-[12px] bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">{error}</p>}
    <button type="button" disabled={busy} onClick={()=>void signOut().finally(onSignedOut)} className="mt-auto flex items-center justify-center gap-2 text-[12px] font-bold text-slate-500"><LogOut size={15}/>退出当前账号</button>
  </div>;
}
