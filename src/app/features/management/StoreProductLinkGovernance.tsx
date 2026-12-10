import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { managementLabel } from "./managementLabels";
import {
  getStoreProductLinkSettings,
  listStoreLinkAuthorizations,
  listStoreLinkedCreations,
  reviewStoreLinkAuthorization,
  unlinkStoreCreationProducts,
  updateStoreLinkPolicy,
  updateStoreProductLinkOverride,
  type EffectiveProductLinkPolicy,
  type ProductLinkOverride,
  type StoreLinkPolicy,
  type StoreLinkedCreationItem,
  type StoreProductLinkAuthItem,
  type StoreProductLinkSettings,
} from "./productLinkApi";

type Tab = "policy" | "authorizations" | "creations";
type AuthStatusFilter = "pending" | "approved" | "rejected" | "revoked" | "all";

const POLICY_OPTIONS: ReadonlyArray<{ value: StoreLinkPolicy; title: string; desc: string }> = [
  {
    value: "buyers_and_authorized",
    title: "真实已购买家 & 授权创作者（默认推荐）",
    desc: "真实下单支付的买家可自然关联晒单；未购买的认证创作者须经本店审核授权后方可挂链。",
  },
  {
    value: "authorized_only",
    title: "仅本店与授权创作者（严格控制）",
    desc: "除本店运营成员外，所有外部用户（含普通买家）均须经本店审核授权后方可关联本店商品。",
  },
  {
    value: "open",
    title: "全部公开开放",
    desc: "平台内所有已登录用户均可在发布公开作品时关联本店在售商品。",
  },
];

const OVERRIDE_LABELS: Record<ProductLinkOverride, string> = {
  inherit: "跟随店铺默认",
  buyers_and_authorized: "已购买家 + 授权创作者",
  authorized_only: "仅本店与授权创作者",
  open: "全部公开开放",
  disabled: "禁止外部关联",
};

const EFFECTIVE_LABELS: Record<EffectiveProductLinkPolicy, string> = {
  buyers_and_authorized: "已购 + 授权",
  authorized_only: "仅授权",
  open: "公开开放",
  disabled: "已禁止外部关联",
};

const SOURCE_LABELS: Record<StoreLinkedCreationItem["link_source"], string> = {
  store_member: "本店发布",
  authorized: "授权创作者",
  verified_buyer: "已购买家晒单",
  open_or_legacy: "公开策略",
};

const AUTH_STATUS_LABELS: Record<StoreProductLinkAuthItem["status"], string> = {
  pending: "待审核",
  approved: "已授权",
  rejected: "已驳回",
  revoked: "已撤销",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
}

function isAuthorizationExpired(item: StoreProductLinkAuthItem): boolean {
  if (item.status !== "approved" || !item.expires_at) return false;
  const ts = Date.parse(item.expires_at);
  return Number.isFinite(ts) && ts <= Date.now();
}

function dedupeByKey<T>(existing: readonly T[], incoming: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set(existing.map(keyOf));
  const merged = [...existing];
  for (const item of incoming) {
    const key = keyOf(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export function StoreProductLinkGovernance() {
  const [tab, setTab] = useState<Tab>("policy");
  const [settings, setSettings] = useState<StoreProductLinkSettings | null>(null);
  const [authFilter, setAuthFilter] = useState<AuthStatusFilter>("pending");
  const [authQueryInput, setAuthQueryInput] = useState("");
  const [authQuery, setAuthQuery] = useState("");
  const [auths, setAuths] = useState<StoreProductLinkAuthItem[]>([]);
  const [authCursor, setAuthCursor] = useState<string | null>(null);
  const [authHasMore, setAuthHasMore] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authLoadingMore, setAuthLoadingMore] = useState(false);
  const [creationQueryInput, setCreationQueryInput] = useState("");
  const [creationQuery, setCreationQuery] = useState("");
  const [creations, setCreations] = useState<StoreLinkedCreationItem[]>([]);
  const [creationCursor, setCreationCursor] = useState<string | null>(null);
  const [creationHasMore, setCreationHasMore] = useState(false);
  const [creationLoading, setCreationLoading] = useState(false);
  const [creationLoadingMore, setCreationLoadingMore] = useState(false);
  const [productQuery, setProductQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<{
    id: string;
    decision: "approve" | "reject" | "revoke";
    version: number;
    expiresDays: string;
    reason: string;
  } | null>(null);
  const [unlinkDraft, setUnlinkDraft] = useState<{ creationId: string; title: string; reason: string } | null>(null);
  const authFilterRef = useRef<AuthStatusFilter>(authFilter);
  const authQueryRef = useRef(authQuery);
  const creationQueryRef = useRef(creationQuery);
  const storeIdRef = useRef<string | null>(null);
  const authReqRef = useRef(0);
  const creationReqRef = useRef(0);
  const reviewIntentRef = useRef<{ signature: string; key: string } | null>(null);
  const unlinkIntentRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    authFilterRef.current = authFilter;
  }, [authFilter]);
  useEffect(() => {
    authQueryRef.current = authQuery;
  }, [authQuery]);
  useEffect(() => {
    creationQueryRef.current = creationQuery;
  }, [creationQuery]);

  const loadSettings = useCallback(async () => {
    const data = await getStoreProductLinkSettings();
    const prevStoreId = storeIdRef.current;
    storeIdRef.current = data.store_id;
    if (prevStoreId && prevStoreId !== data.store_id) {
      setAuths([]);
      setAuthCursor(null);
      setAuthHasMore(false);
      setCreations([]);
      setCreationCursor(null);
      setCreationHasMore(false);
      setReviewDraft(null);
      setUnlinkDraft(null);
    }
    setSettings(data);
  }, []);

  const loadAuths = useCallback(async (
    filter: AuthStatusFilter,
    q: string,
    options?: { cursor?: string | null; append?: boolean },
  ) => {
    const req = ++authReqRef.current;
    const append = options?.append === true;
    if (append) setAuthLoadingMore(true);
    else {
      setAuthLoading(true);
      setAuthCursor(null);
      setAuthHasMore(false);
    }
    try {
      const page = await listStoreLinkAuthorizations({
        status: filter,
        q,
        limit: 50,
        cursor: append ? options?.cursor ?? null : null,
      });
      if (req === authReqRef.current) {
        setAuths((prev) => (append ? dedupeByKey(prev, page.items, (item) => item.id) : page.items));
        setAuthCursor(page.next_cursor);
        setAuthHasMore(page.has_more);
      }
    } finally {
      if (req === authReqRef.current) {
        setAuthLoading(false);
        setAuthLoadingMore(false);
      }
    }
  }, []);

  const loadCreations = useCallback(async (
    q: string,
    options?: { cursor?: string | null; append?: boolean },
  ) => {
    const req = ++creationReqRef.current;
    const append = options?.append === true;
    if (append) setCreationLoadingMore(true);
    else {
      setCreationLoading(true);
      setCreationCursor(null);
      setCreationHasMore(false);
    }
    try {
      const page = await listStoreLinkedCreations({
        q,
        limit: 50,
        cursor: append ? options?.cursor ?? null : null,
      });
      if (req === creationReqRef.current) {
        setCreations((prev) => (append ? dedupeByKey(prev, page.items, (item) => item.creation_id) : page.items));
        setCreationCursor(page.next_cursor);
        setCreationHasMore(page.has_more);
      }
    } finally {
      if (req === creationReqRef.current) {
        setCreationLoading(false);
        setCreationLoadingMore(false);
      }
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([
        loadSettings(),
        loadAuths(authFilterRef.current, authQueryRef.current),
        loadCreations(creationQueryRef.current),
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载商品关联授权数据失败");
    } finally {
      setLoading(false);
    }
  }, [loadAuths, loadCreations, loadSettings]);

  const mountedAuthRef = useRef(false);
  const mountedCreationRef = useRef(false);
  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!mountedAuthRef.current) {
      mountedAuthRef.current = true;
      return;
    }
    setError(null);
    void loadAuths(authFilter, authQuery).catch(e => {
      setError(e instanceof Error ? e.message : "加载授权申请列表失败");
    });
  }, [authFilter, authQuery, loadAuths]);

  useEffect(() => {
    if (!mountedCreationRef.current) {
      mountedCreationRef.current = true;
      return;
    }
    setError(null);
    void loadCreations(creationQuery).catch(e => {
      setError(e instanceof Error ? e.message : "加载已关联作品列表失败");
    });
  }, [creationQuery, loadCreations]);

  const filteredProducts = useMemo(() => {
    const list = settings?.products ?? [];
    const q = productQuery.trim().toLowerCase();
    return q ? list.filter(prod => prod.name.toLowerCase().includes(q)) : list;
  }, [productQuery, settings?.products]);

  const handleTabChange = (next: Tab) => {
    setTab(next);
    setReviewDraft(null);
    setUnlinkDraft(null);
  };

  const handleDefaultPolicyChange = async (next: StoreLinkPolicy) => {
    setBusyId("store-policy");
    setError(null);
    setNotice(null);
    try {
      const updated = await updateStoreLinkPolicy(next);
      setSettings(updated);
      setNotice("店铺默认商品关联策略已保存生效");
    } catch (e) {
      setError(e instanceof Error ? e.message : "更新默认策略失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleProductOverrideChange = async (productId: string, policy: ProductLinkOverride) => {
    setBusyId(`prod:${productId}`);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateStoreProductLinkOverride(productId, policy);
      setSettings(updated);
      setNotice("单品关联规则已更新");
    } catch (e) {
      setError(e instanceof Error ? e.message : "更新单品关联规则失败");
    } finally {
      setBusyId(null);
    }
  };

  const submitReview = async () => {
    if (!reviewDraft) return;
    const trimmedReason = reviewDraft.reason.trim();
    if (reviewDraft.decision !== "approve" && trimmedReason.length < 2) {
      setError("请填写至少 2 个字的处理原因");
      return;
    }
    let expiresDays: number | null = null;
    if (reviewDraft.decision === "approve" && reviewDraft.expiresDays.trim()) {
      const parsed = Number(reviewDraft.expiresDays.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1095) {
        setError("授权有效天数须为 1 至 1095 之间的整数");
        return;
      }
      expiresDays = parsed;
    }
    const signature = JSON.stringify({
      id: reviewDraft.id,
      decision: reviewDraft.decision,
      reason: trimmedReason,
      expiresDays,
      version: reviewDraft.version,
    });
    if (reviewIntentRef.current?.signature !== signature) {
      reviewIntentRef.current = { signature, key: crypto.randomUUID() };
    }
    setBusyId(`auth:${reviewDraft.id}`);
    setError(null);
    setNotice(null);
    try {
      await reviewStoreLinkAuthorization(reviewDraft.id, {
        decision: reviewDraft.decision,
        reason: trimmedReason,
        expires_days: expiresDays,
        expected_version: reviewDraft.version,
        idempotency_key: reviewIntentRef.current.key,
      });
      reviewIntentRef.current = null;
      setReviewDraft(null);
      setNotice(
        reviewDraft.decision === "approve"
          ? "已批准该创作者的关联授权申请并通知对方"
          : reviewDraft.decision === "reject"
            ? "已驳回该授权申请并通知对方"
            : "已撤销该创作者的商品关联授权",
      );
      await Promise.all([loadSettings(), loadAuths(authFilter, authQuery)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交授权审核失败");
    } finally {
      setBusyId(null);
    }
  };

  const submitUnlink = async () => {
    if (!unlinkDraft) return;
    const trimmedReason = unlinkDraft.reason.trim();
    if (trimmedReason.length < 2) {
      setError("请填写至少 2 个字的解除关联原因");
      return;
    }
    const signature = JSON.stringify({ creationId: unlinkDraft.creationId, reason: trimmedReason });
    if (unlinkIntentRef.current?.signature !== signature) {
      unlinkIntentRef.current = { signature, key: crypto.randomUUID() };
    }
    setBusyId(`unlink:${unlinkDraft.creationId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await unlinkStoreCreationProducts(unlinkDraft.creationId, trimmedReason, unlinkIntentRef.current.key);
      unlinkIntentRef.current = null;
      setUnlinkDraft(null);
      setNotice(`已从该作品解除 ${res.removed_product_ids.length} 件本店商品关联，并已通知作品作者（不影响原作品内容）。`);
      await Promise.all([loadSettings(), loadCreations(creationQuery)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "解除商品关联失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">商品关联授权</h2>
          <p className="mt-1 text-sm text-slate-600">
            管理创作者与买家在公开作品中关联本店商品的权限规则、审批外部创作者授权申请，并随时解除不当挂链。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={loading}
          className="h-9 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {loading ? "刷新中…" : "刷新数据"}
        </button>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">待审核授权申请</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{settings?.pending_request_count ?? 0}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">有效合作创作者授权</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">{settings?.active_authorization_count ?? 0}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">已关联本店商品的公开作品</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{settings?.linked_creation_count ?? 0}</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
          >
            重试
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <nav className="flex flex-wrap gap-2 border-b border-slate-200 pb-2" aria-label="商品关联管理视图">
        {([
          { id: "policy" as const, label: "关联策略与单品规则" },
          {
            id: "authorizations" as const,
            label: `创作者授权审核${settings && settings.pending_request_count > 0 ? ` (${settings.pending_request_count})` : ""}`,
          },
          { id: "creations" as const, label: `已关联作品 (${settings?.linked_creation_count ?? creations.length})` },
        ]).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => handleTabChange(item.id)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
              tab === item.id
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === "policy" && settings && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-base font-semibold text-slate-900">店铺默认商品关联策略</h3>
            <p className="mt-1 text-xs text-slate-500">
              未单独配置单品规则的商品均遵循此默认策略；本店运营成员不受限制，始终可关联本店在售商品。
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
              {POLICY_OPTIONS.map((opt) => {
                const active = settings.default_policy === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={busyId === "store-policy"}
                    onClick={() => void handleDefaultPolicyChange(opt.value)}
                    className={`rounded-xl border p-4 text-left transition ${
                      active
                        ? "border-slate-900 bg-slate-50 ring-1 ring-slate-900"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">{opt.title}</span>
                      {active && (
                        <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                          当前生效
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">单品例外规则</h3>
                <p className="mt-1 text-xs text-slate-500">
                  可针对联名款、限量定制款或推广主推款单独设置更严格或更开放的关联规则，甚至完全禁止外部作品关联。
                </p>
              </div>
              {settings.products.length > 0 && (
                <input
                  type="search"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="搜索商品名称…"
                  aria-label="搜索商品名称"
                  className="h-9 w-52 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 outline-none focus:border-slate-500"
                />
              )}
            </div>
            {settings.products.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">暂无在管商品。</p>
            ) : filteredProducts.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">未找到匹配「{productQuery.trim()}」的商品。</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-4 font-medium">商品</th>
                      <th className="py-2 px-3 font-medium">当前生效规则</th>
                      <th className="py-2 px-3 font-medium">关联作品数</th>
                      <th className="py-2 pl-3 font-medium">单品策略覆盖</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProducts.map((prod) => (
                      <tr key={prod.product_id}>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-slate-900">{prod.name}</div>
                          <div className="text-xs text-slate-500">状态：{managementLabel(prod.status)}</div>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              prod.effective_policy === "disabled"
                                ? "bg-rose-50 text-rose-700"
                                : prod.effective_policy === "open"
                                  ? "bg-blue-50 text-blue-700"
                                  : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {EFFECTIVE_LABELS[prod.effective_policy]}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-700">{prod.linked_creation_count}</td>
                        <td className="py-3 pl-3">
                          <select
                            aria-label={`${prod.name} 单品关联规则`}
                            value={prod.override_policy}
                            disabled={busyId === `prod:${prod.product_id}`}
                            onChange={(e) =>
                              void handleProductOverrideChange(prod.product_id, e.target.value as ProductLinkOverride)
                            }
                            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                          >
                            {(Object.keys(OVERRIDE_LABELS) as ProductLinkOverride[]).map((key) => (
                              <option key={key} value={key}>
                                {OVERRIDE_LABELS[key]}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "authorizations" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(["pending", "approved", "rejected", "revoked", "all"] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setAuthFilter(status)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${
                    authFilter === status
                      ? "bg-slate-900 text-white"
                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {status === "all" ? "全部记录" : AUTH_STATUS_LABELS[status]}
                </button>
              ))}
            </div>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setAuthQuery(authQueryInput.trim());
              }}
            >
              <input
                type="search"
                value={authQueryInput}
                onChange={(e) => setAuthQueryInput(e.target.value)}
                placeholder="检索创作者、商品或说明…"
                aria-label="检索授权申请"
                className="h-9 w-56 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 outline-none focus:border-slate-500"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                检索
              </button>
              {(authQuery || authQueryInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthQueryInput("");
                    setAuthQuery("");
                  }}
                  className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-700 hover:bg-slate-50"
                >
                  重置
                </button>
              )}
            </form>
          </div>

          {authLoading ? (
            <div role="status" className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              正在读取创作者关联授权记录…
            </div>
          ) : auths.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              当前筛选条件下暂无创作者关联授权记录。
            </div>
          ) : (
            <div className="space-y-3">
              {auths.map((item) => {
                const expired = isAuthorizationExpired(item);
                return (
                <div key={item.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{item.creator_display_name}</span>
                        {item.creator_real_name_verified && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                            L2 已实名
                          </span>
                        )}
                        {item.creator_certified && (
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                            认证创作者{item.creator_title ? ` · ${item.creator_title}` : ""}
                          </span>
                        )}
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${expired ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-700"}`}>
                          {expired ? "已过期" : AUTH_STATUS_LABELS[item.status]}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        申请范围：{item.scope === "store" ? "全店商品关联授权" : `指定单品「${item.product_name ?? item.product_id}」`}
                        {" · "}已发布公开作品 {item.creator_published_works} 篇
                        {item.creator_specialties.length > 0 ? ` · 擅长：${item.creator_specialties.join(" / ")}` : ""}
                      </p>
                      {item.note && <p className="text-xs text-slate-700">申请说明：{item.note}</p>}
                      <p className="text-xs text-slate-400">
                        提交时间：{formatDate(item.created_at)}
                        {item.expires_at ? ` · 有效期至：${formatDate(item.expires_at)}${expired ? "（已到期失效）" : ""}` : item.status === "approved" ? " · 长期有效" : ""}
                        {item.review_reason ? ` · 处理备注：${item.review_reason}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {item.status === "pending" && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setReviewDraft({
                                id: item.id,
                                decision: "approve",
                                version: item.version,
                                expiresDays: "",
                                reason: "",
                              })
                            }
                            className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            同意授权
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setReviewDraft({
                                id: item.id,
                                decision: "reject",
                                version: item.version,
                                expiresDays: "",
                                reason: "",
                              })
                            }
                            className="h-8 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            驳回
                          </button>
                        </>
                      )}
                      {item.status === "approved" && !expired && (
                        <button
                          type="button"
                          onClick={() =>
                            setReviewDraft({
                              id: item.id,
                              decision: "revoke",
                              version: item.version,
                              expiresDays: "",
                              reason: "",
                            })
                          }
                          className="h-8 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          撤销授权
                        </button>
                      )}
                    </div>
                  </div>

                  {reviewDraft && reviewDraft.id === item.id && (
                    <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="text-xs font-semibold text-slate-900">
                        {reviewDraft.decision === "approve"
                          ? "确认同意关联授权"
                          : reviewDraft.decision === "reject"
                            ? "确认驳回关联授权申请"
                            : "确认撤销已生效的关联授权"}
                      </div>
                      {reviewDraft.decision === "approve" && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-600">授权有效期：</span>
                          {[
                            { value: "", label: "长期有效" },
                            { value: "90", label: "90 天" },
                            { value: "365", label: "365 天" },
                          ].map((opt) => (
                            <button
                              key={opt.value || "forever"}
                              type="button"
                              onClick={() => setReviewDraft({ ...reviewDraft, expiresDays: opt.value })}
                              className={`rounded-md px-2.5 py-1 font-medium ${
                                reviewDraft.expiresDays === opt.value
                                  ? "bg-slate-900 text-white"
                                  : "border border-slate-300 bg-white text-slate-700"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                          <input
                            type="number"
                            min={1}
                            max={1095}
                            value={reviewDraft.expiresDays}
                            onChange={(e) => setReviewDraft({ ...reviewDraft, expiresDays: e.target.value })}
                            placeholder="自定义天数（1-1095）"
                            aria-label="自定义授权有效天数"
                            className="h-7 w-36 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                          />
                        </div>
                      )}
                      <input
                        type="text"
                        value={reviewDraft.reason}
                        onChange={(e) => setReviewDraft({ ...reviewDraft, reason: e.target.value })}
                        placeholder={
                          reviewDraft.decision === "approve"
                            ? "审核备注（选填）"
                            : "请填写原因（至少 2 个字，将同步通知创作者）"
                        }
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={
                            busyId === `auth:${item.id}`
                            || (reviewDraft.decision !== "approve" && reviewDraft.reason.trim().length < 2)
                          }
                          onClick={() => void submitReview()}
                          className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {busyId === `auth:${item.id}` ? "提交中…" : "确认提交"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewDraft(null)}
                          className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                );
              })}
              {authHasMore && authCursor && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={authLoadingMore}
                    onClick={() => {
                      setError(null);
                      void loadAuths(authFilter, authQuery, { cursor: authCursor, append: true }).catch(e => {
                        setError(e instanceof Error ? e.message : "加载更多授权申请失败");
                      });
                    }}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {authLoadingMore ? "正在加载更多…" : "加载更多授权申请"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "creations" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              当前已加载 {creations.length} 篇关联作品
              {!creationQuery && settings ? `（全店共 ${settings.linked_creation_count} 篇）` : ""}
              {creationQuery ? ` · 检索词：「${creationQuery}」` : ""}
            </p>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setCreationQuery(creationQueryInput.trim());
              }}
            >
              <input
                type="search"
                value={creationQueryInput}
                onChange={(e) => setCreationQueryInput(e.target.value)}
                placeholder="检索作品标题、作者或商品…"
                aria-label="检索已关联作品"
                className="h-9 w-56 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 outline-none focus:border-slate-500"
              />
              <button
                type="submit"
                disabled={creationLoading}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                检索
              </button>
              {(creationQuery || creationQueryInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setCreationQueryInput("");
                    setCreationQuery("");
                  }}
                  className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-700 hover:bg-slate-50"
                >
                  重置
                </button>
              )}
            </form>
          </div>
          {creationLoading ? (
            <div role="status" className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              正在读取已关联本店商品的作品…
            </div>
          ) : creations.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {creationQuery ? `未找到匹配「${creationQuery}」的已关联作品。` : "当前暂无公开作品关联本店商品。"}
            </div>
          ) : (
            <>
              {creations.map((work) => (
                <div key={work.creation_id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{work.title}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {SOURCE_LABELS[work.link_source]}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        作者：{work.author_name} · 发布时间：{formatDate(work.published_at)}
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {work.store_products.map((prod) => (
                          <span
                            key={prod.id}
                            className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700"
                          >
                            {prod.name}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setUnlinkDraft({
                          creationId: work.creation_id,
                          title: work.title,
                          reason: "",
                        })
                      }
                      className="h-8 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      解除本店商品关联
                    </button>
                  </div>

                  {unlinkDraft && unlinkDraft.creationId === work.creation_id && (
                    <div className="mt-3 space-y-2.5 rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                      <p className="text-xs text-slate-700">
                        解除关联仅移除该作品中指向本店的商品卡片，不会删除作者的作品正文，且系统会自动通知作者。
                      </p>
                      <input
                        type="text"
                        value={unlinkDraft.reason}
                        onChange={(e) => setUnlinkDraft({ ...unlinkDraft, reason: e.target.value })}
                        placeholder="请填写解除关联原因（至少 2 个字，如：商品信息描述不符 / 合作授权已到期）"
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busyId === `unlink:${work.creation_id}` || unlinkDraft.reason.trim().length < 2}
                          onClick={() => void submitUnlink()}
                          className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          {busyId === `unlink:${work.creation_id}` ? "处理中…" : "确认解除关联"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setUnlinkDraft(null)}
                          className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {creationHasMore && creationCursor && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={creationLoadingMore}
                    onClick={() => {
                      setError(null);
                      void loadCreations(creationQuery, { cursor: creationCursor, append: true }).catch(e => {
                        setError(e instanceof Error ? e.message : "加载更多已关联作品失败");
                      });
                    }}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {creationLoadingMore ? "正在加载更多…" : "加载更多关联作品"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
