import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import "./management-console.css";
import {
  BadgeCheck, Banknote, Bot, Boxes, ClipboardCheck, FileSearch, FolderTree, Gauge, Headset, KeyRound, LogOut, Menu, MessageCircle, MessageSquareWarning,
  Package, ReceiptText, ScrollText, Settings2, ShieldCheck, ShoppingBag, SlidersHorizontal, Sparkles, Store, Target, UserCog, Users, Wand2, X,
} from "lucide-react";

type Entry = readonly [id: string, label: string];
type Group = { title: string; ids: readonly string[] };

const icons: Record<string, typeof Gauge> = {
  overview: Gauge, profile: Store, inbox: MessageCircle, "after-sales": Headset, products: Package, orders: ShoppingBag, settlements: Banknote,
  "store-accounts": KeyRound, "platform-accounts": UserCog, users: Users, publications: Sparkles, content: MessageSquareWarning,
  crowdfunding: Target, "community-settings": SlidersHorizontal,
  stores: BadgeCheck, rights: ShieldCheck, ai: Wand2, "ai-experience": SlidersHorizontal, "ai-operations": Settings2, "ai-tasks": Bot, finance: ReceiptText, governance: ScrollText, categories: FolderTree,
};
const groups: Record<"store" | "platform", readonly Group[]> = {
  store: [
    { title: "概览", ids: ["overview"] },
    { title: "经营", ids: ["products", "crowdfunding", "orders", "after-sales", "inbox"] },
    { title: "财务", ids: ["settlements"] },
    { title: "设置", ids: ["profile"] },
  ],
  platform: [
    { title: "概览", ids: ["overview"] },
    { title: "审核", ids: ["stores", "products", "crowdfunding", "publications", "content", "after-sales"] },
    { title: "交易与财务", ids: ["orders", "finance"] },
    { title: "运营", ids: ["categories", "rights", "community-settings", "users", "ai", "ai-tasks", "ai-operations", "ai-experience"] },
    { title: "系统", ids: ["store-accounts", "platform-accounts", "governance"] },
  ],
};
// Rarely used system pages sit in the footer beside sign-out, so the daily entries fit one screen (V8).
const FOOTER_GROUP = "系统";

/** Desktop operations console frame: grouped sidebar, page title bar and a width-bounded content area. */
export function ManagementConsoleFrame({ scope, heading, entries, section, base, note, onSignOut, children, badges, alert }: {
  scope: "store" | "platform"; heading: string; entries: readonly Entry[]; section: string; base: string;
  note: ReactNode; onSignOut: () => void; children: ReactNode;
  /** Small counters next to navigation items, e.g. orders waiting for the store. */
  badges?: Readonly<Record<string, string>>; alert?: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const current = entries.find(([id]) => id === section);
  // The title carries the same icon as the page's navigation entry.
  const TitleIcon = icons[section] || ClipboardCheck;
  const known = new Set(groups[scope].flatMap(group => group.ids));
  const grouped = [...groups[scope], { title: "其他", ids: entries.map(([id]) => id).filter(id => !known.has(id)) }]
    .map(group => ({ title: group.title, items: group.ids.map(id => entries.find(([entry]) => entry === id)).filter((entry): entry is Entry => Boolean(entry)) }))
    .filter(group => group.items.length > 0);
  const footerItems = grouped.find(group => group.title === FOOTER_GROUP)?.items ?? [], mainGroups = grouped.filter(group => group.title !== FOOTER_GROUP);
  const area = scope === "store" ? "店铺端" : "平台端";
  const navigation = <nav id={`management-nav-${scope}`} aria-label={scope === "store" ? "店铺管理导航" : "平台管理导航"} className="space-y-3 px-3 py-3">
    {mainGroups.map(group => <div key={group.title}>
      <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{group.title}</p>
      <ul className="space-y-0.5">{group.items.map(([id, label]) => {
        const Icon = icons[id] || FileSearch, active = id === section;
        return <li key={id}><Link to={`${base}/${id}`} onClick={() => setMenuOpen(false)} aria-current={active ? "page" : undefined}
          className={`flex min-h-9 items-center gap-3 rounded-lg px-3 text-[14px] transition-colors ${active ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
          <Icon size={17} aria-hidden="true" className={active ? "text-white" : "text-slate-400"} /><span className="truncate">{label}</span>{badges?.[id] && <span aria-label={`${badges[id]} 个待处理`} className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{badges[id]}</span>}</Link></li>;
      })}</ul>
    </div>)}
  </nav>;
  return <div className="ido-management-console min-h-screen bg-slate-50 text-slate-900 md:grid md:grid-cols-[248px_minmax(0,1fr)]">
    <aside className="border-b border-slate-200 bg-white md:sticky md:top-0 md:flex md:h-screen md:flex-col md:border-b-0 md:border-r">
      <div className="flex items-center justify-between gap-3 px-5 py-4 md:block">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-slate-500"><Boxes size={16} aria-hidden="true" />IDO 运营管理<span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{area}</span></p>
          <p className="mt-1 truncate text-[15px] font-bold text-slate-900" title={heading}>{heading}</p>
        </div>
        <button type="button" aria-expanded={menuOpen} aria-controls={`management-nav-${scope}`} onClick={() => setMenuOpen(value => !value)}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-[13px] font-semibold md:hidden">
          {menuOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}{menuOpen ? "收起菜单" : "菜单"}</button>
      </div>
      <div className={`${menuOpen ? "block" : "hidden"} border-t border-slate-100 md:block md:min-h-0 md:flex-1 md:overflow-y-auto`}>{navigation}</div>
      <div className={`${menuOpen ? "block" : "hidden"} border-t border-slate-100 px-5 py-4 md:block`}>
        {footerItems.length > 0 && <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1">{footerItems.map(([id, label]) => <Link key={id} to={`${base}/${id}`} onClick={() => setMenuOpen(false)} aria-current={id === section ? "page" : undefined}
          className={`text-[12px] ${id === section ? "font-semibold text-slate-900" : "text-slate-500 hover:text-slate-900"}`}>{label}</Link>)}</div>}
        <p className="text-[12px] leading-5 text-slate-500">{note}</p>
        <button type="button" onClick={onSignOut} className="mt-3 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"><LogOut size={15} aria-hidden="true" />退出登录</button>
      </div>
    </aside>
    <div className="min-w-0">
      <header className="z-20 border-b border-slate-200 bg-white/95 px-6 py-4 backdrop-blur md:sticky md:top-0">
        <p className="text-[12px] text-slate-500">{scope === "store" ? "店铺管理" : "平台管理"}<span aria-hidden="true" className="px-1.5">/</span>{current?.[1] || "页面"}</p>
        <h1 className="mt-0.5 flex items-center gap-2 text-[20px] font-bold text-slate-900"><TitleIcon size={20} aria-hidden="true" className="text-slate-400" />{current?.[1] || "管理后台"}</h1>
      </header>
      <main className="mx-auto w-full max-w-[1280px] px-4 py-6 md:px-8">{alert}{children}</main>
    </div>
  </div>;
}
