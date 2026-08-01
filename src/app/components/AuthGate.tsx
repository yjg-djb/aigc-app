import { useState } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Mail,
  UserRound,
} from "lucide-react";

import { IdoAuthBrand } from "./IdoBrand";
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
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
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
    if (busy) return;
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

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setPasswordVisible(false);
    setError(null);
    setMessage(null);
  };

  return (
    <div className="mobile-auth-gate relative flex h-full min-h-0 flex-col overflow-y-auto bg-[#03040D] px-5 text-white scrollbar-hide">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-28 top-[10%] h-72 w-72 rounded-full bg-violet-700/20 blur-[95px]" />
        <div className="absolute -right-28 -top-10 h-80 w-80 rounded-full bg-blue-600/18 blur-[105px]" />
        <div className="absolute bottom-[7%] left-[18%] h-52 w-64 rounded-full bg-fuchsia-600/10 blur-[100px]" />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-300/40 to-transparent" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-full w-full max-w-[430px] flex-col">
        <header className="flex flex-shrink-0 justify-center pb-5 pt-0">
          <IdoAuthBrand className="h-auto w-[min(84vw,340px)] select-none object-contain" />
        </header>

        {interruptionMessage && (
          <p role="status" className="mb-4 rounded-[18px] border border-amber-300/20 bg-amber-400/10 px-4 py-3 text-[12px] leading-5 text-amber-100 shadow-sm backdrop-blur">
            {interruptionMessage}
          </p>
        )}

        <form
          className="flex flex-col"
          onSubmit={event => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="grid grid-cols-2 rounded-[22px] bg-white/[0.055] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_16px_38px_rgba(0,0,0,0.28)] ring-1 ring-white/10 backdrop-blur-xl">
            {(["login", "register"] as AuthMode[]).map(item => (
              <button
                key={item}
                type="button"
                onClick={() => switchMode(item)}
                aria-pressed={mode === item}
                className={`h-12 rounded-[17px] text-[15px] font-extrabold tracking-[0.08em] transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#03040D] ${mode === item ? "bg-white text-[#080D20] shadow-[0_10px_28px_rgba(0,0,0,0.3)]" : "text-slate-400 hover:text-white"}`}
              >
                {item === "login" ? "登录" : "注册"}
              </button>
            ))}
          </div>

          <div className="mt-7 space-y-3.5">
            {mode === "register" && (
              <label className="flex h-[60px] items-center gap-3.5 rounded-[20px] border border-white/10 bg-white/[0.065] px-4 shadow-[0_14px_34px_rgba(0,0,0,0.24)] backdrop-blur-xl transition focus-within:border-violet-300/60 focus-within:ring-4 focus-within:ring-violet-500/15">
                <UserRound size={19} strokeWidth={1.9} className="flex-shrink-0 text-slate-400" />
                <input name="displayName" autoComplete="name" aria-label="昵称" value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="昵称" style={{ backgroundColor: "transparent" }} className="min-w-0 flex-1 appearance-none bg-transparent text-[15px] font-medium text-white caret-violet-300 outline-none placeholder:font-semibold placeholder:text-slate-500" />
              </label>
            )}
            <label className="flex h-[60px] items-center gap-3.5 rounded-[20px] border border-white/10 bg-white/[0.065] px-4 shadow-[0_14px_34px_rgba(0,0,0,0.24)] backdrop-blur-xl transition focus-within:border-violet-300/60 focus-within:ring-4 focus-within:ring-violet-500/15">
              <Mail size={19} strokeWidth={1.9} className="flex-shrink-0 text-slate-400" />
              <input type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} aria-label="邮箱" value={email} onChange={event => setEmail(event.target.value)} placeholder="邮箱" style={{ backgroundColor: "transparent" }} className="min-w-0 flex-1 appearance-none bg-transparent text-[15px] font-medium text-white caret-violet-300 outline-none placeholder:font-semibold placeholder:text-slate-500" />
            </label>
            <label className="flex h-[60px] items-center gap-3.5 rounded-[20px] border border-white/10 bg-white/[0.065] px-4 shadow-[0_14px_34px_rgba(0,0,0,0.24)] backdrop-blur-xl transition focus-within:border-violet-300/60 focus-within:ring-4 focus-within:ring-violet-500/15">
              <LockKeyhole size={19} strokeWidth={1.9} className="flex-shrink-0 text-slate-400" />
              <input type={passwordVisible ? "text" : "password"} name="password" autoComplete={mode === "login" ? "current-password" : "new-password"} aria-label="密码" value={password} onChange={event => setPassword(event.target.value)} placeholder="密码，至少 8 位" style={{ backgroundColor: "transparent" }} className="min-w-0 flex-1 appearance-none bg-transparent text-[15px] font-medium text-white caret-violet-300 outline-none placeholder:font-semibold placeholder:text-slate-500" />
              <button type="button" onClick={() => setPasswordVisible(visible => !visible)} aria-label={passwordVisible ? "隐藏密码" : "显示密码"} aria-pressed={passwordVisible} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white">
                {passwordVisible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </label>
          </div>

          {(error || message) && (
            <p role={error ? "alert" : "status"} aria-live="polite" className={`mt-3 rounded-[16px] px-4 py-3 text-[12px] font-medium leading-5 ${error ? "bg-rose-400/10 text-rose-200 ring-1 ring-rose-300/20" : "bg-emerald-400/10 text-emerald-200 ring-1 ring-emerald-300/20"}`}>
              {error ?? message}
            </p>
          )}

          <button type="submit" disabled={busy} className="mt-6 flex h-[60px] items-center justify-center gap-3 rounded-[20px] bg-[linear-gradient(110deg,#6246EA_0%,#8065F5_48%,#238DEB_100%)] text-[16px] font-extrabold tracking-[0.08em] text-white shadow-[0_20px_44px_rgba(98,70,234,0.32),0_8px_20px_rgba(0,0,0,0.28)] transition hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 disabled:translate-y-0 disabled:opacity-60">
            {busy ? <LoaderCircle size={19} className="animate-spin" /> : <>{mode === "login" ? "进入应用" : "创建账号"}<ArrowRight size={19} /></>}
          </button>

          {mode === "login" && (
            <button type="button" onClick={() => void resetPassword()} disabled={busy} className="mx-auto mt-3 min-h-11 px-5 text-[13px] font-extrabold tracking-[0.04em] text-slate-400 transition hover:text-white">
              忘记密码
            </button>
          )}
        </form>

        <p className="mt-auto pt-6 text-center text-[10px] font-medium leading-5 text-slate-400">
          登录即表示同意服务条款与隐私政策
        </p>
      </div>
    </div>
  );
}
