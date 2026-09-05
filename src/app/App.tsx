import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAddresses } from "./features/addresses/useAddresses";
import { useAuthSession } from "./features/auth/useAuthSession";
import { useCart } from "./features/cart/useCart";
import { withSelectedVariant } from "./features/cart/viewModel";
import { useCatalog } from "./features/catalog/useCatalog";
import type { ProductItem } from "./features/catalog/viewModel";
import { useCreations } from "./features/creations/useCreations";
import { useFavorites } from "./features/favorites/useFavorites";
import { useMerchantStore } from "./features/merchant/useMerchantStore";
import { useOrders } from "./features/orders/useOrders";
import { DiscoverPage } from "./features/discover/DiscoverPage";
import { CREATOR_IMGS } from "./features/discover/creatorFixtures";
import { TemplateFirstCreatePage } from "./features/creation/TemplateFirstCreatePage";
import { AIResultsView, CreatedProductView } from "./features/creation/CreationResultViews";
import { useCreationTemplate } from "./features/creation/useCreationTemplate";
import { DisplayPage } from "./features/display/DisplayPage";
import { ProductionCheckView } from "./features/production/ProductionCheckView";
import { AsyncPageFallback } from "./components/AsyncPageFallback";
import { getMarketMeta } from "./features/marketplace/model";
import type { ProfileIdentity } from "./features/profile/types";
import { PRODUCTS, productById } from "./demo/fixtures/catalog";
import {
  cacheSubEntry,
  fallbackTabForSubView,
  parseAppRoute,
  pathForMarketWorkspace,
  pathForMainTab,
  readSubEntry,
  type MainTab,
  type SubEntry,
  type SubView,
  type SubViewPayloadMap,
} from "./routes/routeTypes";
import { BottomNav } from "./shell/BottomNav";
import type { CreatedProductPayload } from "./features/creation/types";
import { AuthGate } from "./components/AuthGate";
import { PublicReadEvidenceList } from "./components/PublicReadEvidenceList";
import { PublicReadFailureDetails } from "./components/PublicReadFailureDetails";
import type { DisplayOrder } from "./utils/commerce";
import {
  appRuntimeMode,
  buildAccountStorageKey,
  buildEnvironmentStorageKey,
  presentationDemoEnabled,
  requiresCloudConfiguration,
} from "./runtime/runtimeMode";
import { isIdentityConfigured,signOut } from "./services/identity";
import { CheckCircle2, AlertTriangle, Package, RefreshCw } from "lucide-react";
import { recordConversionEvent } from "./services/conversionFunnel";
import { clientRouteGroup } from "./services/telemetry";
const ResourceMarketplacePage=lazy(()=>import("./features/marketplace/ResourceMarketplacePage").then(module=>({default:module.ResourceMarketplacePage})));
const MfaGate=lazy(()=>import("./features/auth/MfaGate").then(module=>({default:module.MfaGate})));
const CheckoutPage = lazy(() => import("./components/CheckoutPage").then(module => ({ default:module.CheckoutPage })));
const OwnedOrderDetailRoute = lazy(() => import("./features/orders/OwnedOrderDetailRoute").then(module => ({ default:module.OwnedOrderDetailRoute })));
const ProductDetailPage = lazy(() => import("./components/ProductDetailPage").then(module => ({ default:module.ProductDetailPage })));
const ContentDetailView = lazy(() => import("./features/discover/DetailViews").then(module => ({ default:module.ContentDetailView })));
const CreatorDetailView = lazy(() => import("./features/discover/DetailViews").then(module => ({ default:module.CreatorDetailView })));
const CartAuthorityFeedback = lazy(() => import("./features/cart/CartAuthorityFeedback").then(module => ({ default:module.CartAuthorityFeedback })));
const FavoriteMutationFeedback = lazy(() => import("./features/favorites/FavoriteMutationFeedback").then(module => ({ default:module.FavoriteMutationFeedback })));
const CreationAuthorityFeedback = lazy(() => import("./features/creations/CreationAuthorityFeedback").then(module => ({ default:module.CreationAuthorityFeedback })));
const ProfilePage=lazy(()=>import("./features/profile/ProfilePage").then(module=>({default:module.ProfilePage})));

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const presentationDemo = presentationDemoEnabled;
  const cloudModeEnabled = isIdentityConfigured;
  const cloudConfigurationRequired = requiresCloudConfiguration(appRuntimeMode);
  const runtimeConfigurationValid = !cloudConfigurationRequired || cloudModeEnabled;
  const catalogStorageKey = buildEnvironmentStorageKey(appRuntimeMode, "catalog-cache");
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  }, []);

  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const { session: authSession, ready: authReady, applySession: applyAuthSession } = useAuthSession({
    cloudModeEnabled,
    presentationDemo,
  });
  const [securityReadyToken,setSecurityReadyToken] = useState<string | null>(null);
  const currentUser = authSession?.user;
  const accountId = currentUser?.id ?? null;
  const hasCloudIdentity = Boolean(authSession) || presentationDemo;
  const dataEnabled = runtimeConfigurationValid
    && authReady
    && (!cloudModeEnabled || hasCloudIdentity);
  const routeScope = `${appRuntimeMode}:${accountId ?? (presentationDemo ? "demo" : "anonymous")}`;
  const demoSearch = presentationDemo ? "?demo=1" : "";
  const appRoute = parseAppRoute(location.pathname);
  const cachedSubEntry = appRoute.kind === "sub" ? readSubEntry(routeScope, appRoute, location.state) : null;
  const tab: MainTab = appRoute.kind === "main"
    ? appRoute.tab
    : appRoute.kind === "workspace"
      ? "market"
      : cachedSubEntry?.originTab ?? fallbackTabForSubView(appRoute.view);
  const profileInitialSection = appRoute.kind === "main" && appRoute.tab === "profile" ? appRoute.profileSection : 0;
  const marketWorkspace = appRoute.kind === "workspace" ? appRoute.workspace : "browse";

  const goTab = (nextTab: MainTab) => {
    if (nextTab !== "create") creationTemplate.clear();
    if (nextTab === "create") recordConversionEvent({name:"creation_started",route_group:"create",source_group:"creation"});
    navigate(`${pathForMainTab(nextTab)}${demoSearch}`);
  };
  const goProfileOrders = () => {
    navigate(`${pathForMainTab("profile", 1)}${demoSearch}`);
  };
  const goMarketWorkspace = (workspace: Parameters<typeof pathForMarketWorkspace>[0]) => {
    navigate(`${pathForMarketWorkspace(workspace)}${demoSearch}`);
  };
  const openSub = <V extends SubView>(view: V, data: SubViewPayloadMap[V], replace = false) => {
    const entry = { view, data, originTab:tab } as SubEntry<V>;
    const target = cacheSubEntry(routeScope, entry as SubEntry);
    navigate(`${target.path}${demoSearch}`, { state:target.state, replace });
  };
  const push = <V extends SubView>(view: V, data: SubViewPayloadMap[V]) => openSub(view, data);
  const replaceSub = <V extends SubView>(view: V, data: SubViewPayloadMap[V]) => openSub(view, data, true);
  const pop = () => navigate(-1);
  const goCustomize = (item: ProductItem) => {
    creationTemplate.select(item);
    recordConversionEvent({name:"creation_started",route_group:"create",source_group:"product_detail"});
    navigate(`${pathForMainTab("create")}${demoSearch}`);
  };
  const goCheckout = (items: ProductItem[], source?: string) => {recordConversionEvent({name:"checkout_started",route_group:"checkout",source_group:source==="market"?"catalog":source==="product"?"product_detail":"cart"});push("checkout", { items, source });};

  const {
    products: catalogProducts,
    loading: catalogLoading,
    error: catalogError,
    failure: catalogFailure,
    load: loadCatalog,
    nextCursor: catalogNextCursor,
    pageBusy: catalogPageBusy,
    pageFailure: catalogPageFailure,
    loadMore: loadMoreCatalog,
    evidence: catalogEvidence,
    capped: catalogCapped,
  } = useCatalog({
    catalogStorageKey,
    enabled: dataEnabled,
    onNotice: showNotice,
    presentationDemo,
  });
  const { savedIds,toggle:toggleSave,hasMore:favoriteHasMore,loadMore:loadMoreFavorites,pageBusy:favoritePageBusy,pageError:favoritePageError,busyIds:favoriteBusyIds,latestMutation:favoriteMutation,retryLatest:retryFavoriteMutation } = useFavorites({
    accountId,
    catalogLoading,
    cloudModeEnabled,
    hasCloudIdentity,
    onNotice: showNotice,
    presentationDemo,
    products: catalogProducts,
  });
  const cart = useCart({
    accountId,
    catalogLoading,
    cloudModeEnabled,
    hasCloudIdentity,
    onNotice: showNotice,
    onRequireVariant: item => push("productDetail", item),
    presentationDemo,
    products: catalogProducts,
  });
  const { items:createdProducts,save:saveCreatedProduct,hasMore:creationHasMore,loadMore:loadMoreCreations,loading:creationLoading,failure:creationFailure,pageBusy:creationPageBusy,pageFailure:creationPageFailure,evidence:creationEvidence,capped:creationCapped,reload:reloadCreations,latestMutation:creationMutation,retryLatest:retryCreationMutation } = useCreations({
    accountId,
    cloudModeEnabled,
    enabled: dataEnabled,
    hasCloudIdentity,
    onNotice: showNotice,
    presentationDemo,
  });
  const { items:addresses,create:createCheckoutAddress,refresh:refreshAddresses,readStatus:addressReadStatus,latestMutation:addressMutation } = useAddresses({
    accountId,
    catalogLoading,
    cloudModeEnabled,
    hasCloudIdentity,
    onNotice: showNotice,
    presentationDemo,
  });
  const orderController = useOrders({
    accountId,
    catalogLoading,
    cloudModeEnabled,
    hasCloudIdentity,
    onCheckoutCommitted:cart.refresh,
    onNotice: showNotice,
    presentationDemo,
    products: catalogProducts,
  });
  const { store: merchantStore, refresh: refreshMerchantStore } = useMerchantStore({
    accountId,
    enabled: dataEnabled,
    presentationDemo,
  });
  const {
    items: cartItems,
    productIds: cartIds,
    add: addToCart,
    remove: removeFromCart,
    updateQuantity: updateCartQuantity,
    busyLines: cartBusyLines,
    latestMutation: cartMutation,
    retryLatest: retryCartMutation,
    readStatus: cartReadStatus,
  } = cart;
  const orders = orderController.items;
  const ownedOrderDetailRouteActive=appRoute.kind==="sub"&&appRoute.view==="orderDetail";
  const cachedOrderDetail=cachedSubEntry?.view==="orderDetail"?cachedSubEntry.data:null;
  const creationTemplate = useCreationTemplate(catalogProducts);
  useEffect(()=>{if(catalogProducts.length)recordConversionEvent({name:"template_impression",route_group:clientRouteGroup(),source_group:"discovery",quantity:Math.min(50,catalogProducts.length)});},[catalogProducts.length]);

  const draftStorageKey = presentationDemo
    ? "atelier:demo:creation-draft"
    : currentUser
      ? buildAccountStorageKey(appRuntimeMode, currentUser.id, "creation-draft")
      : null;
  const profileIdentity: ProfileIdentity = {
    displayName: String(
      currentUser?.user_metadata?.display_name
      ?? currentUser?.user_metadata?.full_name
      ?? currentUser?.email?.split("@")[0]
      ?? (presentationDemo ? "演示用户" : cloudModeEnabled ? "用户" : "本地开发环境"),
    ),
    email: currentUser?.email ?? (presentationDemo ? undefined : "未连接真实账号"),
    avatarUrl: String(
      currentUser?.user_metadata?.avatar_url
      ?? "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&h=120&fit=crop&auto=format",
    ),
    isDemo: !currentUser,
    role:currentUser?.app_metadata?.role === "admin"
      ? "admin"
      : merchantStore ? "merchant" : "consumer",
  };

  const handleSignOut = async () => {
    try {
      await signOut();
      applyAuthSession(null);
      showNotice("已退出登录");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "退出失败，请重试");
    }
  };

  const completeCreation = async (payload: CreatedProductPayload) => {
    if (await saveCreatedProduct(payload)) {
      push("createdProduct", payload);
      return true;
    }
    return false;
  };
  const completeCheckout = async (
    order: DisplayOrder,
    items: ProductItem[],
    addressId: string,
    idempotencyKey: string,
  ) => {
    const createdOrder = await orderController.submitCheckout({
      addressId,
      fallbackOrder: order,
      idempotencyKey,
      items,
    });
    if (!createdOrder) return false;
    cart.removePurchased(items);
    replaceSub("orderDetail", createdOrder);
    return true;
  };

  const activeRouteView = appRoute.kind === "sub" ? appRoute.view : null;
  const cachedProduct = cachedSubEntry?.view === "productDetail" ? cachedSubEntry.data : null;
  const productDetailItem = appRoute.kind === "sub" && appRoute.view === "productDetail"
    ? catalogProducts.find(product => String(product.remoteId ?? product.id) === appRoute.id) ?? cachedProduct
    : null;
  const cachedCreation = cachedSubEntry?.view === "createdProduct" ? cachedSubEntry.data : null;
  const createdProductPayload = appRoute.kind === "sub" && appRoute.view === "createdProduct"
    ? createdProducts.find(payload => String(payload.item.remoteId ?? payload.item.id) === appRoute.id) ?? cachedCreation
    : null;
  const aiResultsPayload = cachedSubEntry?.view === "aiResults" ? cachedSubEntry.data : null;
  const contentDetail = cachedSubEntry?.view === "contentDetail" ? cachedSubEntry.data : null;
  const creatorDetail = cachedSubEntry?.view === "creatorDetail" ? cachedSubEntry.data : null;
  const checkoutPayload = cachedSubEntry?.view === "checkout" ? cachedSubEntry.data : null;

  if (!runtimeConfigurationValid) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background px-8 shadow-2xl">
          <div className="rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
            <AlertTriangle size={28} className="mx-auto text-amber-500" />
            <h1 className="mt-3 text-[17px] font-extrabold text-slate-950">运行环境配置不完整</h1>
            <p className="mt-2 text-[12px] leading-5 text-slate-500">
              {appRuntimeMode} 模式必须配置 OIDC 身份服务，系统已停止加载演示账号和本机订单。
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (cloudModeEnabled && !presentationDemo && !authReady) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background shadow-2xl">
          <div className="flex items-center gap-2 text-[13px] font-bold text-slate-500">
            <RefreshCw size={16} className="animate-spin" />
            正在恢复账号
          </div>
        </div>
      </div>
    );
  }

  if (cloudModeEnabled && !presentationDemo && !authSession) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
        <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
          <AuthGate />
        </div>
      </div>
    );
  }

  if (cloudModeEnabled && !presentationDemo && authSession && securityReadyToken !== authSession.access_token) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
        <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
          <Suspense fallback={<AsyncPageFallback label="正在载入安全验证"/>}><MfaGate
            session={authSession}
            onReady={()=>setSecurityReadyToken(authSession.access_token)}
            onSignedOut={()=>{ setSecurityReadyToken(null);applyAuthSession(null); }}
          /></Suspense>
        </div>
      </div>
    );
  }

  if (!presentationDemo && catalogProducts.length === 0 && !ownedOrderDetailRouteActive) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background px-8 shadow-2xl">
          <div className="rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
            {catalogLoading ? <RefreshCw size={28} className="mx-auto animate-spin text-teal-500" /> : <Package size={28} className="mx-auto text-slate-400" />}
            <h1 className="mt-3 text-[17px] font-extrabold text-slate-950">
              {catalogLoading ? "正在加载真实商品目录" : catalogError ? "商品目录加载失败" : "暂时没有已上架商品"}
            </h1>
            {catalogFailure?<div role="alert" className="mt-2 text-left text-[12px] text-rose-700"><PublicReadFailureDetails failure={catalogFailure}/></div>:<p className="mt-2 text-[12px] leading-5 text-slate-500">真实环境不会使用演示商品填充空目录。</p>}
            <div className="mt-3 text-left"><PublicReadEvidenceList evidence={catalogEvidence} label="匿名商品展示"/></div>
            {!catalogLoading && (
              <button type="button" onClick={() => void loadCatalog()} className="mt-4 min-h-11 rounded-full bg-slate-950 px-5 text-[12px] font-extrabold text-white active:bg-slate-800">
                重新加载
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-soft-ui min-h-screen flex justify-center items-start">
      <div className="app-soft-ui-shell w-full max-w-[414px] h-screen bg-background flex flex-col overflow-hidden relative"
        style={{fontFamily:"'Inter','Plus Jakarta Sans',system-ui,sans-serif"}}>

        {notice && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-slate-950/88 px-4 py-2.5 text-[12px] font-extrabold text-white shadow-[0_14px_32px_rgba(15,23,42,0.24)] backdrop-blur-xl">
            <CheckCircle2 size={15} className="text-teal-300" />
            {notice}
          </div>
        )}

        {/* sub-views render over main content, full screen */}
        {activeRouteView === "aiResults" && aiResultsPayload && (
          <AIResultsView
            payload={aiResultsPayload}
            onBack={pop}
            onSelect={selection => completeCreation({
              item: {
                ...aiResultsPayload.item,
                material: selection.material,
                price: selection.price,
                story: selection.desc,
                tag: "AI定制",
              },
              attrs: {
                ...aiResultsPayload.attrs,
                style: `${selection.label} · ${selection.style}`,
              },
            })}
          />
        )}
        {activeRouteView === "productionCheck" && (
          <ProductionCheckView onBack={pop} onContinue={() => goTab("studio")} />
        )}
        {activeRouteView === "productDetail" && productDetailItem && (
          <Suspense fallback={<AsyncPageFallback label="正在载入商品详情" />}>
            <ProductDetailPage
              item={productDetailItem}
              customizable={getMarketMeta(productDetailItem).resource === "支持定制"}
              creationCount={Math.max(getMarketMeta(productDetailItem).customCount, productDetailItem.remixes)}
              source={getMarketMeta(productDetailItem).source}
              creatorImage={CREATOR_IMGS[productDetailItem.creator] ?? CREATOR_IMGS["Zhang Wei"]}
              onBack={pop}
              onCustomize={item => goCustomize(item as ProductItem)}
              onAddToCart={item => addToCart(item as ProductItem)}
              onCheckout={items => goCheckout(items as ProductItem[], "product")}
              savedIds={savedIds}
              onToggleSave={toggleSave}
              favoriteBusy={favoriteBusyIds.has(productDetailItem.id)}
              cartBusy={[...cartBusyLines].some(key=>key.startsWith(`${productDetailItem.id}:`))}
            />
          </Suspense>
        )}
        {activeRouteView === "createdProduct" && createdProductPayload && (
          <CreatedProductView
            payload={createdProductPayload}
            onBack={() => goTab("create")}
            onBuy={item => goCheckout([item], "created")}
            onStudio={() => goTab("studio")}
            onAddToCart={addToCart}
            inCart={cartIds.includes(createdProductPayload.item.id)}
          />
        )}
        {(creationMutation||favoriteMutation||cartMutation||cartReadStatus.busy||cartReadStatus.failure)&&(
          <div className="absolute left-4 right-4 top-4 z-[99] space-y-2">
            {creationMutation&&<Suspense fallback={null}><CreationAuthorityFeedback status={creationMutation} onRetry={()=>{void retryCreationMutation();}}/></Suspense>}
            {favoriteMutation&&<Suspense fallback={null}><FavoriteMutationFeedback status={favoriteMutation} onRetry={()=>{void retryFavoriteMutation();}}/></Suspense>}
            <Suspense fallback={null}><CartAuthorityFeedback mutation={cartMutation} readStatus={cartReadStatus} onRetryMutation={()=>{void retryCartMutation();}} onRetryRead={()=>{void cart.refresh();}}/></Suspense>
          </div>
        )}
        {activeRouteView === "contentDetail" && contentDetail && (
          <Suspense fallback={<AsyncPageFallback label="正在载入内容详情" />}>
            <ContentDetailView
              item={contentDetail}
              presentationDemo={presentationDemo}
              readScope={routeScope}
              onBack={pop}
              onProduct={item => push("productDetail", item)}
              onCustomize={goCustomize}
              onBuy={item => goCheckout([item], "content")}
            />
          </Suspense>
        )}
        {activeRouteView === "creatorDetail" && creatorDetail && (
          <Suspense fallback={<AsyncPageFallback label="正在载入创作者详情" />}>
            <CreatorDetailView
              item={creatorDetail}
              onBack={pop}
              onProduct={item => push("productDetail", item)}
              onContent={item => push("contentDetail", item)}
              onCustomize={goCustomize}
            />
          </Suspense>
        )}
        {activeRouteView === "orderDetail" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入订单详情" />}>
            <OwnedOrderDetailRoute
              accountId={accountId}
              active={ownedOrderDetailRouteActive}
              cachedOrder={cachedOrderDetail}
              cloudModeEnabled={cloudModeEnabled}
              hasCloudIdentity={hasCloudIdentity}
              onBack={goProfileOrders}
              onSupport={() => showNotice("在线客服通道暂未开放，请稍后再试")}
              orders={orders}
              presentationDemo={presentationDemo}
              products={catalogProducts}
              routeId={appRoute.kind==="sub"&&appRoute.view==="orderDetail"?appRoute.id:null}
              onBuyAgain={currentOrder => {
                const lineItems = (currentOrder.lines ?? []).flatMap(line => {
                  const product = line.productId ? catalogProducts.find(item => item.id === line.productId) : undefined;
                  if (!product) return [];
                  const variant = line.variantId ? product.variants?.find(item => item.id === line.variantId) : undefined;
                  if (line.variantId && !variant) return [];
                  const selected = variant ? withSelectedVariant(product, variant) : product;
                  return [{ ...selected, quantity:line.quantity }];
                });
                const repeatItems = lineItems.length ? lineItems : (currentOrder.itemIds ?? [])
                  .map(id => catalogProducts.find(product => product.id === id))
                  .filter((item): item is ProductItem => Boolean(item));
                if (repeatItems.length) goCheckout(repeatItems, "reorder");
                else goTab("market");
              }}
            />
          </Suspense>
        )}
        {activeRouteView === "checkout" && checkoutPayload && (
          <Suspense fallback={<AsyncPageFallback label="正在载入结算页面" />}>
            <CheckoutPage
              payload={checkoutPayload}
              fallbackItem={PRODUCTS[0]}
              addresses={addresses}
              onBack={pop}
              onDone={(order, addressId, idempotencyKey) => completeCheckout(order, checkoutPayload.items, addressId, idempotencyKey)}
              onCustomize={item => goCustomize(item as ProductItem)}
              onCreateAddress={createCheckoutAddress}
              addressReadStatus={addressReadStatus}
              addressMutation={addressMutation}
              onRetryAddresses={()=>{void refreshAddresses();}}
            />
          </Suspense>
        )}

        {/* Keep the current tab mounted behind detail views so return restores its exact state. */}
        <div className={`${activeRouteView === null ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
            <div className="flex-1 overflow-hidden relative">
              {tab === "discover" && (
                <DiscoverPage
                  products={catalogProducts}
                  fallbackProducts={PRODUCTS}
                  getProductById={productById}
                  onNavigate={goTab}
                  onDetail={item => push("productDetail", item)}
                  onCustomize={goCustomize}
                  onContentDetail={item => push("contentDetail", item)}
                  onCreatorDetail={item => push("creatorDetail", item)}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  readScope={routeScope}
                />
              )}
              {tab === "create" && (
                <TemplateFirstCreatePage
                  key={draftStorageKey ?? "creation-draft-disabled"}
                  onComplete={completeCreation}
                  template={creationTemplate.template}
                  products={catalogProducts}
                  fallbackProduct={PRODUCTS[0]}
                  draftStorageKey={draftStorageKey}
                />
              )}
              {tab === "studio"  && (
                <DisplayPage
                  key={`display:${routeScope}`}
                  createdProducts={createdProducts}
                  cartItems={cartItems}
                  cartIds={cartIds}
                  onNavigate={goTab}
                  onAddToCart={addToCart}
                  onBuy={items => goCheckout(items, "studio")}
                />
              )}
              {tab === "market"  && (
                <Suspense fallback={<AsyncPageFallback label="正在载入市场"/>}><ResourceMarketplacePage
                  workspace={marketWorkspace}
                  products={catalogProducts}
                  catalogLoading={catalogLoading}
                  catalogError={catalogError}
                  catalogFailure={catalogFailure}
                  catalogNextCursor={catalogNextCursor}
                  catalogPageBusy={catalogPageBusy}
                  catalogPageFailure={catalogPageFailure}
                  catalogEvidence={catalogEvidence}
                  catalogCapped={catalogCapped}
                  merchantStore={merchantStore}
                  canReviewStores={authSession?.user.app_metadata?.role === "admin"}
                  onWorkspaceNavigate={goMarketWorkspace}
                  onStoreChanged={refreshMerchantStore}
                  onRefreshCatalog={loadCatalog}
                  onLoadMoreCatalog={loadMoreCatalog}
                  onDetail={item => push("productDetail", item)}
                  onNavigate={goTab}
                  onCustomize={goCustomize}
                  onCheckout={items => goCheckout(items, "market")}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  cartIds={cartIds}
                  cartItems={cartItems}
                  cartBusyLines={cartBusyLines}
                  onAddToCart={addToCart}
                  onRemoveFromCart={removeFromCart}
                  onQuantityChange={updateCartQuantity}
                /></Suspense>
              )}
              {tab === "profile" && (
                <Suspense fallback={<AsyncPageFallback label="正在载入个人中心"/>}><ProfilePage
                  key={`profile-${profileInitialSection}`}
                  orders={orders}
                  createdProducts={createdProducts}
                  products={catalogProducts}
                  initialSection={profileInitialSection}
                  onOrder={order => push("orderDetail",order)}
                  onCustomize={goCustomize}
                  onNavigate={goTab}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  orderHasMore={orderController.orderHasMore}
                  orderPageBusy={orderController.orderPageBusy}
                  orderPageError={orderController.orderPageError}
                  onLoadMoreOrders={() => void orderController.loadMoreOrders()}
                  creationHasMore={creationHasMore}
                  creationLoading={creationLoading}
                  creationFailure={creationFailure}
                  creationPageBusy={creationPageBusy}
                  creationPageFailure={creationPageFailure}
                  creationEvidence={creationEvidence}
                  creationCapped={creationCapped}
                  onReloadCreations={() => void reloadCreations()}
                  onLoadMoreCreations={() => void loadMoreCreations()}
                  favoriteHasMore={favoriteHasMore}
                  favoritePageBusy={favoritePageBusy}
                  favoritePageError={favoritePageError}
                  onLoadMoreFavorites={() => void loadMoreFavorites()}
                  identity={profileIdentity}
                  includeDemoAssets={presentationDemo}
                  onSignOut={() => void handleSignOut()}
                /></Suspense>
              )}
            </div>
            <BottomNav active={tab} onNavigate={goTab} cartCount={cartItems.reduce((sum, item) => sum + (item.quantity ?? 1), 0)} />
        </div>
      </div>
    </div>
  );
}
