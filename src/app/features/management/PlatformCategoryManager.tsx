import { useCallback, useEffect, useState } from "react";
import { FolderTree, Loader2, Plus, RefreshCw, Search } from "lucide-react";
import { InfoTip } from "../../components/InfoTip";
import {
  createManagedCategory,
  listManagedCategories,
  updateManagedCategory,
  type CategoryChange,
  type CategoryManufacturingRequirements,
  type ManagedCategory,
} from "../admin/categoryApi";
import { ChipField } from "../merchant/ManufacturingFields";
import { CRAFT_PRESET_GROUPS, MANUFACTURING_PRESETS } from "../merchant/manufacturingPresets";
import { ApiRequestError } from "../../services/httpClient";
import { ManagementSplitView } from "./ManagementSplitView";

const input = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 disabled:bg-slate-50 disabled:text-slate-400";
const card = "rounded-xl border border-slate-200 bg-white";
const primary = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[13px] font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40";
const secondary = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const key = () => crypto.randomUUID();
const message = (error: unknown) => error instanceof Error ? error.message : "操作失败，请稍后重试";

const EMPTY_REQS: CategoryManufacturingRequirements = {
  allowed_processes: [],
  allowed_materials: [],
  required_limitations: [],
  required_quality_checks: [],
};

function normalizeReqs(value?: CategoryManufacturingRequirements | null): CategoryManufacturingRequirements {
  return {
    allowed_processes: [...(value?.allowed_processes ?? [])],
    allowed_materials: [...(value?.allowed_materials ?? [])],
    required_limitations: [...(value?.required_limitations ?? [])],
    required_quality_checks: [...(value?.required_quality_checks ?? [])],
  };
}

function hasAnyReqs(value: CategoryManufacturingRequirements): boolean {
  return (
    value.allowed_processes.length > 0
    || value.allowed_materials.length > 0
    || value.required_limitations.length > 0
    || value.required_quality_checks.length > 0
  );
}

function reqsEqual(a: CategoryManufacturingRequirements, b: CategoryManufacturingRequirements): boolean {
  return JSON.stringify(normalizeReqs(a)) === JSON.stringify(normalizeReqs(b));
}

function ReasonField({ value, onChange, id }: { value: string; onChange: (value: string) => void; id: string }) {
  const short = value.trim().length < 4;
  return (
    <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">
      操作说明 *
      <textarea
        aria-describedby={`${id}-hint`}
        value={value}
        onChange={event => onChange(event.target.value)}
        rows={2}
        className="w-full resize-none rounded-lg border border-slate-200 p-3 text-[14px] outline-none focus:border-slate-400"
      />
      <span id={`${id}-hint`} className={`text-[12px] ${short ? "text-amber-700" : "text-slate-500"}`}>
        {short ? "至少 4 个字，用于操作留痕" : "已填写操作说明"}
      </span>
    </label>
  );
}

function CategoryAiFallbackSection({
  value,
  onChange,
  canManage,
}: {
  value: CategoryManufacturingRequirements;
  onChange: (next: CategoryManufacturingRequirements) => void;
  canManage: boolean;
}) {
  return (
    <div className="space-y-3 border-t border-slate-100 pt-4">
      <div className="flex items-center gap-1.5">
        <h3 className="text-[13px] font-semibold text-slate-900">品类默认 AI 兜底能力</h3>
        <InfoTip
          label="品类默认 AI 兜底能力"
          text="当店铺尚未配置商品定制模板与店铺制造档案时，AI 创作将回退参考这里的默认工艺与材料，作为兜底约束。"
        />
      </div>
      {canManage ? (
        <div className="space-y-3">
          <ChipField
            label="默认支持工艺"
            hint="作为店铺未配置商品/店铺工艺时的 AI 兜底工艺"
            value={value.allowed_processes}
            onChange={allowed_processes => onChange({ ...value, allowed_processes })}
            presetGroups={CRAFT_PRESET_GROUPS}
            craftMode
          />
          <ChipField
            label="默认可用材料"
            hint="作为店铺未配置商品/店铺材料时的 AI 兜底材料"
            value={value.allowed_materials}
            onChange={allowed_materials => onChange({ ...value, allowed_materials })}
            presets={MANUFACTURING_PRESETS.materials}
          />
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
          <div>
            <p className="font-semibold text-slate-800">默认支持工艺</p>
            {value.allowed_processes.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {value.allowed_processes.map(proc => (
                  <span key={proc} className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800">
                    {proc}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-0.5 text-slate-400">未配置</p>
            )}
          </div>
          <div>
            <p className="font-semibold text-slate-800">默认可用材料</p>
            {value.allowed_materials.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {value.allowed_materials.map(mat => (
                  <span key={mat} className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    {mat}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-0.5 text-slate-400">未配置</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Platform product categories (desktop console). Changes are audited server-side and need platform.catalog.manage. */
export function PlatformCategoryManager({ canManage }: { canManage: boolean }) {
  const [items, setItems] = useState<ManagedCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ kind: "status" | "error"; message: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [draft, setDraft] = useState({ name: "", sort_order: "0", allows_products: true, manufacturing_requirements: EMPTY_REQS, reason: "" });
  const [edit, setEdit] = useState({ name: "", sort_order: "0", allows_products: true, status: "active" as "active" | "disabled", manufacturing_requirements: EMPTY_REQS, reason: "" });
  const [pendingHide, setPendingHide] = useState<number | null>(null);
  const selected = items.find(item => item.id === selectedId) ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems(await listManagedCategories());
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = (item: ManagedCategory) => {
    setCreating(false);
    setSelectedId(item.id);
    setPendingHide(null);
    setNotice(null);
    setEdit({
      name: item.name,
      sort_order: String(item.sort_order),
      allows_products: item.allows_products,
      status: item.status,
      manufacturing_requirements: normalizeReqs(item.manufacturing_requirements),
      reason: "",
    });
  };
  const replace = (next: ManagedCategory) => setItems(current => (current.some(item => item.id === next.id) ? current.map(item => (item.id === next.id ? next : item)) : [...current, next]));

  const create = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const reqs = normalizeReqs(draft.manufacturing_requirements);
      const created = await createManagedCategory(
        {
          name: draft.name,
          allows_products: draft.allows_products,
          sort_order: Number(draft.sort_order) || 0,
          ...(hasAnyReqs(reqs) ? { manufacturing_requirements: reqs } : {}),
          reason: draft.reason,
        },
        key(),
      );
      replace(created);
      setDraft({ name: "", sort_order: "0", allows_products: true, manufacturing_requirements: EMPTY_REQS, reason: "" });
      setCreating(false);
      setSelectedId(created.id);
      setEdit({
        name: created.name,
        sort_order: String(created.sort_order),
        allows_products: created.allows_products,
        status: created.status,
        manufacturing_requirements: normalizeReqs(created.manufacturing_requirements),
        reason: "",
      });
      setNotice({ kind: "status", message: `已新增分类“${created.name}”，店铺即可选择` });
    } catch (cause) {
      setNotice({ kind: "error", message: message(cause) });
    } finally {
      setBusy(false);
    }
  };

  const save = async (confirmHide: boolean) => {
    if (!selected) return;
    const currentReqs = normalizeReqs(selected.manufacturing_requirements);
    const nextReqs = normalizeReqs(edit.manufacturing_requirements);
    const reqsChanged = !reqsEqual(currentReqs, nextReqs);
    const change: CategoryChange = {
      ...(edit.name.trim() !== selected.name ? { name: edit.name } : {}),
      ...(Number(edit.sort_order) !== selected.sort_order ? { sort_order: Number(edit.sort_order) || 0 } : {}),
      ...(edit.allows_products !== selected.allows_products ? { allows_products: edit.allows_products } : {}),
      ...(edit.status !== selected.status ? { status: edit.status } : {}),
      ...(reqsChanged ? { manufacturing_requirements: nextReqs } : {}),
      reason: edit.reason,
      ...(confirmHide ? { confirm_hides_live_products: true } : {}),
    };
    if (Object.keys(change).length <= (confirmHide ? 2 : 1)) {
      setNotice({ kind: "error", message: "没有需要保存的修改" });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const updated = await updateManagedCategory(selected, change, key());
      replace(updated);
      setPendingHide(null);
      setEdit(value => ({
        ...value,
        manufacturing_requirements: normalizeReqs(updated.manufacturing_requirements),
        reason: "",
      }));
      setNotice({ kind: "status", message: "分类已保存" });
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.code === "CATEGORY_HIDES_LIVE_PRODUCTS") setPendingHide(selected.live_product_count);
      else setNotice({ kind: "error", message: message(cause) });
      if (cause instanceof ApiRequestError && cause.code === "CATEGORY_STATE_CONFLICT") void load();
    } finally {
      setBusy(false);
    }
  };

  const keyword = filterText.trim().toLowerCase();
  const visibleItems = items.filter(item => {
    if (statusFilter !== "all" && item.status !== statusFilter) return false;
    if (keyword && !item.name.toLowerCase().includes(keyword)) return false;
    return true;
  });

  const list = (
    <div data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div role="group" aria-label="分类状态筛选" className="inline-flex gap-1 rounded-lg bg-slate-100 p-1">
            {([
              ["all", "全部状态"],
              ["active", "仅启用"],
              ["disabled", "仅停用"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={statusFilter === value}
                onClick={() => setStatusFilter(value)}
                className={`h-8 rounded-md px-3 text-xs transition ${statusFilter === value ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="筛选分类名称"
              value={filterText}
              onChange={event => setFilterText(event.target.value)}
              placeholder="筛选分类名称…"
              className="h-8 w-44 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 text-xs outline-none focus:border-slate-500 focus:bg-white"
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={secondary} onClick={() => void load()}>
            <RefreshCw size={13} aria-hidden="true" />
            刷新
          </button>
          {canManage && (
            <button
              type="button"
              className={primary}
              onClick={() => {
                setCreating(true);
                setSelectedId(null);
                setNotice(null);
              }}
            >
              <Plus size={14} aria-hidden="true" />
              新增分类
            </button>
          )}
        </div>
      </div>

      <section aria-label="商品分类列表" aria-busy={loading} className={`${card} overflow-hidden`}>
        {loading ? (
          <div role="status" className="flex items-center justify-center gap-2 py-16 text-[14px] text-slate-500">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            正在读取分类
          </div>
        ) : error ? (
          <div role="alert" className="px-6 py-12 text-center">
            <p className="text-[14px] text-rose-700">{error}</p>
            <button type="button" onClick={() => void load()} className={`${primary} mt-4`}>重试</button>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <FolderTree size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" />
            <p className="text-[15px] font-semibold text-slate-700">{items.length === 0 ? "还没有商品分类" : "当前筛选下没有匹配分类"}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[14px]">
              <thead className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-500">
                <tr>
                  <th scope="col" className="px-5 py-3">分类名称</th>
                  <th scope="col" className="px-4 py-3">状态</th>
                  <th scope="col" className="px-4 py-3">挂商品</th>
                  <th scope="col" className="px-4 py-3 text-right">在售 / 全部商品</th>
                  <th scope="col" className="px-4 py-3 text-right">排序</th>
                  <th scope="col" className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.map(item => {
                  const fallbackCrafts = item.manufacturing_requirements?.allowed_processes ?? [];
                  return (
                    <tr key={item.id} aria-selected={item.id === selectedId} className={item.id === selectedId ? "bg-slate-900/[0.04]" : "hover:bg-slate-50/60"}>
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-900">{item.name}</p>
                        {fallbackCrafts.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            AI 兜底工艺：{fallbackCrafts.slice(0, 3).join("、")}{fallbackCrafts.length > 3 ? ` 等 ${fallbackCrafts.length} 项` : ""}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-md px-2.5 py-0.5 text-[12px] font-semibold ${item.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                          {item.status === "active" ? "启用" : "已停用"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{item.allows_products ? "允许" : "不允许"}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">{item.live_product_count} / {item.product_count}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600">{item.sort_order}</td>
                      <td className="px-5 py-3 text-right">
                        <button type="button" onClick={() => open(item)} className="h-8 rounded-md px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-100">
                          {canManage ? "编辑" : "查看"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="text-xs text-slate-500">店铺上架商品时只能选择“启用且允许挂商品”的分类；停用后，该分类下的商品不会在 APP 展示。</p>
    </div>
  );

  const createPanel = creating && canManage ? (
    <section className={`${card} space-y-4 p-5`}>
      <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">
        分类名称 *
        <input aria-label="新分类名称" maxLength={40} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} className={input} placeholder="例如：帽子" />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">
        排序（越小越靠前）
        <input type="number" value={draft.sort_order} onChange={event => setDraft({ ...draft, sort_order: event.target.value })} className={input} />
      </label>
      <label className="flex items-center gap-2 text-[14px] text-slate-700">
        <input type="checkbox" checked={draft.allows_products} onChange={event => setDraft({ ...draft, allows_products: event.target.checked })} />
        允许店铺在此分类上架商品
      </label>
      <CategoryAiFallbackSection
        value={draft.manufacturing_requirements}
        onChange={manufacturing_requirements => setDraft({ ...draft, manufacturing_requirements })}
        canManage
      />
      <ReasonField id="category-create-reason" value={draft.reason} onChange={reason => setDraft({ ...draft, reason })} />
      <button type="button" disabled={busy || !draft.name.trim() || draft.reason.trim().length < 4} onClick={() => void create()} className={`${primary} w-full`}>
        {busy ? "正在保存…" : "新增分类"}
      </button>
    </section>
  ) : null;

  const editPanel = selected ? (
    <section className={`${card} space-y-4 p-5`}>
      <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">
        分类名称
        <input aria-label="分类名称" maxLength={40} disabled={!canManage || selected.product_count > 0} value={edit.name} onChange={event => setEdit({ ...edit, name: event.target.value })} className={input} />
        {selected.product_count > 0 && <span className="text-[12px] text-slate-500">已有 {selected.product_count} 件商品使用，不能改名（改名会让这些商品从 APP 消失）</span>}
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">
        排序
        <input aria-label="分类排序" type="number" disabled={!canManage} value={edit.sort_order} onChange={event => setEdit({ ...edit, sort_order: event.target.value })} className={input} />
      </label>
      <label className="flex items-center gap-2 text-[14px] text-slate-700">
        <input type="checkbox" disabled={!canManage} checked={edit.allows_products} onChange={event => setEdit({ ...edit, allows_products: event.target.checked })} />
        允许店铺在此分类上架商品
      </label>
      <label className="flex items-center gap-2 text-[14px] text-slate-700">
        <input type="checkbox" disabled={!canManage} checked={edit.status === "active"} onChange={event => setEdit({ ...edit, status: event.target.checked ? "active" : "disabled" })} />
        启用此分类
      </label>
      <CategoryAiFallbackSection
        value={edit.manufacturing_requirements}
        onChange={manufacturing_requirements => setEdit({ ...edit, manufacturing_requirements })}
        canManage={canManage}
      />
      {canManage && <ReasonField id="category-edit-reason" value={edit.reason} onChange={reason => setEdit({ ...edit, reason })} />}
      {pendingHide !== null && (
        <div role="alert" className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-[14px] leading-6 text-amber-950">
          <p>保存后，该分类下 {pendingHide} 件在售商品会从 APP 下架（商品数据保留，重新启用后恢复展示）。</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void save(true)} className={primary}>确认并保存</button>
            <button type="button" onClick={() => setPendingHide(null)} className={secondary}>取消</button>
          </div>
        </div>
      )}
      {canManage && pendingHide === null && (
        <button type="button" disabled={busy || edit.reason.trim().length < 4} onClick={() => void save(false)} className={`${primary} w-full`}>
          {busy ? "正在保存…" : "保存修改"}
        </button>
      )}
    </section>
  ) : null;

  return (
    <ManagementSplitView
      list={list}
      detail={createPanel ?? editPanel}
      detailKey={creating ? "new" : selectedId}
      detailTitle={creating ? "新增分类" : "分类详情"}
      onCloseDetail={() => {
        setCreating(false);
        setSelectedId(null);
        setPendingHide(null);
      }}
      notice={notice}
    />
  );
}

