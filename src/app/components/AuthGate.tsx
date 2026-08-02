import { useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, Mail, UserRoundPlus } from "lucide-react";

import { IdoBrandIcon } from "./IdoBrand";
import { signIn, signUp, startPasswordRecovery } from "../services/identity";

function readableIdentityError(error: unknown) {
  return error instanceof Error ? error.message : "身份服务暂时不可用，请稍后重试";
}

export function AuthGate() {
  const [email,setEmail] = useState("");
  const [busy,setBusy] = useState<"login" | "register" | "reset" | null>(null);
  const [error,setError] = useState<string | null>(null);

  const redirect = async (action: "login" | "register" | "reset") => {
    setBusy(action);
    setError(null);
    try {
      if (action === "register") await signUp();
      else if (action === "reset") await startPasswordRecovery(email);
      else await signIn(email);
    } catch (caught) {
      setError(readableIdentityError(caught));
      setBusy(null);
    }
  };

  return (
    <div className="mobile-auth-gate flex h-full flex-col bg-[#f5f5f4] px-6 pb-8 pt-12 text-slate-950">
      <div className="mb-8 flex h-12 w-12 items-center justify-center rounded-[16px] bg-slate-950 text-white shadow-[0_12px_30px_rgba(15,23,42,0.18)]">
        <IdoBrandIcon className="h-12 w-12 rounded-[16px]" />
      </div>
      <h1 className="text-[28px] font-black tracking-tight">开始你的专属创作</h1>
      <p className="mt-2 max-w-[300px] text-[13px] leading-6 text-slate-500">
        使用 IDO 身份中心安全登录。密码、邮箱验证和双重验证均由独立身份服务处理。
      </p>

      <label className="mt-7 flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
        <Mail size={17} className="text-slate-400" />
        <input
          type="email"
          value={email}
          onChange={event=>setEmail(event.target.value)}
          placeholder="邮箱（可选，用于预填登录）"
          className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-slate-400"
        />
      </label>

      {error && <p role="alert" className="mt-3 rounded-[12px] bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">{error}</p>}

      <button
        type="button"
        onClick={()=>void redirect("login")}
        disabled={Boolean(busy)}
        className="mt-5 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white shadow-[0_12px_28px_rgba(15,23,42,0.18)] disabled:opacity-60"
      >
        {busy === "login" ? <LoaderCircle size={17} className="animate-spin" /> : <><KeyRound size={17}/>进入安全登录<ArrowRight size={17}/></>}
      </button>
      <button
        type="button"
        onClick={()=>void redirect("register")}
        disabled={Boolean(busy)}
        className="mt-3 flex h-11 items-center justify-center gap-2 rounded-[14px] bg-white text-[13px] font-extrabold text-slate-800 ring-1 ring-slate-200 disabled:opacity-60"
      >
        {busy === "register" ? <LoaderCircle size={16} className="animate-spin" /> : <><UserRoundPlus size={16}/>创建新账号</>}
      </button>
      <button
        type="button"
        onClick={()=>void redirect("reset")}
        disabled={Boolean(busy)}
        className="mt-3 text-[12px] font-bold text-slate-500 disabled:opacity-60"
      >
        忘记密码？进入身份中心重置
      </button>
      <p className="mt-auto text-center text-[10px] leading-5 text-slate-400">
        登录使用授权码与 PKCE；IDO 前端不会接收或保存你的密码。
      </p>
    </div>
  );
}
