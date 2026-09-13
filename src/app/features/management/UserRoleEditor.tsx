import { useState } from "react";
import { apiRequest } from "../../services/httpClient";
const roles = [["merchant_reviewer", "店铺审核"], ["catalog_reviewer", "商品审核"], ["catalog_operator", "商品运营"], ["order_operator", "订单售后"], ["finance_operator", "财务运营"], ["content_moderator", "内容审核"], ["ai_operator", "AI 运营"], ["auditor", "只读审计"]];
export function UserRoleEditor({ id, onChanged }: { id: string; onChanged: () => Promise<void> }) {
  const [role, setRole] = useState("auditor"), [action, setAction] = useState("assign"), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);
  const save = async () => {
    setBusy(true); setError(""); const signature = JSON.stringify([id, role, action, reason]), key = intent?.signature === signature ? intent.key : crypto.randomUUID(); setIntent({ signature, key });
    try { await apiRequest("/api/admin/roles", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ user_id: id, role, action, reason, expires_at: null, idempotency_key: key }) }); await onChanged(); setReason(""); setIntent(null); }
    catch (e) { setError(e instanceof Error ? e.message : "角色操作失败"); } finally { setBusy(false); }
  };
  return <form className="my-6 rounded-xl border bg-white p-5" onSubmit={event => { event.preventDefault(); void save(); }}><h3 className="font-bold">平台角色授权</h3><p className="my-3 text-sm text-slate-600">授权后仍须满足后台登录与双重验证要求。操作记录进入平台审计。</p>{error && <p role="alert" className="my-3 text-rose-700">{error}</p>}<fieldset disabled={busy} className="space-y-3"><label className="block text-sm">角色<select value={role} onChange={event => setRole(event.target.value)} className="ml-3 min-h-11 rounded-lg border px-3">{roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="block text-sm">动作<select value={action} onChange={event => setAction(event.target.value)} className="ml-3 min-h-11 rounded-lg border px-3"><option value="assign">分配角色</option><option value="revoke">撤销角色</option></select></label><label className="block text-sm">授权变更原因<input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} className="mt-2 min-h-11 w-full rounded-lg border px-3" /></label><button disabled={busy || reason.trim().length < 4} className="min-h-11 rounded-lg border px-4 disabled:opacity-40">保存角色变更</button></fieldset></form>;
}
