import { useState } from "react";
import {
  ArrowRight,
  LoaderCircle,
  LockKeyhole,
  Mail,
  UserRound,
} from "lucide-react";
import { IDO_BRAND_SIGNATURE } from "../brand";
import { IdoBrandIcon } from "./IdoBrand";
import {
  sendPasswordResetEmail,
  signInWithPassword,
  signUpWithPassword,
  type AuthSession,
} from "../services/supabase";
import { readableAuthError } from "../utils/authErrors";

type AuthMode = "login" | "register";

export function AuthGate({
  onSession,
  interruptionMessage,
}: {
  onSession: (session: AuthSession) => void;
  interruptionMessage?: string | null;
}) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!email.trim() || !password) {
      setError("请填写邮箱和密码");
      return;
    }
    if (mode === "register" && !displayName.trim()) {
      setError("请填写昵称");
      return;
    }
    if (password.length < 8) {
      setError("密码至少需要 8 位");
      return;
    }

    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = mode === "login"
        ? await signInWithPassword(email.trim(), password)
        : await signUpWithPassword(email.trim(), password, displayName.trim());
      if (data.session) {
        onSession(data.session);
      } else {
        setMessage("注册成功，请查收验证邮件后登录");
        setMode("login");
      }
    } catch (authError) {
      setError(readableAuthError(authError));
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    if (!email.trim()) {
      setError("先填写需要找回密码的邮箱");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendPasswordResetEmail(email.trim());
      setMessage("重置邮件已发送，请前往邮箱继续");
    } catch (authError) {
      setError(readableAuthError(authError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mobile-auth-gate flex h-full flex-col bg-[#f5f5f4] px-6 pb-8 pt-12 text-slate-950">
      <IdoBrandIcon className="mb-8 h-12 w-12 rounded-[16px] object-cover shadow-[0_12px_30px_rgba(15,23,42,0.18)]" />
      <h1 className="text-[28px] font-black tracking-tight">开始你的专属创作</h1>
      <p className="mt-1 text-[11px] font-bold tracking-[0.08em] text-indigo-600">
        {IDO_BRAND_SIGNATURE}
      </p>
      <p className="mt-2 max-w-[280px] text-[13px] leading-6 text-slate-500">
        登录后同步作品、收藏、购物车与订单进度。
      </p>

      {interruptionMessage && (
        <p role="status" className="mt-4 rounded-[12px] bg-amber-50 px-3 py-2.5 text-[12px] leading-5 text-amber-800">
          {interruptionMessage}
        </p>
      )}

      <div className={`${interruptionMessage ? "mt-4" : "mt-7"} grid grid-cols-2 rounded-[14px] bg-slate-200/70 p-1`}>
        {(["login", "register"] as AuthMode[]).map(item => (
          <button
            key={item}
            onClick={() => { setMode(item); setError(null); setMessage(null); }}
            className={`h-10 rounded-[11px] text-[13px] font-extrabold transition ${mode === item ? "bg-white text-slate-950 shadow-sm" : "text-slate-500"}`}
          >
            {item === "login" ? "登录" : "注册"}
          </button>
        ))}
      </div>

      <div className="mt-5 space-y-3">
        {mode === "register" && (
          <label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
            <UserRound size={17} className="text-slate-400" />
            <input value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="昵称" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-slate-400" />
          </label>
        )}
        <label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
          <Mail size={17} className="text-slate-400" />
          <input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="邮箱" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-slate-400" />
        </label>
        <label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
          <LockKeyhole size={17} className="text-slate-400" />
          <input type="password" value={password} onChange={event => setPassword(event.target.value)} onKeyDown={event => { if (event.key === "Enter") void submit(); }} placeholder="密码，至少 8 位" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-slate-400" />
        </label>
      </div>

      {(error || message) && (
        <p className={`mt-3 rounded-[12px] px-3 py-2.5 text-[12px] ${error ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
          {error ?? message}
        </p>
      )}

      <button onClick={() => void submit()} disabled={busy} className="mt-5 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white shadow-[0_12px_28px_rgba(15,23,42,0.18)] disabled:opacity-60">
        {busy ? <LoaderCircle size={17} className="animate-spin" /> : <>{mode === "login" ? "进入应用" : "创建账号"}<ArrowRight size={17} /></>}
      </button>
      {mode === "login" && (
        <button onClick={() => void resetPassword()} disabled={busy} className="mt-3 text-[12px] font-bold text-slate-500">
          忘记密码
        </button>
      )}
      <p className="mt-auto text-center text-[10px] leading-5 text-slate-400">
        登录即表示同意服务条款与隐私政策
      </p>
    </div>
  );
}
