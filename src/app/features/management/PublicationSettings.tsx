import { useEffect, useState } from "react";
import { apiRequest } from "../../services/httpClient";

interface Settings {
  require_publication_review: boolean;
  version: number;
}

export function PublicationSettings({ canConfigure }: { canConfigure: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [review, setReview] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    let active = true;
    void apiRequest<Settings>("/api/admin/content-settings")
      .then(value => {
        if (active) {
          setSettings(value);
          setReview(value.require_publication_review);
        }
      })
      .catch(e => {
        if (active) setError(e instanceof Error ? e.message : "发布规则读取失败");
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    if (!settings) return;
    setBusy(true);
    setError("");
    setNotice("");
    const signature = JSON.stringify([review, settings.version, reason]);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      await apiRequest("/api/admin/content-settings", {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ require_publication_review: review, expected_version: settings.version, reason, idempotency_key: key }),
      });
      const latest = await apiRequest<Settings>("/api/admin/content-settings");
      setSettings(latest);
      setReview(latest.require_publication_review);
      setReason("");
      setIntent(null);
      setNotice("作品发布规则已保存并重新读取");
    } catch (e) {
      setError(e instanceof Error ? e.message : "发布规则保存失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">作品发布规则</h3>
        {settings && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
            配置版本 v{settings.version}
          </span>
        )}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">{notice}</p>}
      {settings ? (
        <>
          <p className="mt-3 text-sm font-medium text-slate-800">
            当前策略：{settings.require_publication_review ? "所有新提交作品须人工审核" : "按安全策略决定是否转人工审核"}
          </p>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            始终执行平台敏感规则；禁止内容不能通过关闭人工审核放行。修改对后续提交生效，已有公开作品不批量改状态。
          </p>
          {canConfigure && (
            <form
              className="mt-4 space-y-3 border-t border-slate-100 pt-4"
              onSubmit={event => {
                event.preventDefault();
                void save();
              }}
            >
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={review}
                  onChange={event => setReview(event.target.checked)}
                  disabled={busy}
                  className="h-4 w-4 rounded border-slate-300"
                />
                所有新提交作品必须人工审核
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                变更原因（至少 4 个字符）
                <input
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  maxLength={500}
                  placeholder="如：大促期间开启新作品全量人工复审"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                />
              </label>
              <button
                type="submit"
                disabled={busy || reason.trim().length < 4}
                className="h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                保存发布规则
              </button>
            </form>
          )}
        </>
      ) : (
        !error && <p role="status" className="mt-3 text-xs text-slate-500">正在读取审核规则…</p>
      )}
    </div>
  );
}

