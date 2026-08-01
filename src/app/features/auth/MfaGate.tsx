import { useCallback, useEffect, useState } from "react";
import { KeyRound, LoaderCircle, LogOut, QrCode, ShieldCheck } from "lucide-react";

import {
  beginTotpEnrollment,
  getMfaSecuritySnapshot,
  signOut,
  verifyTotpFactor,
  type AuthSession,
  type TotpEnrollment,
} from "../../services/supabase";
import { isPlatformAdmin, resolveMfaRequirement } from "./authSecurity";
import { readableMfaError, toQrCodeImageSource } from "./mfa";

type GateMode =
  | { type:"loading" }
  | { type:"enroll"; enrollment: TotpEnrollment | null }
  | { type:"verify"; factorId: string; factors: Array<{ id: string; label: string }> };

export function MfaGate({ session,onReady,onSignedOut }: {
  session: AuthSession;
  onReady: () => void;
  onSignedOut: () => void;
}) {
  const [mode,setMode] = useState<GateMode>({ type:"loading" });
  const [code,setCode] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const admin = isPlatformAdmin(session.user.app_metadata);

  const applySnapshot = useCallback((snapshot: Awaited<ReturnType<typeof getMfaSecuritySnapshot>>) => {
    const requirement = resolveMfaRequirement({
      admin,
      currentLevel:snapshot.currentLevel,
      verifiedTotpFactorIds:snapshot.verifiedTotpFactors.map(factor => factor.id),
    });
    if (requirement.type === "ready") return onReady();
    if (requirement.type === "enroll") return setMode({ type:"enroll",enrollment:null });
    const allowed = new Set(requirement.factorIds);
    const factors = snapshot.verifiedTotpFactors
      .filter(factor=>allowed.has(factor.id))
      .map((factor,index)=>({ id:factor.id,label:factor.friendly_name?.trim() || `验证器 ${index+1}` }));
    const factorId = factors[0]?.id;
    if (!factorId) return setError("未找到可用的身份验证器");
    setMode({ type:"verify",factorId,factors });
  },[admin,onReady]);

  useEffect(() => {
    let active = true;
    void getMfaSecuritySnapshot().then(snapshot => {
      if (active) applySnapshot(snapshot);
    }).catch(caught => {
      if (active) setError(readableMfaError(caught));
    });
    return () => { active = false; };
  },[applySnapshot]);

  const enroll = async () => {
    setBusy(true);setError("");
    try { setMode({ type:"enroll",enrollment:await beginTotpEnrollment() }); }
    catch (caught) { setError(readableMfaError(caught)); }
    finally { setBusy(false); }
  };

  const verify = async () => {
    const factorId = mode.type === "verify" ? mode.factorId : mode.type === "enroll" ? mode.enrollment?.factorId : null;
    if (!factorId || !/^\d{6}$/u.test(code)) return setError("请输入验证器生成的 6 位验证码");
    setBusy(true);setError("");
    try { await verifyTotpFactor(factorId,code);onReady(); }
    catch (caught) { setError(readableMfaError(caught)); }
    finally { setBusy(false); }
  };

  const enrollment = mode.type === "enroll" ? mode.enrollment : null;
  return <div className="flex h-full flex-col bg-[#f5f5f4] px-6 pb-8 pt-12 text-slate-950">
    <div className="mb-8 flex h-12 w-12 items-center justify-center rounded-[16px] bg-slate-950 text-white"><ShieldCheck size={20}/></div>
    <h1 className="text-[28px] font-black tracking-tight">{mode.type === "enroll" ? "保护管理员账号" : "双重验证"}</h1>
    <p className="mt-2 text-[13px] leading-6 text-slate-500">{mode.type === "enroll" ? "管理员必须绑定验证器后才能进入平台后台。" : "验证已有的 TOTP 因子以恢复安全会话。"}</p>
    {mode.type === "loading" && <p role="status" className="mt-10 flex items-center gap-2 text-[13px] font-bold text-slate-500"><LoaderCircle size={17} className="animate-spin"/>正在检查验证因子</p>}
    {mode.type === "enroll" && !enrollment && <button type="button" disabled={busy} onClick={()=>void enroll()} className="mt-7 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white"><QrCode size={17}/>生成绑定二维码</button>}
    {enrollment && <div className="mt-6 text-center"><img src={toQrCodeImageSource(enrollment.qrCode)} alt="身份验证器绑定二维码" className="mx-auto h-44 w-44 rounded-[18px] bg-white p-3"/><p className="mt-3 select-all break-all font-mono text-[11px] font-bold">{enrollment.secret}</p></div>}
    {mode.type === "verify" && mode.factors.length>1 && <div className="mt-5 grid gap-2" role="radiogroup" aria-label="选择身份验证器">{mode.factors.map(factor=><button key={factor.id} type="button" role="radio" aria-checked={mode.factorId===factor.id} onClick={()=>{setCode("");setMode({ ...mode,factorId:factor.id });}} className={`rounded-[12px] px-3 py-2 text-left text-[11px] font-extrabold ${mode.factorId===factor.id?"bg-slate-950 text-white":"bg-white text-slate-700"}`}>{factor.label}</button>)}</div>}
    {(mode.type === "verify" || enrollment) && <form className="mt-5" onSubmit={event=>{event.preventDefault();void verify();}}><label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4"><KeyRound size={17} className="text-slate-400"/><input value={code} onChange={event=>setCode(event.target.value.replace(/\D/gu,"").slice(0,6))} inputMode="numeric" autoComplete="one-time-code" aria-label="6 位身份验证码" placeholder="6 位验证码" className="min-w-0 flex-1 bg-transparent text-[16px] font-bold tracking-[0.28em] outline-none"/></label><button type="submit" disabled={busy} className="mt-4 h-12 w-full rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white">{busy?"正在验证":"验证并进入"}</button></form>}
    {error && <p role="alert" className="mt-4 rounded-[12px] bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">{error}</p>}
    <button type="button" disabled={busy} onClick={()=>void signOut().finally(onSignedOut)} className="mt-auto flex items-center justify-center gap-2 text-[12px] font-bold text-slate-500"><LogOut size={15}/>退出当前账号</button>
  </div>;
}
