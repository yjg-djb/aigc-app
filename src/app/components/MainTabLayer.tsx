import { lazy,useEffect,useState } from "react";
import {
  Box,
  Home,
  ShoppingBag,
  User,
  Wand2,
} from "lucide-react";

import { PRODUCTS,type ProductItem } from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import type { ProfileIdentity } from "../domain/profile";
import { PROFILE_UNREAD_COUNT } from "../data/profileMessages";
import { notificationTargetRoute } from "../navigation/notificationRoute";
import type { AppRoute, MainTab } from "../navigation/routes";
import type { StorageScope } from "../persistence/localStorage";
import type { MerchantStore,NotificationTarget } from "../services/api/types";
import { ACTION_GRADIENT } from "../styles/tokens";
import type { DisplayOrder } from "../utils/commerce";
import { AsyncPageBoundary } from "./AsyncPageBoundary";

const DiscoverPage = lazy(() => import("../pages/DiscoverPage").then(module => ({ default: module.DiscoverPage })));
const CreatePage = lazy(() => import("../pages/CreatePage").then(module => ({ default: module.CreatePage })));
const DisplayPage = lazy(() => import("../pages/DisplayPage").then(module => ({ default: module.DisplayPage })));
const ResourceMarketplacePage = lazy(() => import("../pages/MarketplacePage").then(module => ({ default: module.ResourceMarketplacePage })));
const ProfilePage = lazy(() => import("../pages/ProfilePage").then(module => ({ default: module.ProfilePage })));

type MainTabLayerProps = {
  activeDataScope: StorageScope | null;
  canReviewStores: boolean;
  cartIds: number[];
  cartItems: ProductItem[];
  catalogLoading: boolean;
  catalogProducts: ProductItem[];
  createTemplate: ProductItem | null;
  createdProducts: CreatedProductPayload[];
  merchantStore: MerchantStore | null;
  onAddToCart: (item: ProductItem) => void;
  onCheckout: (items: ProductItem[], source?: string) => void;
  onCompleteCreation: (payload: CreatedProductPayload) => void | Promise<void>;
  onCustomize: (item: ProductItem) => void;
  onNavigate: (tab: MainTab) => void;
  onPushRoute: (route: AppRoute) => void;
  onQuantityChange: (item: ProductItem, quantity: number) => void;
  onRefreshCatalog: () => Promise<void>;
  onRemoveFromCart: (item: ProductItem) => void;
  onSignOut: () => Promise<void>;
  onToggleSave: (id: number) => void;
  orders: DisplayOrder[];
  profileIdentity: ProfileIdentity;
  profileInitialSection: number;
  presentationDemo?: boolean;
  restoreCreateDraft: boolean;
  savedIds: Set<number>;
  tab: MainTab;
  visible: boolean;
};

type PersistentTaskTab = Extract<MainTab, "create" | "studio">;

type PersistentTaskMountState = {
  scope: StorageScope | null;
  tab: MainTab;
  tabs: Set<PersistentTaskTab>;
};

function isPersistentTaskTab(tab: MainTab): tab is PersistentTaskTab {
  return tab === "create" || tab === "studio";
}

function BottomNav({
  active,
  cartCount,
  unreadCount,
  onNavigate,
}: {
  active: MainTab;
  cartCount: number;
  unreadCount:number;
  onNavigate: (tab: MainTab) => void;
}) {
  const tabs: { id: MainTab; label: string; Icon: typeof Home }[] = [
    { id: "discover", label: "首页", Icon: Home },
    { id: "create", label: "创作", Icon: Wand2 },
    { id: "studio", label: "展示", Icon: Box },
    { id: "market", label: "市场", Icon: ShoppingBag },
    { id: "profile", label: "我的", Icon: User },
  ];

  return (
    <div className="soft-bottom-nav flex-shrink-0 bg-card/95 backdrop-blur-2xl border-t border-border">
      <div className="flex py-2 px-1 pb-3">
        {tabs.map(({ id, label, Icon }) => {
          const activeTab = active === id;
          return (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              aria-label={label}
              aria-current={activeTab ? "page" : undefined}
              className="flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 py-1 transition-all active:scale-95"
            >
              <div
                className={`relative w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${activeTab ? "scale-105" : ""}`}
                style={activeTab ? { background: ACTION_GRADIENT } : {}}
              >
                <Icon size={16} strokeWidth={activeTab ? 2.2 : 1.7} className={activeTab ? "text-white" : "text-muted-foreground"} />
                {id === "market" && cartCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-500 px-1 text-[8px] font-extrabold text-white ring-2 ring-[#EEF4F8]">
                    {cartCount > 99 ? "99+" : cartCount}
                  </span>
                )}
                {id === "profile" && unreadCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-950 px-1 text-[8px] font-extrabold text-white ring-2 ring-[#EEF4F8]">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </div>
              <span className={`text-[10px] font-bold ${activeTab ? "text-blue-600" : "text-muted-foreground"}`}>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MainTabLayer({
  activeDataScope,
  canReviewStores,
  cartIds,
  cartItems,
  catalogLoading,
  catalogProducts,
  createTemplate,
  createdProducts,
  merchantStore,
  onAddToCart,
  onCheckout,
  onCompleteCreation,
  onCustomize,
  onNavigate,
  onPushRoute,
  onQuantityChange,
  onRefreshCatalog,
  onRemoveFromCart,
  onSignOut,
  onToggleSave,
  orders,
  profileIdentity,
  profileInitialSection,
  presentationDemo = false,
  restoreCreateDraft,
  savedIds,
  tab,
  visible,
}: MainTabLayerProps) {
  const cartCount = cartItems.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const [notificationUnreadCount,setNotificationUnreadCount]=useState(profileIdentity.isDemo ? PROFILE_UNREAD_COUNT : 0);
  const [taskMountState, setTaskMountState] = useState<PersistentTaskMountState>(() => ({
    scope: activeDataScope,
    tab,
    tabs: new Set(isPersistentTaskTab(tab) ? [tab] : []),
  }));
  if (taskMountState.scope !== activeDataScope || taskMountState.tab !== tab) {
    const tabs = taskMountState.scope === activeDataScope
      ? new Set(taskMountState.tabs)
      : new Set<PersistentTaskTab>();
    if (isPersistentTaskTab(tab)) tabs.add(tab);
    setTaskMountState({ scope:activeDataScope, tab, tabs });
  }

  const sameScope = taskMountState.scope === activeDataScope;
  const keepCreateMounted = tab === "create"
    || (sameScope && taskMountState.tabs.has("create"));
  const keepStudioMounted = tab === "studio"
    || (sameScope && taskMountState.tabs.has("studio"));

  useEffect(()=>{
    if (!activeDataScope) return undefined;
    if (profileIdentity.isDemo) return undefined;
    let active=true;
    void import("../services/api/notifications")
      .then(({ listNotifications })=>listNotifications({ limit:1 }))
      .then(page=>{ if (active) setNotificationUnreadCount(page.unread_count); })
      .catch(()=>undefined);
    return ()=>{ active=false; };
  },[activeDataScope,profileIdentity.isDemo]);

  const openNotificationTarget=(target:NotificationTarget) => {
    const demoProducts=profileIdentity.isDemo
      ? [...PRODUCTS,...catalogProducts]
      : undefined;
    return onPushRoute(notificationTargetRoute(target,demoProducts));
  };

  return (
    <div className={`${visible ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
      <div className="flex-1 overflow-hidden relative">
        {tab === "discover" && (
          <AsyncPageBoundary
            loadingLabel="正在载入首页内容"
            onRecover={() => onNavigate("discover")}
            recoverLabel="重新打开首页"
            resetKey={`discover:${activeDataScope || "pending"}`}
          >
            <DiscoverPage
              products={catalogProducts}
              onNavigate={onNavigate}
              onDetail={item => onPushRoute({ view: "productDetail", data: item })}
              onCustomize={onCustomize}
              onCreatorDetail={item => onPushRoute({ view: "creatorDetail", data: item })}
              presentationDemo={presentationDemo || activeDataScope === "local"}
            />
          </AsyncPageBoundary>
        )}
        {keepCreateMounted && activeDataScope && (
          <div
            aria-hidden={tab !== "create"}
            className="h-full"
            data-testid="main-tab-create-panel"
            hidden={tab !== "create"}
          >
            <AsyncPageBoundary
              loadingLabel="正在载入创作工作台"
              onRecover={() => onNavigate("discover")}
              recoverLabel="返回首页"
              resetKey={`create:${activeDataScope}`}
            >
              <CreatePage
                key={activeDataScope}
                onComplete={onCompleteCreation}
                template={createTemplate}
                products={catalogProducts}
                storageScope={activeDataScope}
                restoreDraft={restoreCreateDraft}
              />
            </AsyncPageBoundary>
          </div>
        )}
        {keepStudioMounted && (
          <div
            aria-hidden={tab !== "studio"}
            className="h-full"
            data-testid="main-tab-studio-panel"
            hidden={tab !== "studio"}
          >
            <AsyncPageBoundary
              loadingLabel="正在载入展示空间"
              onRecover={() => onNavigate("discover")}
              recoverLabel="返回首页"
              resetKey="studio"
            >
              <DisplayPage
                createdProducts={createdProducts}
                cartItems={cartItems}
                cartIds={cartIds}
                presentationDemo={presentationDemo}
                onNavigate={onNavigate}
                onAddToCart={onAddToCart}
                onBuy={items => onCheckout(items, "studio")}
              />
            </AsyncPageBoundary>
          </div>
        )}
        {tab === "market" && (
          <AsyncPageBoundary
            loadingLabel="正在载入市场"
            onRecover={() => onNavigate("discover")}
            recoverLabel="返回首页"
            resetKey="market"
          >
            <ResourceMarketplacePage
              products={catalogProducts}
              catalogLoading={catalogLoading}
              merchantStore={merchantStore}
              canReviewStores={canReviewStores}
              onOpenPlatformAdmin={() => onPushRoute({ view:"platformAdmin", data:{ section:"overview" } })}
              onRefreshCatalog={onRefreshCatalog}
              onOpenMerchantWorkbench={() => onPushRoute({ view:"merchantWorkbench", data:{ section:"overview" } })}
              onDetail={item => onPushRoute({ view: "productDetail", data: item })}
              onNavigate={onNavigate}
              onCustomize={onCustomize}
              onCheckout={items => onCheckout(items, "market")}
              savedIds={savedIds}
              onToggleSave={onToggleSave}
              cartIds={cartIds}
              cartItems={cartItems}
              onAddToCart={onAddToCart}
              onRemoveFromCart={onRemoveFromCart}
              onQuantityChange={onQuantityChange}
            />
          </AsyncPageBoundary>
        )}
        {tab === "profile" && (
          <AsyncPageBoundary
            loadingLabel="正在载入个人中心"
            onRecover={() => onNavigate("discover")}
            recoverLabel="返回首页"
            resetKey="profile"
          >
            <ProfilePage
              key={`${activeDataScope || "pending"}:${profileIdentity.email || profileIdentity.displayName}`}
              orders={orders}
              createdProducts={createdProducts}
              products={catalogProducts}
              initialSection={profileInitialSection}
              onOrder={order => onPushRoute({ view: "orderDetail", data: order })}
              onCreation={creation => onPushRoute({ view: "createdProduct", data: creation })}
              onCustomize={onCustomize}
              onNavigate={onNavigate}
              savedIds={savedIds}
              onToggleSave={onToggleSave}
              identity={profileIdentity}
              onSignOut={onSignOut}
              notificationUnreadCount={profileIdentity.isDemo ? PROFILE_UNREAD_COUNT : notificationUnreadCount}
              onNotificationUnreadChange={setNotificationUnreadCount}
              onOpenNotification={openNotificationTarget}
            />
          </AsyncPageBoundary>
        )}
      </div>
      <BottomNav active={tab} onNavigate={onNavigate} cartCount={cartCount} unreadCount={profileIdentity.isDemo ? PROFILE_UNREAD_COUNT : notificationUnreadCount} />
    </div>
  );
}
