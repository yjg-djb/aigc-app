import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, CircleCheckBig, LoaderCircle, RefreshCw, ShieldCheck, TriangleAlert, Truck } from "lucide-react";
import { preflightCheckout, type ApiAddress, type CheckoutPreflight, type ProductVariant } from "../services/api";
import type { DisplayOrder } from "../utils/commerce";
import { checkoutPreflightLineKey } from "../domain/checkoutSubmission";
import { describeApiError } from "../services/api/errors";
import { CheckoutAddressPicker } from "./CheckoutAddressPicker";
import { ACTION_GRADIENT } from "../styles/tokens";

export type CheckoutProductItem = {
  id: number;
  title: string;
  type: string;
  material: string;
  size: string;
  price: string;
  img: string;
  quantity?: number;
  cartLineId?: string;
  remoteId?: string;
  selectedVariant?: ProductVariant;
};

export type CheckoutPagePayload = {
  items: CheckoutProductItem[];
  source?: string;
};

export function CheckoutPage({ payload, fallbackItem, addresses, onBack, onDone, onCustomize, onCreateAddress, onDeleteAddress, onUpdateAddress }: {
  payload: CheckoutPagePayload;
  fallbackItem: CheckoutProductItem;
  addresses: ApiAddress[];
  onBack: () => void;
  onDone: (order: DisplayOrder, addressId: string, paymentMethod: "wechat" | "alipay", idempotencyKey: string, preflight: CheckoutPreflight | null) => Promise<boolean>;
  onCustomize: (item: CheckoutProductItem) => void;
  onCreateAddress: (input: Omit<ApiAddress, "id">) => Promise<ApiAddress>;
  onDeleteAddress: (addressId: string) => Promise<void>;
  onUpdateAddress: (addressId: string, input: Omit<ApiAddress, "id">) => Promise<ApiAddress>;
}) {
  const items = useMemo(
    () => payload.items.length ? payload.items : [fallbackItem],
    [fallbackItem, payload.items],
  );
  const primary = items[0];
  const checkoutIdentity = items.map(item => checkoutPreflightLineKey(item)).join("|");
  const serverPreflightRequired = items.length > 0 && items.every(item => Boolean(item.remoteId));
  const [addressId, setAddressId] = useState<string | null>(() => addresses.find(address => address.is_default)?.id ?? addresses[0]?.id ?? null);
  const [paymentMethod, setPaymentMethod] = useState<"wechat" | "alipay">("wechat");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [preflight, setPreflight] = useState<CheckoutPreflight | null>(null);
  const [preflightState, setPreflightState] = useState<"idle" | "loading" | "ready" | "error">(() => serverPreflightRequired ? "loading" : "idle");
  const [preflightError, setPreflightError] = useState("");
  const [preflightRevision, setPreflightRevision] = useState(0);
  const [orderId] = useState(() => `#${Date.now().toString().slice(-10)}`);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const selectedAddressId = addressId && addresses.some(address => address.id === addressId)
    ? addressId
    : addresses.find(address => address.is_default)?.id ?? addresses[0]?.id ?? null;

  useEffect(() => {
    if (!serverPreflightRequired) return;
    let active = true;
    void preflightCheckout(items.map(item => ({
      line_key:checkoutPreflightLineKey(item),
      product_id:item.remoteId as string,
      variant_id:item.selectedVariant?.id,
      quantity:item.quantity ?? 1,
    }))).then(result => {
      if (!active) return;
      setPreflight(result);
      setPreflightState("ready");
      setAcceptedTerms(false);
    }).catch(caught => {
      if (!active) return;
      setPreflight(null);
      setPreflightState("error");
      setPreflightError(describeApiError(caught, "暂时无法核验价格和库存").message);
    });
    return () => { active = false; };
  }, [checkoutIdentity, items, preflightRevision, serverPreflightRequired]);

  const retryPreflight = () => {
    setPreflight(null);
    setPreflightError("");
    setPreflightState("loading");
    setAcceptedTerms(false);
    setPreflightRevision(value => value + 1);
  };

  const checkedLines = useMemo(() => new Map(
    (preflight?.lines || []).map(line => [line.line_key, line]),
  ), [preflight]);

  const totalQuantity = items.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const localProductTotal = items.reduce((sum, item) => sum + (Number(item.price.replace(/[^\d.]/g, "")) || 0) * (item.quantity ?? 1), 0);
  const productTotal = preflight?.ready ? Number(preflight.subtotal) : localProductTotal;
  const displayProductTotal = `¥${productTotal.toLocaleString("zh-CN")}`;
  const displayOrderTotal = `¥${Number(preflight?.ready ? preflight.total : productTotal).toLocaleString("zh-CN")}`;
  const preflightBlocked = serverPreflightRequired && (preflightState !== "ready" || !preflight?.ready);
  const submitDisabledReason = !selectedAddressId
    ? "请先添加收货地址"
    : preflightState === "loading"
      ? "正在核验商品"
      : preflightBlocked
        ? "请先处理异常商品"
        : !acceptedTerms
          ? "请先确认定制规格、制作周期与售后说明"
          : submitting ? "订单正在创建，请勿重复提交" : "";
  const priceChanged = Boolean(preflight?.ready && Math.abs(Number(preflight.subtotal) - localProductTotal) >= 0.01);
  const readyLines = preflight?.lines.filter(line => line.status === "ready") ?? [];
  const deliveryMin = readyLines.length ? Math.min(...readyLines.map(line => Number(line.delivery_min_days || 0))) : 7;
  const deliveryMax = readyLines.length ? Math.max(...readyLines.map(line => Number(line.delivery_max_days || 0))) : 14;
  const shippingLabel = preflight?.ready
    ? Number(preflight.shipping_fee) > 0 ? `运费 ¥${Number(preflight.shipping_fee).toLocaleString("zh-CN")}` : "包邮"
    : "待核验";
  const orderTitle = items.length > 1 ? `${primary.title} 等 ${totalQuantity} 件` : totalQuantity > 1 ? `${primary.title} · ${totalQuantity} 件` : primary.title;
  const order: DisplayOrder = {
    id: orderId,
    title: orderTitle,
    status: "待支付",
    step: 0,
    date: new Date().toLocaleDateString("zh-CN"),
    delivery: "支付后预计 7-14 个工作日内发货",
    price: displayProductTotal,
    material: items.length > 1 ? "多件商品" : primary.material,
    size: items.length > 1 ? `${totalQuantity} 件` : primary.size,
    tracking: "待生成",
    itemIds: items.map(item => item.id),
    img: primary.img,
    lines: items.map((item, index) => {
      const quantity = item.quantity ?? 1;
      const checkedLine = checkedLines.get(checkoutPreflightLineKey(item));
      const unitPrice = Number(checkedLine?.unit_price ?? item.price.replace(/[^\d.]/g, "")) || 0;
      return {
        id: item.cartLineId ?? `local-${item.id}-${index}`,
        productId: item.id,
        variantId: item.selectedVariant?.id,
        name: item.title,
        image: item.img,
        sku: item.selectedVariant?.sku || undefined,
        variant: item.selectedVariant?.name ?? item.size,
        quantity,
        unitPrice: `¥${unitPrice.toLocaleString("zh-CN")}`,
        lineTotal: `¥${(unitPrice * quantity).toLocaleString("zh-CN")}`,
      };
    }),
  };

  const submitOrder = async () => {
    if (!acceptedTerms || submitting || !selectedAddressId || preflightBlocked) return;
    setSubmitting(true);
    const completed = await onDone(order, selectedAddressId, paymentMethod, idempotencyKey, preflight);
    if (!completed) setSubmitting(false);
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[#F7F8FB]" data-testid="checkout-page">
      <div className="app-safe-top flex-shrink-0 border-b border-slate-200/70 bg-[#F7F8FB]/96 px-5 pb-3 backdrop-blur-2xl">
        <button type="button" onClick={onBack} className="mb-2 flex items-center gap-1 text-[13px] font-bold text-slate-600">
          <ChevronLeft size={16} /> 返回
        </button>
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-[25px] font-extrabold text-slate-950">确认订单</h1>
            <p className="mt-1 text-[12px] leading-5 text-slate-600">确认商品、展示需求和配送信息</p>
          </div>
          <div className="rounded-full bg-white px-3 py-1.5 text-[11px] font-extrabold text-teal-600 shadow-sm ring-1 ring-slate-200">{totalQuantity} 件</div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-hide">
        <section className="mb-3 rounded-[24px] bg-white p-3 shadow-[0_12px_32px_rgba(15,23,42,0.08)] ring-1 ring-slate-100">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-extrabold text-slate-950">商品清单</h2>
            <span className="text-[12px] font-extrabold text-teal-600">{displayProductTotal}</span>
          </div>
          {serverPreflightRequired && (
            <div
              role="status"
              aria-live="polite"
              aria-busy={preflightState === "loading"}
              className={`mb-3 rounded-[16px] px-3 py-2.5 ${preflightState === "ready" && preflight?.ready ? "bg-emerald-50 text-emerald-800" : preflightState === "loading" ? "bg-slate-50 text-slate-600" : "bg-amber-50 text-amber-800"}`}
              data-testid="checkout-preflight-status"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2 text-[11px] font-extrabold">
                  {preflightState === "loading" ? <LoaderCircle size={14} className="animate-spin" /> : preflightState === "ready" && preflight?.ready ? <CircleCheckBig size={14} /> : <TriangleAlert size={14} />}
                  <span>{preflightState === "loading" ? "正在核验价格、库存与商家资质" : preflightState === "ready" && preflight?.ready ? "价格与库存已由服务端核验" : preflightError || "部分商品需要重新确认"}</span>
                </div>
                {preflightState !== "loading" && (!preflight?.ready || preflightState === "error") && (
                  <button type="button" onClick={retryPreflight} className="flex flex-shrink-0 items-center gap-1 text-[10px] font-extrabold"><RefreshCw size={12} />重试</button>
                )}
              </div>
              {priceChanged && <p className="mt-1 text-[10px] font-bold">价格已按最新商品信息更新，请重新勾选确认。</p>}
            </div>
          )}
          <div className="space-y-3">
            {items.map(item => {
              const checkedLine = checkedLines.get(checkoutPreflightLineKey(item));
              const checkedPrice = checkedLine?.unit_price == null ? item.price : `¥${Number(checkedLine.unit_price).toLocaleString("zh-CN")}`;
              return (
              <div key={item.cartLineId ?? `${item.id}:${item.selectedVariant?.id || "base"}`} className={`flex gap-3 rounded-[18px] p-2 ${checkedLine?.status === "blocked" ? "bg-amber-50" : "bg-slate-50"}`}>
                <img src={item.img} alt={item.title} className="h-20 w-20 flex-shrink-0 rounded-[16px] object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[14px] font-extrabold text-slate-950">{item.title}</p>
                    {checkedLine && <span className={`flex-shrink-0 text-[9px] font-extrabold ${checkedLine.status === "ready" ? "text-emerald-700" : "text-amber-700"}`}>{checkedLine.status === "ready" ? "已核验" : "需处理"}</span>}
                  </div>
                  <p className="mt-1 truncate text-[11px] font-bold text-slate-500">
                    {item.selectedVariant ? `${item.selectedVariant.name} · ${Object.values(item.selectedVariant.attributes || {}).filter(Boolean).join(" / ") || "标准规格"}${item.selectedVariant.sku ? ` · SKU ${item.selectedVariant.sku}` : ""}` : `${item.type} · ${item.material}`}
                  </p>
                  {checkedLine?.message && <p className="mt-1 text-[10px] font-bold text-amber-700">{checkedLine.message}</p>}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[14px] font-extrabold text-slate-900">{checkedPrice} <span className="text-[10px] text-slate-600">× {item.quantity ?? 1}</span></span>
                    <button type="button" onClick={() => onCustomize(item)} className="rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold text-[#0891B2] ring-1 ring-cyan-100">定制同款</button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </section>

        <CheckoutAddressPicker
          addresses={addresses}
          selectedId={selectedAddressId}
          onSelect={setAddressId}
          onCreate={onCreateAddress}
          onDelete={onDeleteAddress}
          onUpdate={onUpdateAddress}
        />

        <section className="mb-3 rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="mb-3 flex items-center gap-2">
            <Truck size={16} className="text-teal-600" />
            <h2 className="text-[15px] font-extrabold text-slate-950">履约方式</h2>
          </div>
          <div className="flex h-11 items-center justify-between rounded-[16px] bg-teal-50 px-3 text-[12px] font-extrabold text-teal-700 ring-1 ring-teal-100">
            <span>{preflight?.ready ? `预计 ${deliveryMin}-${deliveryMax} 天` : "履约时效待核验"}</span><span>{shippingLabel}</span>
          </div>
          {readyLines[0]?.after_sales_summary && <p className="mt-2 text-[10px] font-bold leading-4 text-slate-500">售后：{readyLines[0].after_sales_summary}</p>}
        </section>

        <section className="rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="mb-3 flex items-center gap-2">
            <ShieldCheck size={16} className="text-teal-600" />
            <h2 className="text-[15px] font-extrabold text-slate-950">订单确认</h2>
          </div>
          <div className="space-y-2 text-[12px]">
            {[["商品金额", displayProductTotal], ["优惠 / 发票", "接口已预留，当前未启用"], ["运费", shippingLabel]].map(([label, value]) => (
              <div key={label} className="flex justify-between"><span className="text-slate-500">{label}</span><span className="font-extrabold text-slate-900">{value}</span></div>
            ))}
          </div>
          <div className="mt-4 border-t border-slate-100 pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[12px] font-extrabold text-slate-700">支付偏好</p>
              <span className="text-[9px] font-extrabold text-amber-600">支付渠道尚未联调</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {([["wechat", "微信支付"], ["alipay", "支付宝"]] as const).map(([id, label]) => (
                <button type="button" key={id} onClick={() => setPaymentMethod(id)} aria-pressed={paymentMethod === id} className={`flex h-10 items-center justify-center gap-1.5 rounded-[14px] text-[12px] font-extrabold ring-1 ${paymentMethod === id ? "bg-teal-50 text-teal-700 ring-teal-100" : "bg-slate-50 text-slate-500 ring-slate-100"}`}>
                  {paymentMethod === id && <CircleCheckBig size={14} />}{label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div className="app-safe-scroll-bottom flex-shrink-0 border-t border-slate-200 bg-white/95 px-5 pt-3 backdrop-blur-xl">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[12px] font-bold text-slate-500">合计</span>
          <span className="text-[22px] font-extrabold text-slate-950">{displayOrderTotal}</span>
        </div>
        <button type="button" onClick={() => setAcceptedTerms(value => !value)} className="mb-3 flex w-full items-center gap-2 text-left text-[11px] font-bold text-slate-500" aria-pressed={acceptedTerms}>
          <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[7px] ring-1 ${acceptedTerms ? "bg-teal-500 text-white ring-teal-500" : "bg-white text-transparent ring-slate-300"}`}><Check size={12} strokeWidth={3} /></span>
          <span>我已确认定制规格、制作周期与售后说明</span>
        </button>
        <button
          type="button"
          onClick={submitOrder}
          disabled={Boolean(submitDisabledReason)}
          aria-describedby={submitDisabledReason ? "checkout-submit-disabled-reason" : undefined}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-[18px] text-[14px] font-extrabold text-white shadow-[0_14px_28px_rgba(14,165,233,0.22)] transition-opacity disabled:cursor-not-allowed disabled:opacity-45"
          style={{background:ACTION_GRADIENT}}
        >
          <CircleCheckBig size={16} />
          {submitting ? "正在创建订单..." : !selectedAddressId ? "请先添加收货地址" : preflightState === "loading" ? "正在核验商品" : preflightBlocked ? "请先处理异常商品" : "提交订单"}
        </button>
        {submitDisabledReason && (
          <p id="checkout-submit-disabled-reason" className="sr-only">
            {submitDisabledReason}
          </p>
        )}
      </div>
    </div>
  );
}
