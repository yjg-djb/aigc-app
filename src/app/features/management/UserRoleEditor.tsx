import { useState } from "react";
import { apiRequest } from "../../services/httpClient";

const roles = [
  ["merchant_reviewer", "店铺审核"],
  ["catalog_reviewer", "商品审核"],
  ["catalog_operator", "商品运营"],
  ["order_operator", "订单售后"],
  ["finance_operator", "财务运营"],
  ["content_moderator", "内容审核"],
  ["ai_operator", "AI 运营"],
  ["auditor", "只读审计"],
];

export function UserRoleEditor({ id, onChanged }: { id: string; onChanged: () => Promise<void> }) {
  const [role, setRole] = useState("auditor");
  const [action, setAction] = useState("assign");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  const save = async () => {
    setBusy(true);
    setError("");
    const signature = JSON.stringify([id, role, action, reason]);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      await apiRequest("/api/admin/roles", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ user_id: id, role, action, reason, expires_at: null, idempotency_key: key }),
      });
      await onChanged();
      setReason("");
      setIntent(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "角色操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="rounded-lg border border-slate-200 bg-slate-50/70 p-4"
      onSubmit={event => {
        event.preventDefault();
        void save();
      }}
    >
      <h4 className="text-xs font-bold text-slate-900">平台角色授权</h4>
      <p className="mt-1 text-xs text-slate-500">授权后仍须满足后台登录与双重验证要求。操作记录进入平台审计。</p>
      {error && <p role="alert" className="my-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-[160px_130px_minmax(0,1fr)_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">
          角色
          <select value={role} onChange={event => setRole(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-normal text-slate-900">
            {roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">
          动作
          <select value={action} onChange={event => setAction(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-normal text-slate-900">
            <option value="assign">分配角色</option>
            <option value="revoke">撤销角色</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">
          授权变更原因
          <input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder="至少 4 个字符" className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900" />
        </label>
        <button type="submit" disabled={busy || reason.trim().length < 4} className="h-9 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40">
          保存角色变更
        </button>
      </fieldset>
    </form>
  );
}

