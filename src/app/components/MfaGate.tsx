import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, LoaderCircle, LogOut, QrCode } from "lucide-react";
import { IdoBrandIcon } from "./IdoBrand";
import {
  beginTotpEnrollment,
  getMfaSecuritySnapshot,
  verifyTotpFactor,
  type AuthSession,
  type TotpEnrollment,
} from "../services/supabase";
import { isPlatformAdmin, resolveMfaRequirement } from "../domain/authSecurity";
import { readableAuthError } from "../utils/authErrors";
import { toQrCodeImageSource } from "../utils/mfa";
import {
  formatAccountSignOutFailure,
  signOutCurrentAccount,
} from "../orchestration/accountSignOut";

type TotpFactorOption = {
  id: string;
  label: string;
};

type GateMode =
  | { type: "loading" }
  | { type: "enroll"; enrollment: TotpEnrollment | null }
  | { type: "verify"; factorId: string; factors: TotpFactorOption[] };

export function MfaGate({
  session,
  onReady,
}: {
  session: AuthSession;
  onReady: () => void;
}) {
  const [mode, setMode] = useState<GateMode>({ type: "loading" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const factorRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const platformAdmin = isPlatformAdmin(session.user.app_metadata);

  const applySecuritySnapshot = useCallback((
    snapshot: Awaited<ReturnType<typeof getMfaSecuritySnapshot>>,
  ) => {
    const requirement = resolveMfaRequirement({
      admin: platformAdmin,
      currentLevel: snapshot.currentLevel,
      verifiedTotpFactorIds: snapshot.verifiedTotpFactors.map(factor => factor.id),
    });

    if (requirement.type === "ready") {
      onReady();
      return;
    }
    if (requirement.type === "enroll") {
      setMode({ type: "enroll", enrollment: null });
      return;
    }
    const allowedIds = new Set(requirement.factorIds);
    const factors = snapshot.verifiedTotpFactors
      .filter(factor => allowedIds.has(factor.id))
      .map((factor, index) => ({
        id: factor.id,
        label: factor.friendly_name?.trim() || `验证器 ${index + 1}`,
      }));
    const selected = factors[0];
    if (!selected) {
      setError("未找到可用的身份验证器，请重新登录后再试");
      return;
    }
    setMode({ type: "verify", factorId: selected.id, factors });
  }, [onReady, platformAdmin]);

  const inspectSecurity = useCallback(async () => {
    try {
      applySecuritySnapshot(await getMfaSecuritySnapshot());
    } catch (caught) {
      setError(readableAuthError(caught));
    }
  }, [applySecuritySnapshot]);

  useEffect(() => {
    let active = true;
    void getMfaSecuritySnapshot()
      .then(snapshot => {
        if (active) applySecuritySnapshot(snapshot);
      })
      .catch(caught => {
        if (active) setError(readableAuthError(caught));
      });
    return () => {
      active = false;
    };
  }, [applySecuritySnapshot]);

  const startEnrollment = async () => {
    setBusy(true);
    setError(null);
    try {
      const enrollment = await beginTotpEnrollment();
      setMode({ type: "enroll", enrollment });
    } catch (caught) {
      setError(readableAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    const factorId = mode.type === "verify"
      ? mode.factorId
      : mode.type === "enroll" ? mode.enrollment?.factorId : undefined;
    if (!factorId) {
      setError("请先生成验证器二维码");
      return;
    }
    if (!/^\d{6}$/u.test(code)) {
      setError("请输入验证器生成的 6 位验证码");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await verifyTotpFactor(factorId, code);
      onReady();
    } catch (caught) {
      setError(readableAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  const exitAccount = async () => {
    setBusy(true);
    setError(null);
    try {
      await signOutCurrentAccount();
    } catch (caught) {
      setError(formatAccountSignOutFailure(caught));
      setBusy(false);
    }
  };

  const enrollment = mode.type === "enroll" ? mode.enrollment : null;
  const qrCodeUrl = enrollment
    ? toQrCodeImageSource(enrollment.qrCode)
    : null;
  const selectFactor = (factorId:string) => {
    if (mode.type !== "verify") return;
    setCode("");
    setError(null);
    setMode({ ...mode, factorId });
  };
  const moveFactorFocus = (index:number) => {
    if (mode.type !== "verify" || mode.factors.length === 0) return;
    const targetIndex = (index + mode.factors.length) % mode.factors.length;
    const target = mode.factors[targetIndex];
    selectFactor(target.id);
    factorRefs.current[targetIndex]?.focus();
  };

  return (
    <div className="flex h-full flex-col bg-[#f5f5f4] px-6 pb-8 pt-12 text-slate-950">
      <IdoBrandIcon className="mb-8 h-12 w-12 rounded-[16px] object-cover shadow-[0_12px_30px_rgba(15,23,42,0.18)]" />
      <h1 className="text-[28px] font-black tracking-tight">
        {mode.type === "enroll" ? "保护 IDO 管理员账号" : "IDO 双重验证"}
      </h1>
      <p id="mfa-gate-description" className="mt-2 max-w-[310px] text-[13px] leading-6 text-slate-500">
        {mode.type === "enroll"
          ? "管理员必须绑定验证器后才能进入平台后台。二维码和密钥仅在本页展示，请勿转发。"
          : mode.type === "verify"
            ? "请输入身份验证器当前显示的 6 位验证码。"
            : "正在检查账号安全状态…"}
      </p>

      {mode.type === "loading" && (
        <div role="status" aria-live="polite" className="mt-10 flex items-center gap-2 text-[13px] font-bold text-slate-500">
          <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
          正在检查验证因子
        </div>
      )}

      {mode.type === "enroll" && !enrollment && (
        <button
          type="button"
          onClick={() => void startEnrollment()}
          disabled={busy}
          className="mt-7 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white disabled:opacity-60"
        >
          {busy ? <LoaderCircle size={17} className="animate-spin" /> : <><QrCode size={17} />生成绑定二维码</>}
        </button>
      )}

      {enrollment && qrCodeUrl && (
        <div className="mt-6">
          <div className="mx-auto w-fit rounded-[18px] border border-slate-200 bg-white p-3 shadow-sm">
            <img src={qrCodeUrl} alt="管理员身份验证器绑定二维码" className="h-44 w-44" />
          </div>
          <p className="mt-3 text-center text-[11px] leading-5 text-slate-500">
            无法扫码时，请在验证器 App 中选择“输入设置密钥”，粘贴下方密钥：
            <span className="mt-1 block select-all break-all font-mono text-[12px] font-bold text-slate-800">
              {enrollment.secret}
            </span>
          </p>
          <p className="mt-2 text-center text-[11px] leading-5 text-slate-500">
            添加成功后，把验证器 App 当前显示的 6 位动态验证码填入下方；邮箱不会收到此验证码。
          </p>
        </div>
      )}

      {mode.type === "verify" && mode.factors.length > 1 && (
        <div className="mt-6">
          <p className="mb-2 text-[11px] font-extrabold text-slate-600">选择当前可用的验证器</p>
          <div className="grid gap-2" role="radiogroup" aria-label="选择身份验证器">
            {mode.factors.map((factor,index) => (
              <button
                key={factor.id}
                ref={element => { factorRefs.current[index] = element; }}
                type="button"
                role="radio"
                aria-checked={mode.factorId === factor.id}
                tabIndex={mode.factorId === factor.id ? 0 : -1}
                onClick={() => selectFactor(factor.id)}
                onKeyDown={event => {
                  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                    event.preventDefault();
                    moveFactorFocus(index + 1);
                  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                    event.preventDefault();
                    moveFactorFocus(index - 1);
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    moveFactorFocus(0);
                  } else if (event.key === "End") {
                    event.preventDefault();
                    moveFactorFocus(mode.factors.length - 1);
                  }
                }}
                className={`rounded-[13px] px-3 py-2.5 text-left text-[12px] font-extrabold ring-1 ${
                  mode.factorId === factor.id
                    ? "bg-slate-950 text-white ring-slate-950"
                    : "bg-white text-slate-700 ring-slate-200"
                }`}
              >
                {factor.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {(mode.type === "verify" || enrollment) && (
        <form className="mt-5" onSubmit={event => {
          event.preventDefault();
          void verify();
        }}>
          <label className="flex h-12 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 focus-within:border-slate-400">
            <KeyRound size={17} className="text-slate-400" aria-hidden="true" />
            <input
              value={code}
              onChange={event => setCode(event.target.value.replace(/\D/gu, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="6 位身份验证码"
              aria-describedby={`mfa-gate-description${error ? " mfa-gate-error" : ""}`}
              placeholder="6 位验证码"
              className="min-w-0 flex-1 bg-transparent text-[16px] font-bold tracking-[0.28em] outline-none placeholder:text-[13px] placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[14px] font-extrabold text-white disabled:opacity-60"
          >
            {busy ? <LoaderCircle size={17} className="animate-spin" /> : "验证并进入"}
          </button>
        </form>
      )}

      {error && (
        <div id="mfa-gate-error" role="alert" className="mt-4 rounded-[12px] bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">
          <p>{error}</p>
          {mode.type === "loading" && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode({ type: "loading" });
                void inspectSecurity();
              }}
              className="mt-2 font-extrabold underline"
            >
              重新检查
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => void exitAccount()}
        disabled={busy}
        className="mt-auto flex items-center justify-center gap-2 text-[12px] font-bold text-slate-500 disabled:opacity-60"
      >
        <LogOut size={14} />
        退出当前账号
      </button>
    </div>
  );
}
