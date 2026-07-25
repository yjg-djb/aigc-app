import { useState } from "react";
import { CheckCircle2, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import { updatePassword } from "../services/supabase";
import { readableAuthError } from "../utils/authErrors";

export function PasswordRecoveryGate({ onCompleted }: { onCompleted: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (password.length < 8) {
      setError("新密码至少需要 8 位");
      return;
    }
    if (password !== confirmation) {
      setError("两次输入的密码不一致");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await updatePassword(password);
      onCompleted();
    } catch (caught) {
      setError(readableAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#f5f5f4] px-6 pb-8 pt-12 text-slate-950">
      <div className="mb-8 flex h-12 w-12 items-center justify-center rounded-[16px] bg-slate-950 text-white shadow-[0_12px_30px_rgba(15,23,42,0.18)]">
        <ShieldCheck size={21} />
      </div>
      <h1 className="text-[28px] font-black tracking-tight">设置新密码</h1>
      <p className="mt-2 max-w-[300px] text-[13px] leading-6 text-slate-500">
        重置链接已验证。请设置至少 8 位的新密码，完成后将继续进行账号安全检查。
      </p>

      <div className="mt-7 space-y-3">
        <label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
          <LockKeyhole size={17} className="text-slate-400" />
          <input
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={password}
            onChange={event => setPassword(event.target.value)}
            placeholder="新密码，至少 8 位"
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-slate-400"
          />
        </label>
        <label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
          <CheckCircle2 size={17} className="text-slate-400" />
          <input
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={confirmation}
            onChange={event => setConfirmation(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") void submit(); }}
            placeholder="再次输入新密码"
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-slate-400"
          />
        </label>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-[12px] bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">
          {error}
        </p>
      )}

      <button
        onClick={() => void submit()}
        disabled={busy}
        className="mt-5 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white shadow-[0_12px_28px_rgba(15,23,42,0.18)] disabled:opacity-60"
      >
        {busy ? <LoaderCircle size={17} className="animate-spin" /> : "保存新密码"}
      </button>
    </div>
  );
}
