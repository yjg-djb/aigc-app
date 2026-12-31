import { useEffect, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import { apiRequest } from "../../services/httpClient";
import { platformRoleLabel } from "./managementLabels";
import { useManagementPage } from "./useManagementPage";
import { UserRoleEditor } from "./UserRoleEditor";

type Domain = "store" | "platform";

interface Account {
  id: string;
  display_name: string;
  identity_subject: string;
  status: "active" | "suspended";
  version: number;
  store_id: string | null;
  store_name: string | null;
  roles: { role: string; status: string }[];
}

const control = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const primaryControl = "inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40";
const inputClass = "h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white";

export function ManagementAccounts({ domain, canManage }: { domain: Domain; canManage: boolean }) {
  const path = `/api/admin/management-accounts?domain=${domain}`;
  const { page, error, busy, refresh, more } = useManagementPage<Account>(path);
  const [create, setCreate] = useState(false);

  return (
    <section data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="max-w-3xl text-xs leading-5 text-slate-600">
          {domain === "store"
            ? "店铺管理员使用独立账号登录，仅能管理明确绑定的店铺。APP 用户和店铺所有者不会自动获得后台权限。"
            : "平台管理员使用独立账号登录，完成双重验证后按岗位授权操作。APP 用户和店铺管理员不能通过角色升级进入平台后台。"}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={control} onClick={refresh}>
            <RefreshCw size={13} aria-hidden="true" />
            刷新账号
          </button>
          {canManage && (
            <button type="button" className={primaryControl} onClick={() => setCreate(v => !v)}>
              <Plus size={14} aria-hidden="true" />
              {create ? "收起登记" : "登记管理账号"}
            </button>
          )}
        </div>
      </div>

      {create && canManage && (
        <Register
          domain={domain}
          onSaved={() => {
            setCreate(false);
            refresh();
          }}
        />
      )}

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {!page && !error ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取管理账号…</p>
      ) : page?.items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">尚未登记此类管理账号。</div>
      ) : (
        <div className="space-y-4">
          {page?.items.map(account => (
            <AccountCard key={`${account.id}:${account.version}`} account={account} domain={domain} canManage={canManage} onSaved={refresh} />
          ))}
        </div>
      )}

      {page?.next_cursor && (
        <div className="text-center">
          <button type="button" className={control} disabled={busy} onClick={() => void more()}>加载更多账号</button>
        </div>
      )}
    </section>
  );
}

function Register({ domain, onSaved }: { domain: Domain; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    if (domain !== "store") return;
    let active = true;
    void apiRequest<{ items: { id: string; name: string }[] }>("/api/admin/store-applications?status=active&limit=50")
      .then(result => { if (active && Array.isArray(result.items)) setStores(result.items); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [domain]);

  const submit = async (form: FormData) => {
    setBusy(true);
    setError("");
    const values = Object.fromEntries(form.entries());
    const body = { ...values, domain };
    const signature = JSON.stringify(body);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      await apiRequest("/api/admin/management-accounts", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ ...body, idempotency_key: key }),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "登记失败");
    } finally {
      setBusy(false);
    }
  };

  const fields = [
    ["display_name", "管理账号名称", 40],
    ["subject", "独立身份账号编号（Subject）", 255],
    ...(domain === "store" ? [["store_id", "绑定店铺 ID", 36] as const] : []),
    ["reason", "登记原因", 500],
  ] as const;

  return (
    <form
      className="max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      onSubmit={e => {
        e.preventDefault();
        void submit(new FormData(e.currentTarget));
      }}
    >
      <div className="flex items-center gap-1.5">
        <h3 className="text-base font-bold text-slate-900">登记{domain === "store" ? "店铺" : "平台"}账号</h3>
        <InfoTip
          label="管理账号登记说明"
          text="请先在独立登录系统中创建对应管理员账号，再在此录入该账号的身份编号（Subject）。此处不创建密码，也不会将已有 APP 用户转换成管理账号。"
        />
      </div>
      <p className="mt-1.5 text-xs leading-5 text-slate-500">
        登记后即可按岗位授权使用对应后台。
      </p>
      {error && <p role="alert" className="my-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      <fieldset disabled={busy} className="mt-4 space-y-3.5">
        {fields.map(([name, label, max]) => (
          <label key={name} className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
            {label}
            <input
              name={String(name)}
              list={name === "store_id" && stores.length > 0 ? "management-account-store-list" : undefined}
              required
              maxLength={Number(max)}
              className={inputClass}
            />
            {name === "store_id" && stores.length > 0 && (
              <datalist id="management-account-store-list">
                {stores.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
              </datalist>
            )}
          </label>
        ))}
        <button type="submit" className={primaryControl}>{busy ? "正在登记…" : "保存账号登记"}</button>
      </fieldset>
    </form>
  );
}

function AccountCard({ account, domain, canManage, onSaved }: { account: Account; domain: Domain; canManage: boolean; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  const save = async () => {
    const body = { status: account.status === "active" ? "suspended" : "active", expected_version: account.version, reason };
    const signature = JSON.stringify(body);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/admin/management-accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ ...body, idempotency_key: key }),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "账号操作失败");
    } finally {
      setBusy(false);
    }
  };

  const activeRoles = account.roles.filter(r => r.status === "active");

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">{account.display_name}</h3>
          <p className="mt-1 break-all font-mono text-xs text-slate-500">
            账号编号：{account.id} · 登录标识：{account.identity_subject}
          </p>
        </div>
        <span className={`rounded-md border px-2.5 py-0.5 text-xs font-semibold ${account.status === "active" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-600"}`}>
          {account.status === "active" ? "启用" : "已停用"}
        </span>
      </div>

      <div className="mt-3 text-sm text-slate-700">
        {domain === "store" ? (
          <p className="break-all">绑定店铺：<strong className="text-slate-900">{account.store_name || account.store_id}</strong></p>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500">平台岗位：</span>
            {activeRoles.length > 0 ? (
              activeRoles.map(r => (
                <span key={r.role} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700">
                  {platformRoleLabel(r.role)}
                </span>
              ))
            ) : (
              <span className="text-xs text-slate-400">尚未授权</span>
            )}
          </div>
        )}
      </div>

      {canManage && (
        <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={e => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs font-semibold text-slate-700">
              账号状态变更原因
              <input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="至少 4 个字符，将记入操作日志" className={inputClass} />
            </label>
            <button
              type="submit"
              disabled={busy || reason.trim().length < 4}
              className={account.status === "active" ? "h-10 rounded-lg border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40" : primaryControl}
            >
              {account.status === "active" ? "停用账号" : "恢复账号"}
            </button>
          </form>
          {domain === "platform" && <UserRoleEditor id={account.id} onChanged={async () => onSaved()} />}
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
    </article>
  );
}

