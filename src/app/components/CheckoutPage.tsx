import { useEffect, useState } from "react";
import { Check, ChevronLeft, CircleCheckBig, ShieldCheck, Truck } from "lucide-react";
import type { ProductVariant } from "../features/catalog/types";
import type { ApiAddress } from "../features/addresses/types";
import type { DisplayOrder } from "../utils/commerce";
import { CheckoutAddressPicker } from "./CheckoutAddressPicker";

const ACTION_GRADIENT = "linear-gradient(135deg,#090909 0%,#242424 100%)";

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
  selectedVariant?: ProductVariant;
};

export type CheckoutPagePayload = {
  items: CheckoutProductItem[];
  source?: string;
};

export function CheckoutPage({ payload, fallbackItem, addresses, onBack, onDone, onCustomize, onCreateAddress }: {
  payload: CheckoutPagePayload;
  fallbackItem: CheckoutProductItem;
  addresses: ApiAddress[];
  onBack: () => void;
  onDone: (order: DisplayOrder, addressId: string, paymentMethod: "wechat" | "alipay", idempotencyKey: string) => Promise<boolean>;
  onCustomize: (item: CheckoutProductItem) => void;
  onCreateAddress: (input: Omit<ApiAddress, "id">) => Promise<ApiAddress>;
}) {
  const items = payload.items.length ? payload.items : [fallbackItem];
  const primary = items[0];
  const [addressId, setAddressId] = useState<string | null>(() => addresses.find(address => address.is_default)?.id ?? addresses[0]?.id ?? null);
  const [paymentMethod, setPaymentMethod] = useState<"wechat" | "alipay">("wechat");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!addressId || !addresses.some(address => address.id === addressId)) {
      setAddressId(addresses.find(address => address.is_default)?.id ?? addresses[0]?.id ?? null);
    }
  }, [addressId, addresses]);

  const totalQuantity = items.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const productTotal = items.reduce((sum, item) => sum + (Number(item.price.replace(/[^\d.]/g, "")) || 0) * (item.quantity ?? 1), 0);
  const displayProductTotal = `¥${productTotal.toLocaleString("zh-CN")}`;
  const orderTitle = items.length > 1 ? `${primary.title} 等 ${totalQuantity} 件` : totalQuantity > 1 ? `${primary.title} · ${totalQuantity} 件` : primary.title;
  const order: DisplayOrder = {
    id: `#${Date.now().toString().slice(-10)}`,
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
      const unitPrice = Number(item.price.replace(/[^\d.]/g, "")) || 0;
      return {
        id: item.cartLineId ?? `local-${item.id}-${index}`,
        productId: item.id,
        variantId: item.selectedVariant?.id,
        name: item.title,
        image: item.img,
        sku: item.selectedVariant?.sku || undefined,
        variant: item.selectedVariant?.name ?? item.size,
        quantity,
        unitPrice: item.price,
        lineTotal: `¥${(unitPrice * quantity).toLocaleString("zh-CN")}`,
      };
    }),
  };

  const submitOrder = async () => {
    if (!acceptedTerms || submitting || !addressId) return;
    setSubmitting(true);
    const completed = await onDone(order, addressId, paymentMethod, idempotencyKey);
    if (!completed) setSubmitting(false);
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <div className="flex-shrink-0 border-b border-slate-200/70 bg-[#F7F8FB]/96 px-5 pb-3 pt-11 backdrop-blur-2xl">
        <button onClick={onBack} className="mb-2 flex items-center gap-1 text-[13px] font-bold text-slate-500">
          <ChevronLeft size={16} /> 返回
        </button>
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-[25px] font-extrabold text-slate-950">确认订单</h1>
            <p className="mt-1 text-[12px] leading-5 text-slate-500">确认商品、展示需求和配送信息</p>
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
          <div className="space-y-3">
            {items.map(item => (
              <div key={item.cartLineId ?? `${item.id}:${item.selectedVariant?.id || "base"}`} className="flex gap-3 rounded-[18px] bg-slate-50 p-2">
                <img src={item.img} alt={item.title} className="h-20 w-20 flex-shrink-0 rounded-[16px] object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-extrabold text-slate-950">{item.title}</p>
                  <p className="mt-1 truncate text-[11px] font-bold text-slate-500">
                    {item.selectedVariant ? `${item.selectedVariant.name} · ${Object.values(item.selectedVariant.attributes || {}).filter(Boolean).join(" / ") || "标准规格"}${item.selectedVariant.sku ? ` · SKU ${item.selectedVariant.sku}` : ""}` : `${item.type} · ${item.material}`}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[14px] font-extrabold text-slate-900">{item.price} <span className="text-[10px] text-slate-400">× {item.quantity ?? 1}</span></span>
                    <button onClick={() => onCustomize(item)} className="rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold text-[#0891B2] ring-1 ring-cyan-100">定制同款</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <CheckoutAddressPicker addresses={addresses} selectedId={addressId} onSelect={setAddressId} onCreate={onCreateAddress} />

        <section className="mb-3 rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="mb-3 flex items-center gap-2">
            <Truck size={16} className="text-teal-600" />
            <h2 className="text-[15px] font-extrabold text-slate-950">履约方式</h2>
          </div>
          <div className="flex h-11 items-center justify-between rounded-[16px] bg-teal-50 px-3 text-[12px] font-extrabold text-teal-700 ring-1 ring-teal-100">
            <span>标准制作 7-14 天</span><span>包邮</span>
          </div>
        </section>

        <section className="rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="mb-3 flex items-center gap-2">
            <ShieldCheck size={16} className="text-teal-600" />
            <h2 className="text-[15px] font-extrabold text-slate-950">订单确认</h2>
          </div>
          <div className="space-y-2 text-[12px]">
            {[["商品金额", displayProductTotal], ["定制服务", "已包含"], ["运费", "包邮"]].map(([label, value]) => (
              <div key={label} className="flex justify-between"><span className="text-slate-500">{label}</span><span className="font-extrabold text-slate-900">{value}</span></div>
            ))}
          </div>
          <div className="mt-4 border-t border-slate-100 pt-3">
            <p className="mb-2 text-[12px] font-extrabold text-slate-700">支付方式（订单提交后使用）</p>
            <div className="grid grid-cols-2 gap-2">
              {([["wechat", "微信支付"], ["alipay", "支付宝"]] as const).map(([id, label]) => (
                <button key={id} onClick={() => setPaymentMethod(id)} aria-pressed={paymentMethod === id} className={`flex h-10 items-center justify-center gap-1.5 rounded-[14px] text-[12px] font-extrabold ring-1 ${paymentMethod === id ? "bg-teal-50 text-teal-700 ring-teal-100" : "bg-slate-50 text-slate-500 ring-slate-100"}`}>
                  {paymentMethod === id && <CircleCheckBig size={14} />}{label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div className="flex-shrink-0 border-t border-slate-200 bg-white/95 px-5 pb-5 pt-3 backdrop-blur-xl">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[12px] font-bold text-slate-500">合计</span>
          <span className="text-[22px] font-extrabold text-slate-950">{displayProductTotal}</span>
        </div>
        <button onClick={() => setAcceptedTerms(value => !value)} className="mb-3 flex w-full items-center gap-2 text-left text-[11px] font-bold text-slate-500" aria-pressed={acceptedTerms}>
          <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[7px] ring-1 ${acceptedTerms ? "bg-teal-500 text-white ring-teal-500" : "bg-white text-transparent ring-slate-300"}`}><Check size={12} strokeWidth={3} /></span>
          <span>我已确认定制规格、制作周期与售后说明</span>
        </button>
        <button onClick={submitOrder} disabled={!acceptedTerms || submitting || !addressId} className="flex h-12 w-full items-center justify-center gap-2 rounded-[18px] text-[14px] font-extrabold text-white shadow-[0_14px_28px_rgba(14,165,233,0.22)] transition-opacity disabled:cursor-not-allowed disabled:opacity-45" style={{background:ACTION_GRADIENT}}>
          <CircleCheckBig size={16} />
          {submitting ? "正在创建订单..." : !addressId ? "请先添加收货地址" : "提交订单"}
        </button>
      </div>
    </div>
  );
}
