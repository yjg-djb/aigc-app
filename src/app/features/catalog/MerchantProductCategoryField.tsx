import { useEffect, useMemo } from "react";

import { useProductCategories } from "./useProductCategories";

export function MerchantProductCategoryField({
  categoryId,
  categoryName,
  disabled = false,
  onChange,
  onAuthorityChange,
}: {
  categoryId: string | null;
  categoryName: string;
  disabled?: boolean;
  onChange: (selection: { categoryId: string; categoryName: string }) => void;
  onAuthorityChange: (ready: boolean) => void;
}) {
  const categories = useProductCategories();
  const selected = useMemo(
    () => categories.items.find(item => item.id === categoryId) || null,
    [categories.items, categoryId],
  );
  useEffect(() => onAuthorityChange(Boolean(selected)), [onAuthorityChange, selected]);

  if (categories.loading) {
    return (
      <div role="status" aria-live="polite" className="col-span-2 flex min-h-10 items-center rounded-lg bg-slate-50 px-3 text-[12px] font-medium text-slate-500">
        正在读取平台商品分类
      </div>
    );
  }
  if (categories.error) {
    return (
      <div role="alert" className="col-span-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-[12px] font-medium text-rose-700">
        <p>{categories.error}</p>
        <button type="button" onClick={() => void categories.retry()} className="mt-2 h-9 rounded-lg border border-rose-200 bg-white px-4 font-semibold">
          重试读取商品分类
        </button>
      </div>
    );
  }

  return (
    <div className="col-span-2 space-y-2">
      <label htmlFor="merchant-product-category" className="block text-[13px] font-medium text-slate-700">
        平台商品分类 *
      </label>
      <select
        id="merchant-product-category"
        value={categoryId || ""}
        disabled={disabled}
        onChange={event => {
          const category = categories.items.find(item => item.id === event.target.value);
          if (category) onChange({ categoryId: category.id, categoryName: category.name });
        }}
        className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 disabled:opacity-50"
      >
        <option value="">请选择平台分类</option>
        {categoryId && !selected && <option value={categoryId} disabled>{categoryName || "原分类"}（待重新核对）</option>}
        {categories.items.map(category => (
          <option key={category.id} value={category.id}>{category.name}</option>
        ))}
      </select>
      {categoryId && !selected && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
          当前绑定尚未出现在已加载分类中，请继续加载或重新选择后再提交审核。
        </p>
      )}
      {categories.continuationError ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
          <p>{categories.continuationError}</p>
          <button type="button" onClick={() => void categories.loadMore()} className="mt-2 h-9 rounded-lg border border-rose-200 bg-white px-4 font-semibold">
            重试加载更多分类
          </button>
        </div>
      ) : categories.hasMore ? (
        <button
          type="button"
          disabled={categories.loadingMore}
          onClick={() => void categories.loadMore()}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {categories.loadingMore ? "正在加载更多分类..." : "加载更多平台分类"}
        </button>
      ) : null}
    </div>
  );
}
