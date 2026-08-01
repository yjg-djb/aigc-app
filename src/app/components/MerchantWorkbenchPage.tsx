import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Boxes,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  Clock3,
  LayoutDashboard,
  Loader2,
  PackageSearch,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Store,
  TriangleAlert,
} from "lucide-react";

import type { StoreIdentityStatus } from "../domain/authSecurity";
import type { MerchantWorkbenchSection } from "../navigation/routes";
import {
  listMerchantOrders,
  listMerchantProducts,
  getStoreApplication,
  type ApiOrderFulfillment,
  type MarketApiProduct,
  type MerchantStore,
  type StoreApplication,
} from "../services/api";
import { ACTION_GRADIENT } from "../styles/tokens";
import { AsyncPageFallback } from "./AsyncPageFallback";

const MerchantOrderManagementPage = lazy(() => import("./MerchantOrderManagementPage").then(module => ({ default:module.MerchantOrderManagementPage })));
const MerchantSettlementPage = lazy(() => import("./MerchantSettlementPage").then(module => ({ default:module.MerchantSettlementPage })));
const MerchantStoreProfileEditor = lazy(() => import("./MerchantStoreProfileEditor").then(module => ({ default:module.MerchantStoreProfileEditor })));
const StoreApplicationPage = lazy(() => import("./StoreApplicationPage").then(module => ({ default:module.StoreApplicationPage })));
const StoreProductManagerPage = lazy(() => import("./StoreProductManagerPage").then(module => ({ default:module.StoreProductManagerPage })));

const DEMO_STORE: MerchantStore = {
  id:"demo-merchant-workbench",
  name:"IDO LAB 演示店",
  slug:"ido-lab-demo",
  store_type:"merchant",
  status:"active",
  description:"从标准试穿素材、可制造属性和透明履约信息出发，为消费者提供可确认、可追踪的个性化商品。",
  application:{
    entity_type:"company",
    entity_name:"IDO LAB 演示经营主体",
    contact_name:"店铺负责人",
    contact_phone:"13800000000",
    product_categories:["服装鞋帽", "箱包皮具", "礼物定制"],
    qualification_url:"https://example.com/ido-lab-license.pdf",
    fulfillment_note:"订单确认后进入生产与质检流程，预计 7 天内发货，并在订单详情同步物流信息。",
  },
};

type MerchantMetrics = {
  activeProducts: number;
  lowStock: number;
  pendingOrders: number;
  pendingReview: number;
  sevenDaySales: number;
  thirtyDaySales: number;
};

const EMPTY_METRICS: MerchantMetrics = {
  activeProducts:0,
  lowStock:0,
  pendingOrders:0,
  pendingReview:0,
  sevenDaySales:0,
  thirtyDaySales:0,
};

const DEMO_METRICS: MerchantMetrics = {
  activeProducts:18,
  lowStock:3,
  pendingOrders:6,
  pendingReview:2,
  sevenDaySales:12680,
  thirtyDaySales:48320,
};

const NAV_ITEMS: Array<{
  id: MerchantWorkbenchSection;
  label: string;
  shortLabel: string;
  Icon: typeof LayoutDashboard;
}> = [
  { id:"overview", label:"经营概览", shortLabel:"概览", Icon:LayoutDashboard },
  { id:"products", label:"商品管理", shortLabel:"商品", Icon:Boxes },
  { id:"orders", label:"订单履约", shortLabel:"订单", Icon:ClipboardList },
  { id:"finance", label:"结算对账", shortLabel:"结算", Icon:CircleDollarSign },
  { id:"store", label:"店铺管理", shortLabel:"店铺", Icon:Settings2 },
];

function currency(value: number) {
  return `¥${Math.round(value).toLocaleString("zh-CN")}`;
}

function metricsFrom(products: MarketApiProduct[], orders: ApiOrderFulfillment[]): MerchantMetrics {
  const now = Date.now();
  const salesSince = (days: number) => orders
    .filter(order => !["cancelled", "refunded"].includes(order.status))
    .filter(order => now - new Date(order.created_at).getTime() <= days * 86_400_000)
    .reduce((sum, order) => sum + Number(order.subtotal || 0), 0);
  return {
    activeProducts:products.filter(product => product.status === "active").length,
    pendingReview:products.filter(product => product.status === "pending_review").length,
    lowStock:products.filter(product => (
      product.product_variants?.some(variant => Number(variant.stock) <= Number(variant.low_stock_threshold ?? 5))
    )).length,
    pendingOrders:orders.filter(order => order.status === "paid" || order.status === "processing").length,
    sevenDaySales:salesSince(7),
    thirtyDaySales:salesSince(30),
  };
}

function DemoModule({ section, onOverview }: { section: "products" | "orders"; onOverview: () => void }) {
  const products = [
    ["弧光解构短袖", "审核中", "等待平台审核"],
    ["熔岩雪脊滑雪服", "在售", "库存 24"],
    ["星轨流苏项圈", "草稿", "属性待完善"],
  ];
  const orders = [
    ["#IDO-0728-018", "待生产", "今天 14:30 前确认"],
    ["#IDO-0728-012", "生产中", "预计 7 月 30 日发货"],
    ["#IDO-0727-096", "待发货", "已完成质检"],
  ];
  const items = section === "products" ? products : orders;
  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6">
      <div className="mx-auto max-w-4xl">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-slate-400">商家工作台 / {section === "products" ? "商品管理" : "订单履约"} · 演示经营数据</p>
            <h2 className="mt-1 text-[22px] font-extrabold text-slate-950">{section === "products" ? "商品管理" : "订单履约"}</h2>
          </div>
          <button onClick={onOverview} className="rounded-full bg-white px-3 py-2 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">返回概览</button>
        </div>
        <div className="space-y-3">
          {section === "products" && (
            <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-violet-100" data-testid="demo-category-attribute-layers">
              <div className="flex items-center justify-between gap-3"><div><p className="text-[10px] font-extrabold text-violet-700">平台类目模板</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-900">服装 · 属性分层</h3></div><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[9px] font-extrabold text-emerald-700">已启用</span></div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[
                  ["销售属性", "尺码 + 成品配色", "bg-blue-50 text-blue-700"],
                  ["展示属性", "面料与材质", "bg-emerald-50 text-emerald-700"],
                  ["制造属性", "生产工艺", "bg-amber-50 text-amber-700"],
                  ["AI 可编辑", "配色与图形", "bg-violet-50 text-violet-700"],
                ].map(([label, value, tone]) => <div key={label} className={`rounded-[13px] p-3 ${tone}`}><p className="text-[9px] font-extrabold">{label}</p><p className="mt-1 text-[10px] font-bold">{value}</p></div>)}
              </div>
              <p className="mt-3 text-[9px] leading-4 text-slate-400">商家新增商品时按平台模板填写；缺少必填属性或使用非法选项时不能提交审核。</p>
            </section>
          )}
          {section === "products" && (
            <section className="rounded-[20px] bg-slate-950 p-4 text-white shadow-sm" data-testid="demo-variant-matrix">
              <div className="flex items-start justify-between gap-3">
                <div><p className="text-[10px] font-extrabold text-cyan-300">多规格 SKU</p><h3 className="mt-1 text-[14px] font-extrabold">尺码 × 配色规格矩阵</h3></div>
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-extrabold text-white/75 ring-1 ring-white/10">24 个组合</span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[
                  ["独立价格", "¥699 起"],
                  ["总库存", "168 件"],
                  ["资料完整", "24 / 24"],
                ].map(([label, value]) => <div key={label} className="rounded-[13px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[9px] text-white/50">{label}</p><p className="mt-1 text-[12px] font-extrabold">{value}</p></div>)}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {["XS / 石墨黑", "XS / 冰川白", "S / 石墨黑", "S / 钴蓝", "M / 雾岩灰", "+19"].map(item => <span key={item} className="rounded-full bg-cyan-300/10 px-2 py-1 text-[9px] font-bold text-cyan-100 ring-1 ring-cyan-200/15">{item}</span>)}
              </div>
              <p className="mt-3 text-[9px] leading-4 text-white/45">组合生成后可分别维护规格图片、商家 SKU、条码、重量、售价和库存；重复组合会自动跳过。</p>
            </section>
          )}
          {section === "products" && (
            <section className="rounded-[20px] bg-emerald-50 p-4 shadow-sm ring-1 ring-emerald-100" data-testid="demo-manufacturing-binding">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-emerald-700">制造一致性绑定</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-950">类目 × 店铺 × SKU × AI 模板</h3></div><span className="rounded-full bg-white px-2.5 py-1 text-[9px] font-extrabold text-emerald-700 ring-1 ring-emerald-100">可制造</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[["类目要求", "4 / 4"], ["SKU 绑定", "24 / 24"], ["模板覆盖", "100%"]].map(([label, value]) => <div key={label} className="rounded-[13px] bg-white/85 p-3 text-center ring-1 ring-emerald-100"><p className="text-[9px] font-bold text-emerald-600">{label}</p><p className="mt-1 text-[13px] font-extrabold text-slate-950">{value}</p></div>)}
              </div>
              <div className="mt-3 rounded-[13px] bg-white/85 px-3 py-2.5 ring-1 ring-emerald-100"><div className="flex items-center justify-between gap-2"><p className="text-[10px] font-extrabold text-slate-900">M / 雾岩灰</p><span className="text-[8px] font-extrabold text-emerald-700">校验通过</span></div><p className="mt-1 text-[8px] font-bold leading-4 text-slate-500">三层防水面料 · 压胶 / 车缝 · 图案避开压胶线</p></div>
              <p className="mt-3 text-[9px] leading-4 text-emerald-800/65">任一 SKU、类目要求或店铺能力变化，已启用模板会自动退回草稿，重新校验后才可用于 AI 创作。</p>
            </section>
          )}
          {section === "products" && (
            <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-indigo-100" data-testid="demo-catalog-task-center">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-indigo-600">批量经营任务</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-900">后台分片 · 自动恢复 · 可回滚</h3></div><span className="rounded-full bg-blue-50 px-2.5 py-1 text-[9px] font-extrabold text-blue-700">Worker 在线</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[["批量改价", "12 项"], ["批量库存", "24 项"], ["批量上下架", "8 项"]].map(([label, value]) => <div key={label} className="rounded-[13px] bg-slate-50 p-3"><p className="text-[9px] font-bold text-slate-500">{label}</p><p className="mt-1 text-[11px] font-extrabold text-slate-900">{value}</p></div>)}
              </div>
              <div className="mt-3 flex items-center justify-between rounded-[13px] bg-indigo-50 px-3 py-2.5"><div><p className="text-[10px] font-extrabold text-indigo-800">成功 24 · 失败 0</p><p className="mt-0.5 text-[8px] font-bold text-indigo-500">25 项/分片 · 租约接管 · 失败自动重试</p></div><span className="rounded-full bg-white px-2 py-1 text-[8px] font-extrabold text-indigo-600">查看明细</span></div>
            </section>
          )}
          {section === "products" && (
            <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-cyan-100" data-testid="demo-product-import-preflight">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-cyan-700">商品导入预检</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-900">3 行数据 · 只导入合格行</h3></div><span className="rounded-full bg-amber-50 px-2.5 py-1 text-[9px] font-extrabold text-amber-700">1 行待修正</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2">{[["总行数", "3"], ["可导入", "2"], ["失败", "1"]].map(([label, value]) => <div key={label} className="rounded-[13px] bg-slate-50 p-3"><p className="text-[9px] font-bold text-slate-400">{label}</p><p className="mt-1 text-[14px] font-extrabold text-slate-900">{value}</p></div>)}</div>
              <div className="mt-3 rounded-[13px] bg-rose-50 px-3 py-2.5"><div className="flex items-center justify-between gap-2"><p className="text-[9px] font-extrabold text-rose-800">第 4 行 · ARC-TEE-002</p><span className="text-[8px] font-extrabold text-rose-600">需修正</span></div><p className="mt-1 text-[8px] font-bold leading-3 text-rose-600">文件内 SKU 重复，已跳过该行</p></div>
              <p className="mt-3 text-[9px] leading-4 text-slate-400">预检会逐行校验 SKU、类目属性、价格和审核资料；成功商品可在 24 小时内回滚，后续已修改的商品会安全跳过。</p>
            </section>
          )}
          {section === "products" && (
            <section className="rounded-[20px] bg-slate-950 p-4 text-white shadow-sm" data-testid="demo-inventory-alerts">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-amber-300">SKU 库存治理</p><h3 className="mt-1 text-[14px] font-extrabold">预警汇总与不可变流水</h3></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-extrabold text-white/75 ring-1 ring-white/10">自动监测</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[["缺货", "1"], ["严重", "2"], ["低库存", "3"]].map(([label, value]) => <div key={label} className="rounded-[13px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[9px] text-white/50">{label}</p><p className="mt-1 text-[15px] font-extrabold">{value}</p></div>)}
              </div>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between rounded-[13px] bg-rose-400/10 px-3 py-2.5 ring-1 ring-rose-300/15"><div><p className="text-[10px] font-extrabold">M / 雾岩灰 · 库存 3 / 阈值 5</p><p className="mt-0.5 text-[8px] text-white/45">订单 #IDO-0728-018 扣减库存</p></div><span className="text-[12px] font-black text-rose-300">-1</span></div>
                <div className="flex items-center justify-between rounded-[13px] bg-white/10 px-3 py-2.5 ring-1 ring-white/15"><div><p className="text-[10px] font-extrabold text-white">S / 冰川白 · 库存 8 / 阈值 6</p><p className="mt-0.5 text-[8px] text-white/55">退款恢复库存 · 记录不可修改</p></div><span className="text-[12px] font-black text-white">+2</span></div>
              </div>
            </section>
          )}
          {section === "products" && (
            <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-indigo-100" data-testid="demo-product-review-version">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-indigo-600">审核版本证据</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-900">V3 对比 V2 · 3 项变更</h3></div><span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[9px] font-extrabold text-indigo-700">内容已锁定</span></div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-[13px] bg-slate-50 p-3"><p className="text-[9px] font-extrabold text-slate-400">修改前</p><p className="mt-1 text-[10px] font-bold text-slate-600">¥699 · 旧版商品主图</p></div>
                <div className="rounded-[13px] bg-indigo-50 p-3"><p className="text-[9px] font-extrabold text-indigo-500">提交版本</p><p className="mt-1 text-[10px] font-bold text-indigo-900">¥729 · 新版商品主图</p></div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">{["基础价格", "商品主图", "M / 雾岩灰规格"].map(item => <span key={item} className="rounded-full bg-slate-100 px-2 py-1 text-[8px] font-extrabold text-slate-600">{item}</span>)}</div>
              <p className="mt-3 text-[9px] leading-4 text-slate-400">提交后同时封存商品主信息、销售规格与 AI 商品模板；平台只能审核当前看到的版本，版本变化后原审核操作会失效。</p>
            </section>
          )}
          {section === "orders" && (
            <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-indigo-100" data-testid="demo-production-workflow">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-indigo-600">生产节点状态机</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-900">备料 · 生产 · 质检 · 待发货</h3></div><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[9px] font-extrabold text-emerald-700">逐节点留痕</span></div>
              <div className="mt-4 flex items-start justify-between gap-1">{["待备料", "备料完成", "生产中", "质检中", "待发货", "已发货", "已完成"].map((step, index) => <div key={step} className="min-w-0 flex-1 text-center"><div className={`mx-auto h-2 w-2 rounded-full ${index < 5 ? "bg-indigo-600" : "bg-slate-200"}`} /><p className={`mt-2 truncate text-[8px] font-bold ${index < 5 ? "text-slate-700" : "text-slate-300"}`}>{step}</p></div>)}</div>
              <div className="mt-3 rounded-[13px] bg-indigo-50 px-3 py-2.5"><div className="flex items-center justify-between gap-2"><p className="text-[10px] font-extrabold text-indigo-800">#IDO-0727-096 · 质检通过</p><span className="text-[8px] font-extrabold text-indigo-600">下一步：确认发货</span></div><p className="mt-1 text-[8px] font-bold leading-4 text-indigo-500">每次推进都校验前置节点、写入不可变事件，并同步买家可见进度。</p></div>
            </section>
          )}
          {section === "orders" && (
            <section className="rounded-[20px] bg-slate-950 p-4 text-white shadow-sm" data-testid="demo-fulfillment-batch">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-cyan-300">批量履约任务</p><h3 className="mt-1 text-[14px] font-extrabold">先预检 · 逐单结果 · 幂等重试</h3></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-extrabold text-white/75 ring-1 ring-white/10">单批最多 100 单</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2">{[["已选择", "12"], ["可执行", "11"], ["需修正", "1"]].map(([label, value]) => <div key={label} className="rounded-[13px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[9px] text-white/50">{label}</p><p className="mt-1 text-[15px] font-extrabold">{value}</p></div>)}</div>
              <div className="mt-3 flex items-center justify-between rounded-[13px] bg-white/10 px-3 py-2.5 ring-1 ring-white/10"><div><p className="text-[10px] font-extrabold">发货 CSV 已载入</p><p className="mt-0.5 text-[8px] text-white/50">订单号 · 物流公司 · 运单号</p></div><span className="rounded-full bg-cyan-300/10 px-2 py-1 text-[8px] font-extrabold text-cyan-100 ring-1 ring-cyan-200/15">预检通过 11 单</span></div>
              <p className="mt-3 text-[8px] leading-4 text-white/45">不合格订单单独返回原因，不阻断其余订单；执行任务支持请求丢失后的安全重放，并保留逐单成功、失败和跳过结果。</p>
            </section>
          )}
          {section === "orders" && (
            <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-slate-200/70" data-testid="demo-fulfillment-note-audiences">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-slate-500">备注可见性边界</p><h3 className="mt-1 text-[14px] font-extrabold text-slate-900">买家、商家、平台三条通道</h3></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[9px] font-extrabold text-slate-600">服务端强制隔离</span></div>
              <div className="mt-3 space-y-2">{[
                ["买家可见进度", "面料已核验，正在进入生产", "bg-blue-50 text-blue-700"],
                ["商家内部备注", "供应商批次与工位记录", "bg-amber-50 text-amber-700"],
                ["平台客服备注", "争议处理与人工复核记录", "bg-slate-100 text-slate-600"],
              ].map(([label, value, tone]) => <div key={label} className={`flex items-center justify-between gap-3 rounded-[13px] px-3 py-2.5 ${tone}`}><p className="text-[9px] font-extrabold">{label}</p><p className="truncate text-[9px] font-bold">{value}</p></div>)}</div>
              <p className="mt-3 text-[9px] leading-4 text-slate-400">消费者订单接口使用白名单字段，商家内部备注和平台客服备注不会进入买家响应。</p>
            </section>
          )}
          {section === "orders" && (
            <section className="rounded-[20px] bg-slate-950 p-4 text-white shadow-sm" data-testid="demo-after-sales-queue">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-rose-300">阶段 D · 售后履约</p><h3 className="mt-1 text-[14px] font-extrabold">退换货物流 · 退款结果账本</h3></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-extrabold text-white/75 ring-1 ring-white/10">3 个时限节点</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2">{[["待寄回", "1"], ["待验货", "1"], ["退款中", "1"]].map(([label, value]) => <div key={label} className="rounded-[13px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[9px] text-white/50">{label}</p><p className="mt-1 text-[15px] font-extrabold">{value}</p></div>)}</div>
              <div className="mt-3 rounded-[13px] bg-white/10 p-3 ring-1 ring-white/10"><div className="flex items-center justify-between gap-2"><p className="text-[10px] font-extrabold">AS202607290006 · 退货退款</p><span className="text-[8px] font-extrabold text-indigo-200">退货运输中</span></div><p className="mt-1 text-[8px] leading-4 text-white/50">顺丰速运 · SF987654321 · 商家收货后进入验货，48 小时内反馈结果。</p><div className="mt-2 flex flex-wrap gap-1.5">{["寄回地址", "退货运单", "收货验货", "退款账本"].map(step => <span key={step} className="rounded-full bg-white/8 px-2 py-1 text-[8px] font-bold text-white/70 ring-1 ring-white/10">{step}</span>)}</div></div>
              <div className="mt-2 rounded-[13px] bg-white/10 p-3 ring-1 ring-white/10"><div className="flex items-center justify-between gap-2"><p className="text-[9px] font-extrabold text-cyan-100">参与方公开会话</p><span className="text-[8px] text-white/40">内部备注不外发</span></div><div className="mt-2 space-y-2">{[["买家","已补充商品细节图"],["商家","已收件，今天完成验货"],["平台","退款授权已通过，等待渠道结果"]].map(([speaker, message], index) => <div key={speaker} className="flex items-center gap-2"><span className={`h-2 w-2 flex-shrink-0 rounded-full ${index === 0 ? "bg-blue-600" : index === 1 ? "bg-indigo-600" : "bg-emerald-500"}`} /><p className="text-[8px] leading-4 text-white/65"><strong className="text-white/75">{speaker}</strong> · {message}</p></div>)}</div></div>
              <div className="mt-2 flex items-center justify-between gap-3 rounded-[13px] bg-white/10 px-3 py-2.5 ring-1 ring-white/10"><div><p className="text-[9px] font-extrabold text-cyan-100">退款结果回执 · 渠道已确认</p><p className="mt-0.5 text-[8px] text-white/45">原支付渠道 · •••• 5678 · 原始载荷不进入浏览器</p></div><strong className="text-[12px] text-white">¥699</strong></div>
              <p className="mt-3 text-[8px] leading-4 text-white/45">批准不等于到账：先登记退款处理中，再按真实渠道流水记录成功、失败或重试；全额退款才恢复本店履约库存。</p>
            </section>
          )}
          {items.map(([title, status, note]) => (
            <article key={title} className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-[14px] font-extrabold text-slate-900">{title}</h3>
                  <p className="mt-1 text-[11px] text-slate-500">{note}</p>
                </div>
                <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-bold text-indigo-700">{status}</span>
              </div>
            </article>
          ))}
        </div>
        <p className="mt-5 rounded-[18px] bg-slate-900 p-4 text-[11px] leading-5 text-slate-200">演示模式仅展示工作台结构；真实认证店铺会在这里使用现有商品、规格库存、制造模板和履约接口。</p>
      </div>
    </div>
  );
}

function WorkbenchOverview({
  metrics,
  metricsStatus,
  onRetry,
  onSection,
  store,
  demo,
}: {
  metrics: MerchantMetrics;
  metricsStatus: "loading" | "ready" | "error";
  onRetry: () => void;
  onSection: (section: MerchantWorkbenchSection) => void;
  store: MerchantStore;
  demo: boolean;
}) {
  const statCards = [
    { label:"待处理订单", value:metrics.pendingOrders, note:"待确认或生产中", Icon:Clock3, tone:"bg-amber-50 text-amber-700" },
    { label:"待审核商品", value:metrics.pendingReview, note:"平台审核队列", Icon:PackageSearch, tone:"bg-indigo-50 text-indigo-700" },
    { label:"低库存", value:metrics.lowStock, note:"达到 SKU 预警阈值", Icon:TriangleAlert, tone:"bg-rose-50 text-rose-700" },
    { label:"在售商品", value:metrics.activeProducts, note:"消费者可见", Icon:Boxes, tone:"bg-emerald-50 text-emerald-700" },
  ];
  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-5xl">
        <section className="rounded-[26px] bg-slate-950 p-5 text-white shadow-[0_20px_50px_rgba(15,23,42,0.18)] sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-[16px] bg-white/12 text-[18px] font-black ring-1 ring-white/15">{store.name.slice(0, 1)}</div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-[20px] font-extrabold">{store.name}</h1>
                  <span className="rounded-full bg-emerald-400/16 px-2 py-1 text-[9px] font-extrabold text-emerald-200 ring-1 ring-emerald-300/20">{demo ? "演示营业中" : "营业中"}</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-300">经营首页 · 今天需要优先处理 {metrics.pendingOrders + metrics.pendingReview + metrics.lowStock} 项任务</p>
              </div>
            </div>
            <ShieldCheck size={22} className="flex-shrink-0 text-cyan-300" />
          </div>
        </section>

        {metricsStatus === "error" ? (
          <section className="mt-4 flex items-center justify-between gap-3 rounded-[18px] bg-rose-50 p-4 text-rose-800 ring-1 ring-rose-100">
            <div className="flex items-center gap-2 text-[11px] font-bold"><AlertCircle size={16} />经营数据暂时无法读取</div>
            <button onClick={onRetry} className="rounded-full bg-white px-3 py-2 text-[10px] font-extrabold ring-1 ring-rose-200">重试</button>
          </section>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {statCards.map(({ label, value, note, Icon, tone }) => (
              <button key={label} onClick={() => onSection(label.includes("订单") ? "orders" : label.includes("销售") ? "finance" : "products")} className="rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-200/70 transition-transform active:scale-[0.98]">
                <div className={`flex h-9 w-9 items-center justify-center rounded-[12px] ${tone}`}><Icon size={17} /></div>
                <p className="mt-3 text-[24px] font-black tracking-tight text-slate-950">{metricsStatus === "loading" ? "--" : value}</p>
                <p className="text-[12px] font-extrabold text-slate-700">{label}</p>
                <p className="mt-1 text-[9px] text-slate-400">{note}</p>
              </button>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-[22px] bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
            <div className="flex items-center gap-2"><BarChart3 size={17} className="text-indigo-600" /><h2 className="text-[14px] font-extrabold text-slate-900">销售概览</h2></div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-[16px] bg-slate-50 p-4"><p className="text-[10px] font-bold text-slate-400">近 7 天</p><p className="mt-1 text-[20px] font-black text-slate-950">{metricsStatus === "loading" ? "--" : currency(metrics.sevenDaySales)}</p></div>
              <div className="rounded-[16px] bg-slate-50 p-4"><p className="text-[10px] font-bold text-slate-400">近 30 天</p><p className="mt-1 text-[20px] font-black text-slate-950">{metricsStatus === "loading" ? "--" : currency(metrics.thirtyDaySales)}</p></div>
            </div>
            <p className="mt-3 text-[10px] leading-5 text-slate-400">按本店履约单统计，取消和退款订单不计入销售额。</p>
          </section>
          <section className="rounded-[22px] bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
            <div className="flex items-center gap-2"><CircleDollarSign size={17} className="text-emerald-600" /><h2 className="text-[14px] font-extrabold text-slate-900">快捷任务</h2></div>
            <div className="mt-3 space-y-2">
              {[
                ["处理待生产订单", "orders"],
                ["核对结算与退款流水", "finance"],
                ["完善商品与库存", "products"],
                ["检查店铺资料", "store"],
              ].map(([label, section]) => (
                <button key={label} onClick={() => onSection(section as MerchantWorkbenchSection)} className="flex w-full items-center justify-between rounded-[14px] bg-slate-50 px-3 py-3 text-[11px] font-bold text-slate-700 transition-colors hover:bg-slate-100">
                  {label}<ChevronRight size={14} className="text-slate-400" />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export function MerchantWorkbenchPage({
  section,
  store,
  storeStatus,
  presentationDemo = false,
  onBack,
  onRefreshCatalog,
  onRetryStore,
  onSectionChange,
  onStoreChanged,
}: {
  section: MerchantWorkbenchSection;
  store: MerchantStore | null;
  storeStatus: StoreIdentityStatus;
  presentationDemo?: boolean;
  onBack: () => void;
  onRefreshCatalog: () => Promise<void>;
  onRetryStore: () => Promise<void>;
  onSectionChange: (section: MerchantWorkbenchSection) => void;
  onStoreChanged: () => Promise<void>;
}) {
  const [applicationOpen, setApplicationOpen] = useState(false);
  const [demoPreview, setDemoPreview] = useState(false);
  const [metrics, setMetrics] = useState<MerchantMetrics>(EMPTY_METRICS);
  const [metricsStatus, setMetricsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [metricsReloadKey, setMetricsReloadKey] = useState(0);
  const [application, setApplication] = useState<StoreApplication | null>(null);
  const [applicationStatus, setApplicationStatus] = useState<"loading" | "ready" | "error">("loading");
  const [applicationReloadKey, setApplicationReloadKey] = useState(0);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const activeStore = store ?? (presentationDemo && demoPreview ? DEMO_STORE : null);

  const confirmLeave = useCallback(() => (
    !hasUnsavedChanges || window.confirm("当前修改尚未保存，确认离开商家模块吗？")
  ), [hasUnsavedChanges]);
  const requestBack = useCallback(() => {
    if (!confirmLeave()) return;
    setHasUnsavedChanges(false);
    onBack();
  }, [confirmLeave, onBack]);
  const requestSection = useCallback((nextSection: MerchantWorkbenchSection) => {
    if (nextSection === section || !confirmLeave()) return;
    setHasUnsavedChanges(false);
    onSectionChange(nextSection);
  }, [confirmLeave, onSectionChange, section]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const preventUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventUnload);
    return () => window.removeEventListener("beforeunload", preventUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (presentationDemo || storeStatus !== "ready" || store) return undefined;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setApplicationStatus("loading");
      try {
        const current = await getStoreApplication();
        if (cancelled) return;
        setApplication(current);
        setApplicationStatus("ready");
      } catch {
        if (!cancelled) setApplicationStatus("error");
      }
    })();
    return () => { cancelled = true; };
  }, [applicationReloadKey, presentationDemo, store, storeStatus]);

  useEffect(() => {
    if (!activeStore) return undefined;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (activeStore.id === DEMO_STORE.id) {
        setMetrics(DEMO_METRICS);
        setMetricsStatus("ready");
        return;
      }
      setMetricsStatus("loading");
      try {
        const [products, orders] = await Promise.all([listMerchantProducts(), listMerchantOrders()]);
        if (cancelled) return;
        setMetrics(metricsFrom(products, orders));
        setMetricsStatus("ready");
      } catch {
        if (!cancelled) setMetricsStatus("error");
      }
    })();
    return () => { cancelled = true; };
  }, [activeStore, metricsReloadKey]);

  if (applicationOpen) {
    return (
      <Suspense fallback={<AsyncPageFallback label="正在载入店铺申请" />}>
        <StoreApplicationPage
          presentationDemo={presentationDemo}
          onBack={() => setApplicationOpen(false)}
          onStoreChanged={async () => {
            await onStoreChanged();
            setApplicationOpen(false);
          }}
        />
      </Suspense>
    );
  }

  if (storeStatus === "loading" && !presentationDemo) {
    return <div className="flex h-full items-center justify-center bg-[#F7F8FB]"><div className="text-center"><Loader2 size={24} className="mx-auto animate-spin text-indigo-600" /><p className="mt-3 text-[12px] font-bold text-slate-500">正在确认店铺身份</p></div></div>;
  }

  if (storeStatus === "unavailable" && !presentationDemo) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F7F8FB] p-6">
        <section className="w-full max-w-md rounded-[26px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
          <AlertCircle size={30} className="mx-auto text-rose-500" />
          <h1 className="mt-4 text-[18px] font-extrabold text-slate-950">店铺身份暂时无法确认</h1>
          <p className="mt-2 text-[11px] leading-5 text-slate-500">为避免展示其他店铺数据，工作台已保持关闭。</p>
          <div className="mt-5 grid grid-cols-2 gap-2"><button onClick={onBack} className="h-11 rounded-[15px] bg-slate-100 text-[12px] font-bold text-slate-600">返回市场</button><button onClick={() => void onRetryStore()} className="flex h-11 items-center justify-center gap-2 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white"><RefreshCw size={14} />重新确认</button></div>
        </section>
      </div>
    );
  }

  if (!activeStore) {
    const isPending = application?.status === "pending";
    const isRejected = application?.status === "rejected";
    const isDisabled = application?.status === "disabled";
    return (
      <div className="flex h-full items-center justify-center bg-[#F7F8FB] p-5">
        <section className="w-full max-w-lg rounded-[28px] bg-white p-6 text-center shadow-[0_22px_60px_rgba(15,23,42,0.1)] ring-1 ring-slate-200/80">
          <button onClick={requestBack} className="mb-7 flex h-10 items-center gap-2 rounded-full bg-slate-100 px-3 text-[11px] font-bold text-slate-600"><ArrowLeft size={14} />返回市场</button>
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[22px] bg-indigo-50 text-indigo-700"><Store size={28} /></div>
          {applicationStatus === "loading" && !presentationDemo ? (
            <div className="py-8"><Loader2 size={22} className="mx-auto animate-spin text-indigo-600" /><p className="mt-3 text-[11px] font-bold text-slate-500">正在读取店铺申请状态</p></div>
          ) : applicationStatus === "error" && !presentationDemo ? (
            <>
              <h1 className="mt-5 text-[20px] font-extrabold text-slate-950">申请状态暂时无法读取</h1>
              <p className="mx-auto mt-2 max-w-sm text-[11px] leading-5 text-slate-500">工作台不会在状态不明时开放，避免越权访问店铺数据。</p>
              <button onClick={() => setApplicationReloadKey(key => key + 1)} className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white"><RefreshCw size={14} />重新读取</button>
            </>
          ) : isPending ? (
            <>
              <h1 className="mt-5 text-[22px] font-extrabold text-slate-950">店铺申请审核中</h1>
              <p className="mx-auto mt-2 max-w-sm text-[12px] leading-6 text-slate-500">“{application.name}”的资料已经提交。审核通过后，商品、订单和店铺管理会自动开放。</p>
              <div className="mt-5 rounded-[16px] bg-amber-50 p-4 text-left text-[10px] leading-5 text-amber-800 ring-1 ring-amber-100">当前状态：平台审核中。请勿重复提交；如资料需要补充，平台会在申请状态中说明。</div>
            </>
          ) : isRejected ? (
            <>
              <h1 className="mt-5 text-[22px] font-extrabold text-slate-950">店铺资料需要修改</h1>
              <p className="mx-auto mt-2 max-w-sm text-[12px] leading-6 text-slate-500">平台已退回本次申请，请按原因修正后重新提交。</p>
              <div className="mt-5 rounded-[16px] bg-rose-50 p-4 text-left text-[10px] leading-5 text-rose-800 ring-1 ring-rose-100"><strong>驳回原因：</strong>{application.rejection_reason || "资料未满足平台审核要求"}</div>
              <button onClick={() => setApplicationOpen(true)} className="mt-4 h-12 w-full rounded-[17px] text-[13px] font-extrabold text-white shadow-[0_12px_28px_rgba(79,70,229,0.2)]" style={{background:ACTION_GRADIENT}}>修改并重新提交</button>
            </>
          ) : isDisabled ? (
            <>
              <h1 className="mt-5 text-[22px] font-extrabold text-slate-950">店铺已暂停经营</h1>
              <p className="mx-auto mt-2 max-w-sm text-[12px] leading-6 text-slate-500">当前店铺已停用，商品和订单管理暂不可用。请联系平台客服核对停用原因并申请恢复。</p>
              <div className="mt-5 rounded-[16px] bg-slate-100 p-4 text-[10px] leading-5 text-slate-600">恢复营业前，平台会继续保护本店历史数据，不会向当前账号开放其他店铺信息。</div>
            </>
          ) : (
            <>
              <h1 className="mt-5 text-[22px] font-extrabold text-slate-950">商家工作台</h1>
              <p className="mx-auto mt-2 max-w-sm text-[12px] leading-6 text-slate-500">当前账号还没有已审核通过的店铺。提交资料并通过审核后，才可管理商品、库存和本店订单。</p>
              <button onClick={() => setApplicationOpen(true)} className="mt-6 h-12 w-full rounded-[17px] text-[13px] font-extrabold text-white shadow-[0_12px_28px_rgba(79,70,229,0.2)]" style={{background:ACTION_GRADIENT}}>申请开通店铺</button>
            </>
          )}
          {presentationDemo && <button onClick={() => setDemoPreview(true)} className="mt-2 h-11 w-full rounded-[15px] bg-slate-100 text-[12px] font-extrabold text-slate-700">查看演示经营台</button>}
          <p className="mt-4 text-[10px] text-slate-400">演示经营台不会创建真实店铺或修改线上数据</p>
        </section>
      </div>
    );
  }

  const renderSection = () => {
    if (section === "overview") return <WorkbenchOverview store={activeStore} demo={activeStore.id === DEMO_STORE.id} metrics={metrics} metricsStatus={metricsStatus} onRetry={() => setMetricsReloadKey(key => key + 1)} onSection={requestSection} />;
    if (section === "products") {
      if (activeStore.id === DEMO_STORE.id) return <DemoModule section="products" onOverview={() => requestSection("overview")} />;
      return <Suspense fallback={<AsyncPageFallback label="正在载入商品管理" />}><StoreProductManagerPage store={activeStore} onBack={() => requestSection("overview")} onChanged={onRefreshCatalog} onDirtyChange={setHasUnsavedChanges} /></Suspense>;
    }
    if (section === "orders") {
      if (activeStore.id === DEMO_STORE.id) return <DemoModule section="orders" onOverview={() => requestSection("overview")} />;
      return <Suspense fallback={<AsyncPageFallback label="正在载入订单履约" />}><MerchantOrderManagementPage store={activeStore} onBack={() => requestSection("overview")} onDirtyChange={setHasUnsavedChanges} /></Suspense>;
    }
    if (section === "finance") return <Suspense fallback={<AsyncPageFallback label="正在载入结算账本" />}><MerchantSettlementPage demo={activeStore.id === DEMO_STORE.id} onBack={() => requestSection("overview")} /></Suspense>;
    return <Suspense fallback={<AsyncPageFallback label="正在载入店铺资料" />}><MerchantStoreProfileEditor store={activeStore} presentationDemo={activeStore.id === DEMO_STORE.id} onDirtyChange={setHasUnsavedChanges} onStoreChanged={onStoreChanged} /></Suspense>;
  };

  return (
    <div className="flex h-full min-h-0 bg-[#F7F8FB] text-slate-950" data-testid="merchant-workbench">
      <aside className="hidden w-[230px] flex-shrink-0 flex-col border-r border-slate-200 bg-white p-4 md:flex">
        <button onClick={requestBack} className="flex h-10 items-center gap-2 self-start rounded-full bg-slate-100 px-3 text-[11px] font-bold text-slate-600"><ArrowLeft size={14} />返回市场</button>
        <div className="mt-7 px-2"><p className="text-[10px] font-black tracking-[0.16em] text-indigo-600">IDO MERCHANT</p><h1 className="mt-1 text-[20px] font-extrabold">商家工作台</h1></div>
        <nav className="mt-6 space-y-1.5" aria-label="商家工作台导航">{NAV_ITEMS.map(({ id, label, Icon }) => <button key={id} onClick={() => requestSection(id)} aria-current={section === id ? "page" : undefined} className={`flex h-11 w-full items-center gap-3 rounded-[14px] px-3 text-[12px] font-bold ${section === id ? "bg-slate-950 text-white" : "text-slate-600 hover:bg-slate-100"}`}><Icon size={16} />{label}</button>)}</nav>
        <div className="mt-auto rounded-[18px] bg-slate-50 p-3"><p className="truncate text-[11px] font-extrabold text-slate-800">{activeStore.name}</p><p className="mt-1 text-[9px] text-emerald-600">已认证 · 仅本店权限</p></div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex-shrink-0 border-b border-slate-200 bg-white px-4 pb-3 pt-5 md:hidden">
          <div className="flex items-center gap-3"><button onClick={requestBack} aria-label="返回市场" className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600"><ArrowLeft size={16} /></button><div><p className="text-[9px] font-black tracking-[0.12em] text-indigo-600">IDO MERCHANT</p><h1 className="text-[16px] font-extrabold">商家工作台</h1></div></div>
          <nav className="mt-3 grid grid-cols-5 gap-1" aria-label="商家工作台导航">{NAV_ITEMS.map(({ id, shortLabel, Icon }) => <button key={id} onClick={() => requestSection(id)} aria-current={section === id ? "page" : undefined} className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-[12px] text-[9px] font-bold ${section === id ? "bg-slate-950 text-white" : "bg-slate-50 text-slate-500"}`}><Icon size={14} />{shortLabel}</button>)}</nav>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">{renderSection()}</main>
      </div>
    </div>
  );
}
