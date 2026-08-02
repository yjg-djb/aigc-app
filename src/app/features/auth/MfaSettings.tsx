import { useState } from "react";
import { ExternalLink, LoaderCircle, ShieldCheck } from "lucide-react";

import { manageIdentity } from "../../services/identity";

export function MfaSettings() {
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const open=async()=>{
    setBusy(true);setNotice("");
    try { await manageIdentity(); }
    catch (caught) { setNotice(caught instanceof Error ? caught.message : "身份中心暂时不可用");setBusy(false); }
  };
  return <section className="rounded-[18px] border border-slate-200 bg-white p-4">
    <h4 className="flex items-center gap-2 text-[13px] font-extrabold"><ShieldCheck size={15}/>密码与双重验证</h4>
    <p className="mt-1 text-[9px] leading-4 text-slate-500">密码、TOTP 验证器和恢复设置统一在 IDO 身份中心管理，应用不会读取验证器密钥。</p>
    <button type="button" disabled={busy} onClick={()=>void open()} className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-[11px] bg-slate-950 text-[10px] font-extrabold text-white disabled:opacity-60">
      {busy?<LoaderCircle size={13} className="animate-spin"/>:<><ExternalLink size={13}/>打开身份安全设置</>}
    </button>
    {notice&&<p role="status" className="mt-2 rounded-[10px] bg-rose-50 px-2.5 py-2 text-[9px] text-rose-700">{notice}</p>}
  </section>;
}
