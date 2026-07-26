import { useCallback, useEffect, useState } from "react";
import { KeyRound, LoaderCircle, QrCode, ShieldCheck, Trash2 } from "lucide-react";
import {
  beginTotpEnrollment,
  getMfaSecuritySnapshot,
  unenrollTotpFactor,
  verifyTotpFactor,
  type TotpEnrollment,
} from "../services/supabase";
import { readableAuthError } from "../utils/authErrors";
import { toQrCodeImageSource } from "../utils/mfa";

type SecuritySnapshot = Awaited<ReturnType<typeof getMfaSecuritySnapshot>>;

export function AdminMfaRecoverySettings() {
  const [snapshot, setSnapshot] = useState<SecuritySnapshot | null>(null);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingRemovalId, setPendingRemovalId] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      setSnapshot(await getMfaSecuritySnapshot());
    } catch (caught) {
      setError(readableAuthError(caught));
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getMfaSecuritySnapshot()
      .then(result => {
        if (active) setSnapshot(result);
      })
      .catch(caught => {
        if (active) setError(readableAuthError(caught));
      });
    return () => {
      active = false;
    };
  }, []);

  const startBackupEnrollment = async () => {
    if ((snapshot?.verifiedTotpFactors.length ?? 0) >= 10) {
      setError("当前账号已达到 10 个验证器上限");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setEnrollment(await beginTotpEnrollment("IDO 备用验证器"));
      setCode("");
    } catch (caught) {
      setError(readableAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  const confirmBackupEnrollment = async () => {
    if (!enrollment) return;
    if (!/^\d{6}$/u.test(code)) {
      setError("请输入备用验证器生成的 6 位验证码");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await verifyTotpFactor(enrollment.factorId, code);
      setEnrollment(null);
      setCode("");
      setNotice("备用验证器已绑定，可在下次登录时选择使用");
      await loadSnapshot();
    } catch (caught) {
      setError(readableAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  const removeFactor = async (factorId: string) => {
    if ((snapshot?.verifiedTotpFactors.length ?? 0) <= 1) {
      setError("至少保留一个已验证的身份验证器");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await unenrollTotpFactor(factorId);
      setPendingRemovalId(null);
      setNotice("验证器已移除；下次登录请使用保留的验证器");
      await loadSnapshot();
    } catch (caught) {
      setError(readableAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  const factors = snapshot?.verifiedTotpFactors ?? [];
  const qrCodeUrl = enrollment ? toQrCodeImageSource(enrollment.qrCode) : null;

  return (
    <section data-testid="admin-mfa-recovery" className="mb-3 rounded-[16px] border border-slate-200 bg-white px-3.5 py-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-slate-950 text-white">
          <ShieldCheck size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[12px] font-extrabold text-slate-900">双重验证与恢复</h4>
            <span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-extrabold text-slate-600">
              {snapshot ? `${factors.length} 个验证器` : "读取中"}
            </span>
          </div>
          <p className="mt-1 text-[10px] leading-5 text-slate-500">
            建议把备用验证器保存在另一台设备；Supabase 不提供恢复码。
          </p>
        </div>
      </div>

      {!snapshot && !error && (
        <div className="mt-3 flex items-center gap-2 text-[10px] font-bold text-slate-500">
          <LoaderCircle size={13} className="animate-spin" />正在读取验证器
        </div>
      )}

      {factors.length > 0 && (
        <div className="mt-3 space-y-2">
          {factors.map((factor, index) => {
            const label = factor.friendly_name?.trim() || `验证器 ${index + 1}`;
            const lastFactor = factors.length <= 1;
            return (
              <div key={factor.id} className="rounded-[12px] bg-slate-50 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-extrabold text-slate-800">{label}</p>
                    <p className="mt-0.5 text-[9px] text-emerald-600">已验证</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || lastFactor}
                    aria-label={lastFactor ? "仅剩一个验证器，不能移除" : `移除 ${label}`}
                    onClick={() => setPendingRemovalId(factor.id)}
                    className="flex h-8 items-center gap-1 rounded-[10px] bg-white px-2 text-[9px] font-extrabold text-slate-600 ring-1 ring-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 size={11} />移除
                  </button>
                </div>
                {pendingRemovalId === factor.id && (
                  <div className="mt-2 flex items-center justify-end gap-2 border-t border-slate-200 pt-2">
                    <button type="button" onClick={() => setPendingRemovalId(null)} className="text-[9px] font-extrabold text-slate-500">取消</button>
                    <button type="button" disabled={busy} onClick={() => void removeFactor(factor.id)} className="rounded-[9px] bg-rose-600 px-2.5 py-1.5 text-[9px] font-extrabold text-white disabled:opacity-50">确认移除</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {enrollment && qrCodeUrl ? (
        <div className="mt-3 rounded-[14px] bg-slate-50 p-3">
          <div className="mx-auto w-fit rounded-[12px] bg-white p-2 ring-1 ring-slate-200">
            <img src={qrCodeUrl} alt="备用身份验证器绑定二维码" className="h-36 w-36" />
          </div>
          <p className="mt-2 text-[9px] leading-4 text-slate-500">
            无法扫码时，在备用验证器 App 中输入设置密钥：
            <span className="mt-1 block select-all break-all font-mono text-[10px] font-bold text-slate-800">{enrollment.secret}</span>
          </p>
          <label className="mt-2 flex h-10 items-center gap-2 rounded-[11px] bg-white px-3 ring-1 ring-slate-200 focus-within:ring-slate-400">
            <KeyRound size={13} className="text-slate-400" />
            <input
              value={code}
              onChange={event => setCode(event.target.value.replace(/\D/gu, "").slice(0, 6))}
              onKeyDown={event => { if (event.key === "Enter") void confirmBackupEnrollment(); }}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="备用验证器 6 位验证码"
              placeholder="备用验证器当前 6 位验证码"
              className="min-w-0 flex-1 bg-transparent text-[12px] font-bold outline-none placeholder:text-[9px] placeholder:font-normal"
            />
          </label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => { setEnrollment(null); setCode(""); setError(null); }} className="h-9 rounded-[10px] bg-white text-[10px] font-extrabold text-slate-600 ring-1 ring-slate-200 disabled:opacity-50">取消</button>
            <button type="button" disabled={busy} onClick={() => void confirmBackupEnrollment()} className="flex h-9 items-center justify-center gap-1 rounded-[10px] bg-slate-950 text-[10px] font-extrabold text-white disabled:opacity-50">
              {busy ? <LoaderCircle size={12} className="animate-spin" /> : "确认绑定"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy || !snapshot || factors.length >= 10}
          onClick={() => void startBackupEnrollment()}
          className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-[11px] bg-slate-950 text-[10px] font-extrabold text-white disabled:opacity-50"
        >
          {busy ? <LoaderCircle size={12} className="animate-spin" /> : <><QrCode size={12} />绑定备用验证器</>}
        </button>
      )}

      {notice && <p role="status" className="mt-2 rounded-[10px] bg-emerald-50 px-2.5 py-2 text-[9px] leading-4 text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="mt-2 rounded-[10px] bg-rose-50 px-2.5 py-2 text-[9px] leading-4 text-rose-700">{error}</p>}
    </section>
  );
}
