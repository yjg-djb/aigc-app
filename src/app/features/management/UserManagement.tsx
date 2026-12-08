
import { useEffect, useState } from "react";
import { apiRequest } from "../../services/httpClient";
import type { ExperienceAvailability } from "../../../../shared/ai-experience-policy";
interface User { id: string; display_name: string; account_status: string; management_version: number; created_at: string; ai_month?: number; order_count?: number }
// The number the APP shows on the profile page ("IDO 号"); support can search by it.
const idoNumber = (id: string) => id.replaceAll("-", "").slice(0, 8).toUpperCase();
interface Quota { available_credits: number; reserved_credits: number; lifetime_charged_credits: number; daily_limit: number; active_limit: number; quota_version: number; cycle_ends_at: string; daily_used: number; active_count: number }
interface Detail { quota_controls?: { paid_adjustments: boolean; account_status_controls?: boolean }; user: User; quota: Quota | null; experience?: ExperienceAvailability; deletion: { status: string; scheduled_for: string } | null; platform_roles: { role: string; status: string }[] }
interface Page { items: User[]; next_cursor: string | null; has_more: boolean }
const accountStatus = (value: string) => ({ active: "正常", suspended: "已停用", deletion_scheduled: "注销冷静期", deletion_executing: "注销处理中", deleted: "已注销" }[value] || value);
const button = "min-h-11 rounded-lg border bg-white px-4 disabled:opacity-40";
export function UserManagement({ canManage, canQuota }: { canManage: boolean; canQuota: boolean }) {
  const [search, setSearch] = useState(""), [query, setQuery] = useState(""), [revision, setRevision] = useState(0);
  return <section><h2 className="text-2xl font-bold">用户与 AI 额度管理</h2><p className="my-4 text-sm leading-6 text-slate-600">按 IDO 号（APP“我的”页显示的号码）、昵称或用户 ID 查询。停用阻止后续业务 API 访问，恢复不修改密码；注销流程不能由此恢复。每日免费次数由创作与展示共用，按平台规则恢复；付费积分与活动任务上限分别管理。未启用免费规则时沿用旧积分模式的每日逻辑任务上限。</p><form className="mb-5 flex gap-3" onSubmit={event => { event.preventDefault(); setQuery(search); setRevision(v => v + 1); }}><label className="flex-1 text-sm">IDO 号 / 昵称 / 用户 ID<input value={search} placeholder="如 1862094C" onChange={event => setSearch(event.target.value)} maxLength={120} className="mt-2 min-h-11 w-full rounded-lg border px-3" /></label><button className={`${button} self-end`}>查询 / 刷新</button></form><Users key={`${query}:${revision}`} query={query} canManage={canManage} canQuota={canQuota} /></section>;
}
function Users({ query, canManage, canQuota }: { query: string; canManage: boolean; canQuota: boolean }) {
  const [pageRevision, setPageRevision] = useState(0);
  const [page, setPage] = useState<Page | null>(null), [selected, setSelected] = useState<string | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { let active = true; void apiRequest<Page>(`/api/admin/users?query=${encodeURIComponent(query)}&limit=30`).then(result => { if (active) setPage(result); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "用户读取失败"); }); return () => { active = false; }; }, [query, pageRevision]);
  const more = async () => { if (!page?.next_cursor || busy) return; setBusy(true); try { const next = await apiRequest<Page>(`/api/admin/users?query=${encodeURIComponent(query)}&limit=30&cursor=${page.next_cursor}`); setPage({ ...next, items: [...page.items, ...next.items] }); } catch (e) { setError(e instanceof Error ? e.message : "用户读取失败"); } finally { setBusy(false); } };
  if (selected) return <><button className={button} onClick={() => { setSelected(null); setPage(null); setError(""); setPageRevision(value => value + 1); }}>返回用户列表</button><UserDetail key={selected} id={selected} canManage={canManage} canQuota={canQuota} /></>;
  return <>{error && <p role="alert" className="text-rose-700">{error}</p>}{!page && !error ? <p role="status">正在读取用户…</p> : page?.items.length === 0 ? <p>没有匹配用户。</p> : page?.items.map(user => <button key={user.id} onClick={() => setSelected(user.id)} className="mb-3 block w-full rounded-xl border bg-white p-5 text-left"><span className="flex items-center gap-3"><span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">{(user.display_name || "用").slice(0, 1)}</span><span className="min-w-0 flex-1"><span className="font-bold">{user.display_name || "未设置昵称"}</span><span className="ml-3 text-sm text-slate-500">IDO 号 {idoNumber(user.id)} · {accountStatus(user.account_status)}</span><span className="mt-1 block text-xs text-slate-500">{user.ai_month !== undefined && `本月 AI ${user.ai_month} 次 · 订单 ${user.order_count ?? 0} · `}注册 {new Date(user.created_at).toLocaleDateString("zh-CN")}</span></span><span aria-hidden="true" className="text-slate-400">›</span></span></button>)}{page?.has_more && <button className={button} disabled={busy} onClick={() => void more()}>加载更多用户</button>}</>;
}
function UserDetail({ id, canManage, canQuota }: { id: string; canManage: boolean; canQuota: boolean }) {
  const [detail, setDetail] = useState<Detail | null>(null), [reason, setReason] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);
  useEffect(() => { let active = true; void apiRequest<Detail>(`/api/admin/users/${id}`).then(value => { if (active) setDetail(value); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "用户详情读取失败"); }); return () => { active = false; }; }, [id]);
  const mutate = async (body: Record<string, unknown>) => { setBusy(true); setError(""); const signature = JSON.stringify({ ...body, reason }); const key = intent?.signature === signature ? intent.key : crypto.randomUUID(); setIntent({ signature, key }); try { await apiRequest(`/api/admin/users/${id}`, { method: "PATCH", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...body, reason, idempotency_key: key }) }); setDetail(await apiRequest<Detail>(`/api/admin/users/${id}`)); setIntent(null); setReason(""); } catch (e) {
    setError(e instanceof Error ? e.message : "操作失败");
    if (e && typeof e === "object" && "code" in e && e.code === "SUPERVISION_LEGACY_DAILY_LIMIT_INACTIVE") {
      setIntent(null);
      try { setDetail(await apiRequest<Detail>(`/api/admin/users/${id}`)); }
      catch { setError(previous => `${previous} 详情刷新失败，请点击“查询 / 刷新”重新读取。`); }
    }
  } finally { setBusy(false); } };
  return <div className="mt-5 max-w-3xl">{error && <p role="alert" className="my-4 text-rose-700">{error}</p>}{!detail ? !error && <p role="status">正在读取详情…</p> : <><h3 className="text-xl font-bold">{detail.user.display_name || "未设置昵称"}</h3><p className="my-3 break-all text-sm">IDO 号 {idoNumber(id)} · {accountStatus(detail.user.account_status)}<span className="ml-2 text-xs text-slate-400" title="用户 ID">{id}</span></p><p className="text-sm text-slate-500">注销状态：{detail.deletion?.status || "未申请"}</p><label className="my-5 block text-sm">本次操作原因（至少 4 个字符）<input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} className="mt-2 min-h-11 w-full rounded-lg border px-3" /></label>{canManage && detail.quota_controls?.account_status_controls !== false && ["active", "suspended"].includes(detail.user.account_status) && <button disabled={busy || reason.trim().length < 4} className={button} onClick={() => void mutate({ action: detail.user.account_status === "active" ? "suspend" : "restore", expected_version: detail.user.management_version })}>{detail.user.account_status === "active" ? "停用业务账号" : "恢复业务账号"}</button>}
      <h3 className="mb-4 mt-8 text-xl font-bold">AI 次数与积分</h3>{detail.quota ? <>
        {detail.experience && <div className="mb-4 rounded-xl border bg-white p-5 text-sm" aria-label="当前免费次数规则">
          <p>每日免费次数：{detail.experience.dailyLimit} 次（创作与展示共用）</p>
          <p className="mt-2">本周期剩余：{detail.experience.dailyRemaining} 次</p>
          <p className="mt-2">下次恢复：{new Date(detail.experience.resetsAt).toLocaleString("zh-CN")}</p>
          <p className="mt-2">当前活动任务上限：{detail.experience.activeLimit}（按账号与平台并发限制取较小值）</p>
          <p className="mt-3 leading-6">免费次数不受付费积分有效期影响。<a href="/manage/platform/ai-experience" className="underline underline-offset-2">前往创作与展示规则</a> 查看或调整全平台免费次数；修改权限以管理角色为准。</p>
        </div>}
        <div className="grid grid-cols-2 gap-3 rounded-xl border bg-white p-5 text-sm">
          <p>{detail.experience ? "旧积分模式今日逻辑任务（当前不限制免费次数）" : "今日逻辑任务"}：{detail.quota.daily_used} / {detail.quota.daily_limit}</p>
          <p>活动任务：{detail.quota.active_count} / {detail.experience?.activeLimit ?? detail.quota.active_limit}</p>
          <p>可用付费积分：{detail.quota.available_credits}</p><p>预留积分：{detail.quota.reserved_credits}</p>
          <p>累计扣费积分：{detail.quota.lifetime_charged_credits}</p><p>付费积分有效期：{new Date(detail.quota.cycle_ends_at).toLocaleString("zh-CN")}</p>
        </div>
        {canQuota && <form key={`${detail.quota.quota_version}:${detail.experience?.version ?? "legacy"}`} className="mt-5 space-y-4" onSubmit={event => {
          event.preventDefault(); const fields = new FormData(event.currentTarget);
          void mutate({ action: "quota", expected_version: detail.quota!.quota_version,
            daily_limit: detail.experience ? detail.quota!.daily_limit : Number(fields.get("daily_limit")),
            active_limit: Number(fields.get("active_limit")),
            ...(detail.quota_controls?.paid_adjustments === false ? {} : {
              credit_delta: Number(fields.get("credit_delta")),
              expires_at: new Date(String(fields.get("expires_at"))).toISOString()
            }) });
        }}><fieldset disabled={busy} className="space-y-4">
          <label className="block text-sm">旧积分模式每日逻辑任务上限
            <input name="daily_limit" type="number" defaultValue={detail.quota.daily_limit} min={0} max={10000} step={1} required disabled={Boolean(detail.experience)} aria-describedby={detail.experience ? "legacy-daily-limit-help" : undefined} className="mt-2 min-h-11 w-full rounded-lg border px-3 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500" />
          </label>
          {detail.experience && <p id="legacy-daily-limit-help" className="text-sm leading-6 text-slate-600">已启用免费次数规则，此旧上限仅保留历史设置，不能在这里更改每日免费次数。</p>}
          {[["active_limit", "账号同时活动任务上限", detail.quota.active_limit, 0, 10], ["credit_delta", "可用付费积分增减（0 表示不调整余额）", 0, -100000, 100000]].filter(([name]) => name !== "credit_delta" || detail.quota_controls?.paid_adjustments !== false).map(([name, label, value, min, max]) => <label key={name} className="block text-sm">{label}<input name={String(name)} type="number" defaultValue={Number(value)} min={Number(min)} max={Number(max)} step="1" required className="mt-2 min-h-11 w-full rounded-lg border px-3" /></label>)}
          {detail.quota_controls?.paid_adjustments !== false && <label className="block text-sm">新的付费积分有效期（本地时间）<input name="expires_at" type="datetime-local" required defaultValue={new Date(new Date(detail.quota.cycle_ends_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0,16)} className="mt-2 min-h-11 w-full rounded-lg border px-3" /></label>}
          <p className="text-xs leading-6 text-slate-500">账号活动任务上限与平台并发限制取较小值，设为 0 将暂停新生成。{detail.quota_controls?.paid_adjustments === false ? "此处仅可调整任务限额，付费积分余额与有效期供查询。" : "积分增减和有效期仅影响付费积分，不修改免费次数、已预留积分或累计扣费，不取消已运行任务。"}</p>
          <button className={button} disabled={busy || reason.trim().length < 4}>保存额度规则</button>
        </fieldset></form>}
      </> : <p>{["deleted", "deletion_executing"].includes(detail.user.account_status) ? "账号已进入注销处理，不再建立 AI 额度。" : "AI 额度资料暂不可用，请点击查询 / 刷新重新读取。"}</p>}</>}

    </div>;
}
