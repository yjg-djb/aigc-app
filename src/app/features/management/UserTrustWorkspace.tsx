import { useCallback, useEffect, useRef, useState } from "react";
import { Award, CheckCircle2, Eye, EyeOff, RefreshCw, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import {
  getAdminUserTrust,
  listCreatorCertifications,
  listRealNameVerifications,
  reviewCreatorCertification,
  reviewRealNameVerification,
  updateAdminUserRiskControls,
  type AdminUserTrustSummary,
  type AiQuotaTierOverride,
  type CreatorCertReviewItem,
  type RealNameReviewItem,
} from "./trustApi";
import { PrivateTrustImage } from "./PrivateTrustImage";

const idoNumber = (id: string) => id.replaceAll("-", "").slice(0, 8).toUpperCase();
const formatTime = (value?: string | null) =>
  value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "--";

const statusLabel: Record<string, string> = {
  pending: "待审核",
  approved: "已通过",
  rejected: "已驳回",
  none: "未申请",
};

const statusTone = (status: string) =>
  status === "approved"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : status === "rejected"
      ? "border-rose-200 bg-rose-50 text-rose-700"
      : status === "pending"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : "border-slate-200 bg-slate-100 text-slate-600";

function IdentitySideViewer({
  frontFileId,
  backFileId,
  canManage,
  revealed,
  onToggle,
}: {
  readonly frontFileId: string | null | undefined;
  readonly backFileId: string | null | undefined;
  readonly canManage: boolean;
  readonly revealed: { readonly front?: boolean; readonly back?: boolean };
  readonly onToggle: (side: "front" | "back") => void;
}) {
  if (!frontFileId && !backFileId) return null;
  if (!canManage) {
    return (
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
        已上传身份证正反面原件（仅具备实名审核权限的管理员可按需查阅证件原图）。
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {frontFileId && (
          <button
            type="button"
            onClick={() => onToggle("front")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            {revealed.front ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
            {revealed.front ? "收起人像面" : "查看人像面（记录审计）"}
          </button>
        )}
        {backFileId && (
          <button
            type="button"
            onClick={() => onToggle("back")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            {revealed.back ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
            {revealed.back ? "收起国徽面" : "查看国徽面（记录审计）"}
          </button>
        )}
      </div>
      {(revealed.front || revealed.back) && (
        <div className="flex flex-wrap gap-3">
          {frontFileId && revealed.front && (
            <PrivateTrustImage path={`/api/admin/trust/identity-files/${frontFileId}/content`} label="身份证人像面" />
          )}
          {backFileId && revealed.back && (
            <PrivateTrustImage path={`/api/admin/trust/identity-files/${backFileId}/content`} label="身份证国徽面" />
          )}
        </div>
      )}
    </div>
  );
}

export function RealNameReviewQueue({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [items, setItems] = useState<RealNameReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmApproveId, setConfirmApproveId] = useState<string | null>(null);
  const [revealedSides, setRevealedSides] = useState<Record<string, { front?: boolean; back?: boolean }>>({});
  const reqRef = useRef(0);
  const intentRef = useRef<{ signature: string; key: string } | null>(null);

  const load = useCallback(async (target: "pending" | "approved" | "rejected" | "all") => {
    const req = ++reqRef.current;
    setLoading(true);
    setError("");
    try {
      const next = await listRealNameVerifications(target);
      if (req === reqRef.current) {
        setItems(next);
        setRevealedSides({});
      }
    } catch (e) {
      if (req === reqRef.current) setError(e instanceof Error ? e.message : "实名认证队列读取失败");
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setConfirmApproveId(null);
    void load(status);
  }, [load, status]);

  const decide = async (item: RealNameReviewItem, decision: "approve" | "reject") => {
    if (!canManage || busyId) return;
    const reason = (reasons[item.id] || "").trim();
    if (decision === "reject" && reason.length < 4) {
      setError("驳回实名认证请填写至少 4 个字符的说明。");
      return;
    }
    const normalizedReason = reason || "核验身份证件清晰完整，实名认证通过";
    const signature = JSON.stringify({ id: item.id, decision, reason: normalizedReason, version: item.version });
    if (intentRef.current?.signature !== signature) {
      intentRef.current = { signature, key: crypto.randomUUID() };
    }
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      await reviewRealNameVerification(item.id, {
        decision,
        reason: normalizedReason,
        expected_version: item.version,
        idempotency_key: intentRef.current.key,
      });
      intentRef.current = null;
      setConfirmApproveId(null);
      setNotice(decision === "approve" ? "已通过该用户的 L2 实名认证，月度免费 AI 额度自动升级。" : "已驳回该实名认证申请，用户可在 APP 修改后重新提交。");
      await load(status);
    } catch (e) {
      setError(e instanceof Error ? e.message : "审核提交失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div role="group" aria-label="实名认证状态筛选" className="inline-flex gap-1 rounded-lg bg-slate-100 p-1">
          {([
            ["pending", "待审核"],
            ["approved", "已通过"],
            ["rejected", "已驳回"],
            ["all", "全部"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => setStatus(key)}
              className={`h-8 rounded-md px-3 text-xs transition ${status === key ? "bg-slate-900 font-semibold text-white" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void load(status)}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={12} aria-hidden="true" className={loading ? "animate-spin" : ""} />
          刷新队列
        </button>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => void load(status)} className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
            重试
          </button>
        </div>
      )}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

      {loading ? (
        <p className="rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-500">正在读取实名认证队列…</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-500">当前筛选下暂无实名认证记录。</div>
      ) : (
        <div className="space-y-3">
          {items.map(item => (
            <article key={item.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{item.display_name || "未设置昵称"}</h3>
                    <span className="font-mono text-xs text-slate-400">IDO {idoNumber(item.user_id)}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusTone(item.status)}`}>
                      {statusLabel[item.status] || item.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    脱敏姓名：<strong className="text-slate-900">{item.masked_real_name}</strong> · 脱敏身份证号：
                    <span className="font-mono font-semibold text-slate-900">{item.masked_id_number}</span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    核验渠道：{item.provider} · 提交时间：{formatTime(item.submitted_at)}
                    {item.reviewed_at ? ` · 审核时间：${formatTime(item.reviewed_at)}` : ""}
                  </p>
                </div>
              </div>

              {(!item.front_file_id || !item.back_file_id) && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  缺少完整的身份证正反面核验原件（暂不可通过 L2，可驳回或等待用户通过补件入口上传）。
                </p>
              )}

              <IdentitySideViewer
                frontFileId={item.front_file_id}
                backFileId={item.back_file_id}
                canManage={canManage}
                revealed={revealedSides[item.id] ?? {}}
                onToggle={side => setRevealedSides(cur => ({
                  ...cur,
                  [item.id]: { ...cur[item.id], [side]: !cur[item.id]?.[side] },
                }))}
              />

              {item.reject_reason && (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">驳回原因：{item.reject_reason}</p>
              )}

              {item.status === "pending" && canManage && (
                <div className="space-y-2 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={reasons[item.id] || ""}
                      disabled={Boolean(busyId)}
                      onChange={e => setReasons(cur => ({ ...cur, [item.id]: e.target.value }))}
                      placeholder="审核说明（通过可选填，驳回必填至少 4 字）"
                      maxLength={300}
                      className="h-9 min-w-[240px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-400 focus:bg-white"
                    />
                    {confirmApproveId === item.id ? (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(busyId) || !item.front_file_id || !item.back_file_id}
                          onClick={() => void decide(item, "approve")}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                        >
                          <CheckCircle2 size={14} aria-hidden="true" />
                          {busyId === item.id ? "提交中…" : "确认核验通过并升级 L2"}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() => setConfirmApproveId(null)}
                          className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(busyId) || !item.front_file_id || !item.back_file_id}
                        onClick={() => setConfirmApproveId(item.id)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        通过（升级 L2）
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(busyId) || (reasons[item.id] || "").trim().length < 4}
                      onClick={() => void decide(item, "reject")}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                    >
                      <XCircle size={14} aria-hidden="true" />
                      驳回
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function CreatorCertReviewQueue({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [items, setItems] = useState<CreatorCertReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmApproveId, setConfirmApproveId] = useState<string | null>(null);
  const reqRef = useRef(0);
  const intentRef = useRef<{ signature: string; key: string } | null>(null);

  const load = useCallback(async (target: "pending" | "approved" | "rejected" | "all") => {
    const req = ++reqRef.current;
    setLoading(true);
    setError("");
    try {
      const next = await listCreatorCertifications(target);
      if (req === reqRef.current) setItems(next);
    } catch (e) {
      if (req === reqRef.current) setError(e instanceof Error ? e.message : "创作者认证队列读取失败");
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setConfirmApproveId(null);
    void load(status);
  }, [load, status]);

  const decide = async (item: CreatorCertReviewItem, decision: "approve" | "reject") => {
    if (!canManage || busyId) return;
    const reason = (reasons[item.id] || "").trim();
    if (decision === "reject" && reason.length < 4) {
      setError("驳回创作者认证请填写至少 4 个字符的说明。");
      return;
    }
    const normalizedReason = reason || "创作者简介与方向合规，审核通过";
    const signature = JSON.stringify({ id: item.id, decision, reason: normalizedReason, version: item.version });
    if (intentRef.current?.signature !== signature) {
      intentRef.current = { signature, key: crypto.randomUUID() };
    }
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      await reviewCreatorCertification(item.id, {
        decision,
        reason: normalizedReason,
        expected_version: item.version,
        idempotency_key: intentRef.current.key,
      });
      intentRef.current = null;
      setConfirmApproveId(null);
      setNotice(decision === "approve" ? "已通过该用户的个人创作者认证，APP 主页将展示「认证创作者」徽章。" : "已驳回该创作者认证申请。");
      await load(status);
    } catch (e) {
      setError(e instanceof Error ? e.message : "审核提交失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div role="group" aria-label="创作者认证状态筛选" className="inline-flex gap-1 rounded-lg bg-slate-100 p-1">
          {([
            ["pending", "待审核"],
            ["approved", "已通过"],
            ["rejected", "已驳回"],
            ["all", "全部"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => setStatus(key)}
              className={`h-8 rounded-md px-3 text-xs transition ${status === key ? "bg-slate-900 font-semibold text-white" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void load(status)}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={12} aria-hidden="true" className={loading ? "animate-spin" : ""} />
          刷新队列
        </button>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => void load(status)} className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
            重试
          </button>
        </div>
      )}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

      {loading ? (
        <p className="rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-500">正在读取创作者认证队列…</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-500">当前筛选下暂无创作者认证记录。</div>
      ) : (
        <div className="space-y-3">
          {items.map(item => (
            <article key={item.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Award size={15} className="text-indigo-600" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">{item.display_name || "未设置昵称"}</h3>
                    <span className="font-mono text-xs text-slate-400">IDO {idoNumber(item.user_id)}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusTone(item.status)}`}>
                      {statusLabel[item.status] || item.status}
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${item.real_name_verified ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
                      {item.real_name_verified ? "已通过 L2 实名" : "未实名（不可通过）"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-800">
                    <strong>认证头衔：</strong>{item.display_title}
                    {item.specialties.length > 0 && <> · <strong>擅长方向：</strong>{item.specialties.join(" / ")}</>}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">{item.bio}</p>
                  {item.portfolio_note && <p className="mt-1 text-xs text-slate-500">作品说明：{item.portfolio_note}</p>}
                  <p className="mt-1 text-[11px] text-slate-400">
                    提交时间：{formatTime(item.submitted_at)}
                    {item.reviewed_at ? ` · 审核时间：${formatTime(item.reviewed_at)}` : ""}
                  </p>
                </div>
              </div>

              {item.reject_reason && (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">驳回原因：{item.reject_reason}</p>
              )}

              {item.status === "pending" && canManage && (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <input
                    value={reasons[item.id] || ""}
                    disabled={Boolean(busyId)}
                    onChange={e => setReasons(cur => ({ ...cur, [item.id]: e.target.value }))}
                    placeholder="审核说明（通过可选填，驳回必填至少 4 字）"
                    maxLength={300}
                    className="h-9 min-w-[240px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-400 focus:bg-white"
                  />
                  {confirmApproveId === item.id ? (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(busyId) || !item.real_name_verified}
                        onClick={() => void decide(item, "approve")}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        {busyId === item.id ? "提交中…" : "确认通过创作者认证"}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => setConfirmApproveId(null)}
                        className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(busyId) || !item.real_name_verified}
                      onClick={() => setConfirmApproveId(item.id)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      通过创作者认证
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(busyId) || (reasons[item.id] || "").trim().length < 4}
                    onClick={() => void decide(item, "reject")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                  >
                    <XCircle size={14} aria-hidden="true" />
                    驳回
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function UserDetailTrustSection({ id, canManage }: { id: string; canManage: boolean }) {
  const [trust, setTrust] = useState<AdminUserTrustSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [restrictReview, setRestrictReview] = useState(false);
  const [restrictFastRefund, setRestrictFastRefund] = useState(false);
  const [restrictCheckout, setRestrictCheckout] = useState(false);
  const [aiQuotaTier, setAiQuotaTier] = useState<AiQuotaTierOverride>("auto");
  const [aiDailyOverride, setAiDailyOverride] = useState("");
  const [aiRiskExempt, setAiRiskExempt] = useState(false);
  const [riskNote, setRiskNote] = useState("");
  const [auditReason, setAuditReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revealedSides, setRevealedSides] = useState<{ front?: boolean; back?: boolean }>({});
  const riskIntentRef = useRef<{ signature: string; key: string } | null>(null);

  const applySummary = (summary: AdminUserTrustSummary | null) => {
    setTrust(summary);
    if (summary) {
      setRestrictReview(summary.risk_controls.restrict_review_direct);
      setRestrictFastRefund(summary.risk_controls.restrict_fast_refund);
      setRestrictCheckout(summary.risk_controls.restrict_checkout);
      setAiQuotaTier(summary.risk_controls.ai_quota_tier ?? "auto");
      setAiDailyOverride(
        typeof summary.risk_controls.ai_daily_limit_override === "number"
          ? String(summary.risk_controls.ai_daily_limit_override)
          : "",
      );
      setAiRiskExempt(Boolean(summary.risk_controls.ai_risk_exempt));
      setRiskNote(summary.risk_controls.risk_note || "");
    }
  };

  const loadTrust = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const summary = await getAdminUserTrust(id);
      applySummary(summary);
      if (!summary) setLoadError("未读取到该用户的实名与风控档案");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "实名与风控档案读取失败");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    riskIntentRef.current = null;
    setRevealedSides({});
    void loadTrust();
  }, [loadTrust]);

  if (loading) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <p role="status" className="text-xs text-slate-500">正在读取实名认证、创作者与风控档案…</p>
      </section>
    );
  }

  if (loadError || !trust) {
    return (
      <section role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
        <span>{loadError || "实名与风控档案暂不可用"}</span>
        <button type="button" onClick={() => void loadTrust()} className="h-8 rounded-lg bg-white px-3 font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
          重试读取
        </button>
      </section>
    );
  }

  const saveRisk = async () => {
    if (!canManage || busy || auditReason.trim().length < 4) return;
    const trimmedOverride = aiDailyOverride.trim();
    let parsedOverride: number | null = null;
    if (trimmedOverride !== "") {
      const n = Number(trimmedOverride);
      if (!Number.isSafeInteger(n) || n < 0 || n > 10_000) {
        setError("自定义每日 AI 额度须为 0 至 10000 的整数，或留空按等级生效");
        return;
      }
      parsedOverride = n;
    }
    const payload = {
      restrict_review_direct: restrictReview,
      restrict_fast_refund: restrictFastRefund,
      restrict_checkout: restrictCheckout,
      ai_quota_tier: aiQuotaTier,
      ai_daily_limit_override: parsedOverride,
      ai_risk_exempt: aiRiskExempt,
      risk_note: riskNote.trim(),
      expected_version: trust.risk_controls.version,
      reason: auditReason.trim(),
    };
    const signature = JSON.stringify([id, payload]);
    if (riskIntentRef.current?.signature !== signature) {
      riskIntentRef.current = { signature, key: crypto.randomUUID() };
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await updateAdminUserRiskControls(id, {
        ...payload,
        idempotency_key: riskIntentRef.current.key,
      });
      riskIntentRef.current = null;
      const fresh = await getAdminUserTrust(id);
      if (fresh) applySummary(fresh);
      setAuditReason("");
      setNotice("风控限制已更新并写入平台不可变审计记录。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "风控设置保存失败");
    } finally {
      setBusy(false);
    }
  };

  const refundPct = Number.isFinite(trust.risk_metrics.refund_rate_30d) ? trust.risk_metrics.refund_rate_30d : 0;

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <ShieldCheck size={16} className="text-slate-600" aria-hidden="true" />
          实名认证、创作者与风控状态
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {trust.ai_quota && (
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              trust.ai_quota.tier === "vip"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : trust.ai_quota.tier === "buyer"
                  ? "border-sky-200 bg-sky-50 text-sky-700"
                  : trust.ai_quota.tier === "restricted"
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-slate-200 bg-slate-100 text-slate-700"
            }`}>
              AI 等级：{trust.ai_quota.tier_label}（{trust.ai_quota.daily_used}/{trust.ai_quota.daily_limit} 次/天）
            </span>
          )}
          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${trust.identity.level === "L2" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-600"}`}>
            {trust.identity.level === "L2" ? "L2 已实名" : "L1 未实名"}
          </span>
          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusTone(trust.creator.status)}`}>
            创作者：{statusLabel[trust.creator.status] || trust.creator.status}
          </span>
        </div>
      </div>

      <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-2">
        <p><strong>实名状态：</strong>{statusLabel[trust.identity.status] || trust.identity.status}</p>
        <p><strong>实名脱敏信息：</strong>{trust.identity.masked_real_name ? `${trust.identity.masked_real_name} · ${trust.identity.masked_id_number || ""}` : "未提交"}</p>
        <p><strong>创作者头衔：</strong>{trust.creator.display_title || "未认证"}</p>
        <p><strong>擅长方向：</strong>{trust.creator.specialties?.length ? trust.creator.specialties.join(" / ") : "--"}</p>
        {trust.ai_quota && (
          <>
            <p>
              <strong>AI 每日免费额度：</strong>
              {trust.ai_quota.tier_label} · 今日已用 {trust.ai_quota.daily_used}/{trust.ai_quota.daily_limit} 次（近 {trust.ai_quota.window_days} 天 {trust.ai_quota.window_used} 次）
            </p>
            <p>
              <strong>历史有效支付订单：</strong>
              {trust.ai_quota.valid_paid_orders} 笔（¥{(trust.ai_quota.paid_amount_fen / 100).toFixed(2)}）
              {trust.ai_quota.requires_real_name_for_quota ? " · 已触发未实名无单拦截" : trust.ai_quota.zero_order_risk_flagged ? " · 已触发无单风控提示" : ""}
            </p>
          </>
        )}
      </div>

      <IdentitySideViewer
        frontFileId={trust.identity.front_file_id}
        backFileId={trust.identity.back_file_id}
        canManage={canManage}
        revealed={revealedSides}
        onToggle={side => setRevealedSides(cur => ({ ...cur, [side]: !cur[side] }))}
      />

      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <ShieldAlert size={14} className="text-amber-600" aria-hidden="true" />
          近期交易与售后风险指标（参考宽裕规则，不误伤普通用户）
        </p>
        <div className="grid gap-2.5 sm:grid-cols-5">
          {[
            ["30 日售后", `${trust.risk_metrics.after_sales_30d} 次`],
            ["30 日实付订单", `${trust.risk_metrics.paid_orders_30d} 笔`],
            ["30 日售后率", `${refundPct}%`],
            ["24h 取消", `${trust.risk_metrics.cancels_24h} 次`],
            ["当前待支付", `${trust.risk_metrics.pending_payment_orders} 笔`],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-center">
              <p className="text-[11px] text-slate-500">{label}</p>
              <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">{value}</p>
            </div>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      {notice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}

      {canManage ? (
        <div className="space-y-3 border-t border-slate-100 pt-4 text-xs">
          <p className="font-semibold text-slate-800">单账号风控限制开关（规则版本 v{trust.risk_controls.version}）</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <input type="checkbox" disabled={busy} checked={restrictReview} onChange={e => setRestrictReview(e.target.checked)} />
              <span>评价强制进人工审核</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <input type="checkbox" disabled={busy} checked={restrictFastRefund} onChange={e => setRestrictFastRefund(e.target.checked)} />
              <span>取消极速直退（进平台复核）</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <input type="checkbox" disabled={busy} checked={restrictCheckout} onChange={e => setRestrictCheckout(e.target.checked)} />
              <span>暂时限制提交新订单</span>
            </label>
          </div>
          <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 font-semibold text-slate-700">
              AI 额度等级划分
              <select
                disabled={busy}
                value={aiQuotaTier}
                onChange={e => setAiQuotaTier(e.target.value as AiQuotaTierOverride)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-normal outline-none focus:border-slate-400"
              >
                <option value="auto">自动判定（未实名 / 已实名 / 真实下单）</option>
                <option value="unverified">固定 L1 未实名体验档</option>
                <option value="verified">固定 L2 已实名档</option>
                <option value="buyer">固定 L3 真实下单客户档</option>
                <option value="vip">固定 L4 核心 VIP 定制档</option>
                <option value="restricted">风控限流档（低频体验）</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 font-semibold text-slate-700">
              单人专属每日次数（留空按等级）
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                disabled={busy}
                value={aiDailyOverride}
                onChange={e => setAiDailyOverride(e.target.value)}
                placeholder="如 80 或 150，留空按等级"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-normal outline-none focus:border-slate-400"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 self-end rounded-lg border border-slate-200 bg-white px-3 py-2.5">
              <input type="checkbox" disabled={busy} checked={aiRiskExempt} onChange={e => setAiRiskExempt(e.target.checked)} />
              <span>豁免只生图未下单风控</span>
            </label>
          </div>
          <label className="flex flex-col gap-1 font-semibold text-slate-700">
            内部风控备注（选填）
            <input
              value={riskNote}
              disabled={busy}
              maxLength={300}
              onChange={e => setRiskNote(e.target.value)}
              placeholder="如：核实存在多次刷评或恶意占库存行为"
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-normal outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
          <label className="flex flex-col gap-1 font-semibold text-slate-700">
            风控调整原因（至少 4 个字符）
            <input
              value={auditReason}
              disabled={busy}
              maxLength={300}
              onChange={e => setAuditReason(e.target.value)}
              placeholder="将写入不可变平台审计记录"
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-normal outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
          <button
            type="button"
            disabled={busy || auditReason.trim().length < 4}
            onClick={() => void saveRisk()}
            className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            {busy ? "正在保存风控配置…" : "保存风控限制"}
          </button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          风控限制状态：评价直发{trust.risk_controls.restrict_review_direct ? "受限" : "正常"} · 极速直退
          {trust.risk_controls.restrict_fast_refund ? "受限" : "正常"} · 下单
          {trust.risk_controls.restrict_checkout ? "受限" : "正常"}
          {trust.risk_controls.risk_note ? ` · 备注：${trust.risk_controls.risk_note}` : ""}
        </p>
      )}
    </section>
  );
}
