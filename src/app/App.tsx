import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { createAddress, listAddresses } from "./features/addresses/api";
import type { ApiAddress } from "./features/addresses/types";
import { listCreations, saveCreation } from "./features/creations/api";
import { addFavorite, listFavorites, removeFavorite } from "./features/favorites/api";
import { getMerchantStore } from "./features/merchant/api";
import type { MerchantStore } from "./features/merchant/types";
import { createOrder as createOrderRecord, listOrders } from "./features/orders/api";
import {
  addCartItem,
  listCart,
  removeCartItem,
  updateCartItem,
} from "./features/cart/api";
import { apiCartItemsToCartLines, cartLineKey } from "./features/cart/mapper";
import type { CartLineState } from "./features/cart/types";
import { listProducts } from "./features/catalog/api";
import type { ProductVariant } from "./features/catalog/types";
import type { ProductItem } from "./features/catalog/viewModel";
import { DiscoverPage } from "./features/discover/DiscoverPage";
import { ContentDetailView, CreatorDetailView } from "./features/discover/DetailViews";
import { CREATOR_IMGS } from "./features/discover/creatorFixtures";
import { TemplateFirstCreatePage } from "./features/creation/TemplateFirstCreatePage";
import { AIResultsView, CreatedProductView } from "./features/creation/CreationResultViews";
import { isValidCreationPayload } from "./features/creation/validation";
import { DisplayPage } from "./features/display/DisplayPage";
import { ProductionCheckView } from "./features/production/ProductionCheckView";
import { AsyncPageFallback, ResourceMarketplacePage } from "./features/marketplace/ResourceMarketplacePage";
import { apiProductToItem, getMarketMeta, initialCatalog } from "./features/marketplace/model";
import { ProfilePage } from "./features/profile/ProfilePage";
import type { ProfileIdentity } from "./features/profile/types";
import { DEMO_ORDERS, readDemoOrders } from "./demo/fixtures/orders";
import { PRODUCTS, productById } from "./demo/fixtures/catalog";
import {
  cacheSubEntry,
  fallbackTabForSubView,
  parseAppRoute,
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
import { mergeCloudProductIds } from "./utils/catalogSync";
import { apiOrderToDisplayOrder, type DisplayOrder } from "./utils/commerce";
import { readStored } from "./utils/localStorage";
import {
  appRuntimeMode,
  buildAccountStorageKey,
  buildEnvironmentStorageKey,
  presentationDemoEnabled,
  requiresCloudConfiguration,
} from "./runtime/runtimeMode";
import {
  getCurrentSession,
  isSupabaseConfigured,
  onAuthStateChange,
  signOut as signOutSupabase,
  type AuthSession,
} from "./services/supabase";
import { CheckCircle2, AlertTriangle, Package, RefreshCw } from "lucide-react";
const CheckoutPage = lazy(() => import("./components/CheckoutPage").then(module => ({ default:module.CheckoutPage })));
const OrderDetailPage = lazy(() => import("./components/OrderDetailPage").then(module => ({ default:module.OrderDetailPage })));
const ProductDetailPage = lazy(() => import("./components/ProductDetailPage").then(module => ({ default:module.ProductDetailPage })));

function initialCartLines(): CartLineState[] {
  const stored = readStored<CartLineState[]>("atelier.demo.cartLines", []);
  const validStored = stored.filter(line => line && typeof line.productId === "number" && Number.isInteger(line.quantity) && line.quantity > 0);
  if (validStored.length) return validStored.map(line => ({ ...line, key:cartLineKey(line.productId, line.variantId), quantity:Math.min(line.quantity, 99) }));
  const legacyIds = readStored<number[]>("atelier.demo.cart", [1, 8, 30, 20]);
  const legacyVariants = readStored<Record<number, string>>("atelier.demo.cartVariants", {});
  return legacyIds.map(productId => ({
    key: cartLineKey(productId, legacyVariants[productId]),
    productId,
    variantId: legacyVariants[productId],
    quantity: 1,
  }));
}

function withSelectedVariant(item: ProductItem, variant: ProductVariant): ProductItem {
  const attributes = Object.values(variant.attributes || {}).filter(Boolean).join(" / ");
  return {
    ...item,
    selectedVariant: variant,
    price: `¥${Number(variant.price).toLocaleString("zh-CN")}`,
    size: attributes || variant.name,
  };
}

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const presentationDemo = presentationDemoEnabled;
  const cloudModeEnabled = isSupabaseConfigured;
  const cloudConfigurationRequired = requiresCloudConfiguration(appRuntimeMode);
  const runtimeConfigurationValid = !cloudConfigurationRequired || cloudModeEnabled;
  const catalogStorageKey = buildEnvironmentStorageKey(appRuntimeMode, "catalog-cache");
  const [createTemplate, setCreateTemplate] = useState<ProductItem | null>(productById(53));
  const [savedIds, setSavedIds] = useState<Set<number>>(() => presentationDemo
    ? new Set(readStored<number[]>("atelier.demo.saved", [1, 4, 6]))
    : new Set<number>());
  const [cartLines, setCartLines] = useState<CartLineState[]>(() => presentationDemo ? initialCartLines() : []);
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>(() =>
    presentationDemo
      ? readStored<CreatedProductPayload[]>("atelier.demo.creations", []).filter(isValidCreationPayload)
      : [],
  );
  const [orders, setOrders] = useState<DisplayOrder[]>(() => presentationDemo ? readDemoOrders() : []);
  const [addresses, setAddresses] = useState<ApiAddress[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authReady, setAuthReady] = useState(presentationDemo || !cloudModeEnabled);
  const [merchantStore, setMerchantStore] = useState<MerchantStore | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<ProductItem[]>(() => initialCatalog(presentationDemo, catalogStorageKey));
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accountUserIdRef = useRef<string | null>(null);
  const hasCloudIdentity = Boolean(authSession) || presentationDemo;
  const cartIds = [...new Set(cartLines.map(line => line.productId))];
  const currentUser = authSession?.user;
  const routeScope = `${appRuntimeMode}:${currentUser?.id ?? (presentationDemo ? "demo" : "anonymous")}`;
  const demoSearch = presentationDemo ? "?demo=1" : "";
  const appRoute = parseAppRoute(location.pathname);
  const cachedSubEntry = appRoute.kind === "sub" ? readSubEntry(routeScope, appRoute, location.state) : null;
  const tab: MainTab = appRoute.kind === "main"
    ? appRoute.tab
    : cachedSubEntry?.originTab ?? fallbackTabForSubView(appRoute.view);
  const profileInitialSection = appRoute.kind === "main" && appRoute.tab === "profile" ? appRoute.profileSection : 0;

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  }, []);

  const resetAccountAssets = useCallback(() => {
    if (presentationDemo) return;
    setSavedIds(new Set());
    setCartLines([]);
    setCreatedProducts([]);
    setOrders([]);
    setAddresses([]);
    setMerchantStore(null);
  }, [presentationDemo]);

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.saved", JSON.stringify([...savedIds]));
  }, [presentationDemo, savedIds]);
  useEffect(() => {
    if (!presentationDemo) return;
    window.localStorage.setItem("atelier.demo.cartLines", JSON.stringify(cartLines));
    window.localStorage.setItem("atelier.demo.cart", JSON.stringify([...new Set(cartLines.map(line => line.productId))]));
  }, [cartLines, presentationDemo]);
  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.creations", JSON.stringify(createdProducts));
  }, [createdProducts, presentationDemo]);
  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.orders", JSON.stringify(orders));
  }, [orders, presentationDemo]);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const applyAuthSession = useCallback((session: AuthSession | null) => {
    const nextUserId = session?.user.id ?? null;
    if (accountUserIdRef.current !== nextUserId) {
      accountUserIdRef.current = nextUserId;
      resetAccountAssets();
    }
    setAuthSession(session);
  }, [resetAccountAssets]);

  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;

    let active = true;
    getCurrentSession()
      .then(session => {
        if (active) applyAuthSession(session);
      })
      .catch(() => {
        if (active) applyAuthSession(null);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    const unsubscribe = onAuthStateChange((_event, session) => {
      if (!active) return;
      applyAuthSession(session);
      setAuthReady(true);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [applyAuthSession, cloudModeEnabled, presentationDemo]);

  useEffect(() => {
    if (!runtimeConfigurationValid || !authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    let active = true;
    listCreations<CreatedProductPayload>()
      .then(remoteItems => {
        if (!active) return;
        const validRemoteItems = remoteItems.filter(isValidCreationPayload);
        setCreatedProducts(localItems => presentationDemo
          ? [
              ...validRemoteItems,
              ...localItems.filter(local => !validRemoteItems.some(remote => remote.item.id === local.item.id)),
            ]
          : validRemoteItems);
      })
      .catch(() => {
        if (active && !presentationDemo) showNotice("账号作品加载失败，请稍后重试");
      });
    return () => { active = false; };
  }, [authReady, authSession?.user.id, cloudModeEnabled, hasCloudIdentity, presentationDemo, runtimeConfigurationValid, showNotice]);

  const refreshMerchantStore = useCallback(async () => {
    if (!runtimeConfigurationValid || !authReady || (cloudModeEnabled && !hasCloudIdentity)) {
      setMerchantStore(null);
      return;
    }
    const requestUserId = authSession?.user.id ?? null;
    try {
      const store = await getMerchantStore();
      if (presentationDemo || accountUserIdRef.current === requestUserId) setMerchantStore(store);
    } catch {
      if (presentationDemo || accountUserIdRef.current === requestUserId) setMerchantStore(null);
    }
  }, [authReady, authSession?.user.id, cloudModeEnabled, hasCloudIdentity, presentationDemo, runtimeConfigurationValid]);

  useEffect(() => { void refreshMerchantStore(); }, [refreshMerchantStore]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const remoteProducts = (await listProducts()).map(apiProductToItem);
      setCatalogProducts(remoteProducts);
      if (!presentationDemo) window.localStorage.setItem(catalogStorageKey, JSON.stringify(remoteProducts));
    } catch (error) {
      const message = error instanceof Error ? error.message : "商品目录加载失败";
      setCatalogError(message);
      if (!presentationDemo) showNotice("商品目录加载失败，未使用演示商品替代");
    } finally {
      setCatalogLoading(false);
    }
  }, [catalogStorageKey, presentationDemo, showNotice]);

  useEffect(() => {
    if (!runtimeConfigurationValid || !authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    void loadCatalog();
  }, [authReady, authSession?.user.id, cloudModeEnabled, hasCloudIdentity, loadCatalog, runtimeConfigurationValid]);

  useEffect(() => {
    setCreateTemplate(current => current
      ? catalogProducts.find(product => product.id === current.id) ?? current
      : current);
  }, [catalogProducts]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listFavorites(), listCart()])
      .then(([favorites, cart]) => {
        if (!active) return;
        setSavedIds(current => new Set(mergeCloudProductIds(
          presentationDemo ? [...current] : [],
          favorites.map(item => item.product_id),
          catalogProducts,
        )));
        const cloudLines = apiCartItemsToCartLines(cart, catalogProducts);
        setCartLines(current => presentationDemo
          ? [
              ...cloudLines,
              ...current.filter(line => !cloudLines.some(cloudLine => cloudLine.key === line.key)),
            ]
          : cloudLines);
      })
      .catch(() => {
        if (active) showNotice("账号收藏与购物车加载失败，请稍后重试");
      });

    return () => { active = false; };
  }, [authReady, authSession?.user.id, catalogLoading, catalogProducts, cloudModeEnabled, hasCloudIdentity, presentationDemo, showNotice]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listAddresses(), listOrders()])
      .then(([remoteAddresses, remoteOrders]) => {
        if (!active) return;
        const cloudOrders = remoteOrders.map(order => apiOrderToDisplayOrder(order, catalogProducts));
        setAddresses(remoteAddresses);
        setOrders(presentationDemo
          ? [
              ...cloudOrders,
              ...DEMO_ORDERS.filter(demoOrder => !cloudOrders.some(order => order.id === demoOrder.id)),
            ]
          : cloudOrders);
      })
      .catch(() => {
        if (active) showNotice("账号地址与订单加载失败，请稍后重试");
      });

    return () => { active = false; };
  }, [authReady, authSession?.user.id, catalogLoading, catalogProducts, cloudModeEnabled, hasCloudIdentity, presentationDemo, showNotice]);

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
  };

  const handleSignOut = async () => {
    try {
      await signOutSupabase();
      applyAuthSession(null);
      showNotice("已退出登录");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "退出失败，请重试");
    }
  };

  const goTab = (t: MainTab) => {
    if (t !== "create") setCreateTemplate(null);
    navigate(`${pathForMainTab(t)}${demoSearch}`);
  };
  const goProfileOrders = () => {
    navigate(`${pathForMainTab("profile", 1)}${demoSearch}`);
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
    setCreateTemplate(item);
    navigate(`${pathForMainTab("create")}${demoSearch}`);
  };
  const goCheckout = (items: ProductItem[], source?: string) => push("checkout", { items, source });
  const findProduct = (id: number) => catalogProducts.find(product => product.id === id);
  const toggleSave = async (id: number) => {
    const removing = savedIds.has(id);
    const product = findProduct(id);
    setSavedIds(s => {
      const n = new Set(s);
      if (removing) n.delete(id);
      else n.add(id);
      return n;
    });
    if (!product?.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice(removing ? "已取消收藏（仅保存在本机）" : "已加入收藏（仅保存在本机）");
      return;
    }
    try {
      await (removing ? removeFavorite(product.remoteId) : addFavorite(product.remoteId));
      showNotice(removing ? "已取消收藏并同步" : "已加入收藏并同步");
    } catch {
      setSavedIds(current => {
        const next = new Set(current);
        if (removing) next.add(id);
        else next.delete(id);
        return next;
      });
      showNotice("收藏同步失败，操作已撤销，请稍后重试");
    }
  };
  const addToCart = async (item: ProductItem) => {
    const variant = item.selectedVariant;
    if (item.variants?.length && !variant) {
      showNotice("请先选择颜色、尺码等商品规格");
      push("productDetail", item);
      return;
    }
    if (variant && variant.stock <= 0) {
      showNotice("当前规格暂时缺货");
      return;
    }
    const key = cartLineKey(item.id, variant?.id);
    if (cartLines.some(line => line.key === key)) {
      showNotice("该规格已在购物车中，可在购物车调整数量");
      return;
    }
    const line: CartLineState = { key, productId:item.id, variantId:variant?.id, quantity:1 };
    setCartLines(lines => [line, ...lines]);
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已加入购物车（仅保存在本机）");
      return;
    }
    try {
      const created = await addCartItem({ productId: item.remoteId, variantId: variant?.id, quantity: 1, customization: variant?.attributes });
      setCartLines(lines => lines.map(current => current.key === key ? { ...current, remoteCartId:created.id } : current));
      showNotice("已加入购物车并同步");
    } catch {
      setCartLines(lines => lines.filter(current => current.key !== key));
      showNotice("购物车同步失败，操作已撤销，请稍后重试");
    }
  };
  const removeFromCart = async (item: ProductItem) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    setCartLines(lines => lines.filter(line => line.key !== key));
    if (!previous.remoteCartId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已移出购物车（仅保存在本机）");
      return;
    }
    try {
      await removeCartItem(previous.remoteCartId);
      showNotice("已移出购物车并同步");
    } catch {
      setCartLines(lines => lines.some(line => line.key === key) ? lines : [previous, ...lines]);
      showNotice("购物车同步失败，操作已撤销，请稍后重试");
    }
  };
  const updateCartQuantity = async (item: ProductItem, requestedQuantity: number) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    const maxQuantity = Math.min(item.selectedVariant?.stock ?? 99, 99);
    const quantity = Math.max(1, Math.min(requestedQuantity, maxQuantity));
    if (quantity === previous.quantity) return;
    setCartLines(lines => lines.map(line => line.key === key ? { ...line, quantity } : line));
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) return;
    try {
      const updated = previous.remoteCartId
        ? await updateCartItem(previous.remoteCartId, { quantity, customization:item.selectedVariant?.attributes })
        : await addCartItem({ productId:item.remoteId, variantId:item.selectedVariant?.id, quantity, customization:item.selectedVariant?.attributes });
      setCartLines(lines => lines.map(line => line.key === key ? { ...line, remoteCartId:updated.id } : line));
    } catch (caught) {
      setCartLines(lines => lines.map(line => line.key === key ? previous : line));
      showNotice(caught instanceof Error ? caught.message : "数量更新失败，已恢复原数量");
    }
  };
  const completeCreation = async (payload: CreatedProductPayload) => {
    if (presentationDemo) {
      setCreatedProducts(items => [payload, ...items.filter(item => item.item.id !== payload.item.id)]);
      void saveCreation(payload).catch(() => undefined);
      showNotice("演示作品已保存到本机");
      push("createdProduct", payload);
      return true;
    }
    if (!cloudModeEnabled || !hasCloudIdentity) {
      showNotice("未连接真实作品服务，草稿已保留");
      return false;
    }
    try {
      await saveCreation(payload);
      setCreatedProducts(items => [payload, ...items.filter(item => item.item.id !== payload.item.id)]);
      showNotice("作品已保存到我的创作");
      push("createdProduct", payload);
      return true;
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "作品保存失败，草稿已保留");
      return false;
    }
  };
  const createCheckoutAddress = async (input: Omit<ApiAddress, "id">) => {
    const created = await createAddress(input);
    setAddresses(current => [
      created,
      ...current
        .filter(address => address.id !== created.id)
        .map(address => created.is_default ? { ...address, is_default:false } : address),
    ]);
    showNotice("收货地址已保存到账号");
    return created;
  };
  const completeCheckout = async (
    order: DisplayOrder,
    items: ProductItem[],
    addressId: string,
    paymentMethod: "wechat" | "alipay",
    idempotencyKey: string,
  ) => {
    if (items.some(item => item.cartIssue)) {
      showNotice("购物车中有失效规格或库存不足，请先处理");
      return false;
    }
    if (items.some(item => item.variants?.length && !item.selectedVariant)) {
      showNotice("订单中有商品尚未选择规格，请返回商品详情选择");
      return false;
    }
    const remoteItems = items.filter(item => item.remoteId);
    if (cloudModeEnabled) {
      if (!hasCloudIdentity) {
        showNotice("登录状态已失效，请重新登录后提交订单");
        return false;
      }
      if (remoteItems.length !== items.length || remoteItems.length === 0) {
        showNotice("订单中包含尚未上架的演示商品，暂时无法提交");
        return false;
      }
      try {
        const created = await createOrderRecord(
          {
            items: remoteItems.map(item => ({
              product_id: item.remoteId!,
              variant_id: item.selectedVariant?.id,
              quantity: item.quantity ?? 1,
              customization: { material:item.material, size:item.size, variant_name:item.selectedVariant?.name, ...(item.selectedVariant?.attributes || {}) },
            })),
            addressId,
            note: `支付偏好：${paymentMethod === "wechat" ? "微信支付" : "支付宝"}`,
          },
          idempotencyKey,
        );
        const syncedOrder = apiOrderToDisplayOrder(created, catalogProducts);
        setOrders(existing => [syncedOrder, ...existing.filter(item => item.id !== syncedOrder.id)]);
        const purchasedKeys = new Set(items.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
        setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
        showNotice("订单已提交并同步，当前状态为待支付");
        replaceSub("orderDetail", syncedOrder);
        return true;
      } catch (caught) {
        showNotice(caught instanceof Error ? caught.message : "订单提交失败，请稍后重试");
        return false;
      }
    }

    if (!presentationDemo) {
      showNotice("当前环境未连接真实订单服务，无法提交订单");
      return false;
    }

    setOrders(existing => [order, ...existing.filter(item => item.id !== order.id)]);
    const purchasedKeys = new Set(items.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
    setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
    showNotice("已创建本机演示订单");
    replaceSub("orderDetail", order);
    return true;
  };
  const cartItems = cartLines
    .map<ProductItem | undefined>(line => {
      const product = catalogProducts.find(item => item.id === line.productId);
      const variant = product?.variants?.find(item => item.id === line.variantId);
      const selected = product && variant ? withSelectedVariant(product, variant) : product;
      const cartIssue = line.variantId && !variant
        ? "variant_unavailable"
        : variant && line.quantity > variant.stock ? "stock_shortage" : undefined;
      return selected ? { ...selected, cartLineId:line.key, remoteCartId:line.remoteCartId, quantity:line.quantity, cartIssue } : undefined;
    })
    .filter((item): item is ProductItem => Boolean(item));

  const subView = appRoute.kind === "sub" ? appRoute.view : null;
  const cachedProduct = cachedSubEntry?.view === "productDetail" ? cachedSubEntry.data : null;
  const productDetailItem = appRoute.kind === "sub" && appRoute.view === "productDetail"
    ? catalogProducts.find(product => String(product.remoteId ?? product.id) === appRoute.id) ?? cachedProduct
    : null;
  const cachedCreation = cachedSubEntry?.view === "createdProduct" ? cachedSubEntry.data : null;
  const createdProductPayload = appRoute.kind === "sub" && appRoute.view === "createdProduct"
    ? createdProducts.find(payload => String(payload.item.remoteId ?? payload.item.id) === appRoute.id) ?? cachedCreation
    : null;
  const aiResultsPayload = cachedSubEntry?.view === "aiResults" ? cachedSubEntry.data : null;
  const orderDetail = appRoute.kind === "sub" && appRoute.view === "orderDetail"
    ? orders.find(order => order.id === appRoute.id) ?? (cachedSubEntry?.view === "orderDetail" ? cachedSubEntry.data : null)
    : null;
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
              {appRuntimeMode} 模式必须配置 Supabase 地址与公开密钥，系统已停止加载演示账号和本机订单。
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
          <AuthGate onSession={applyAuthSession} />
        </div>
      </div>
    );
  }

  if (!presentationDemo && catalogProducts.length === 0) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background px-8 shadow-2xl">
          <div className="rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
            {catalogLoading ? <RefreshCw size={28} className="mx-auto animate-spin text-teal-500" /> : <Package size={28} className="mx-auto text-slate-400" />}
            <h1 className="mt-3 text-[17px] font-extrabold text-slate-950">
              {catalogLoading ? "正在加载真实商品目录" : catalogError ? "商品目录加载失败" : "暂时没有已上架商品"}
            </h1>
            <p className="mt-2 text-[12px] leading-5 text-slate-500">
              {catalogError || "真实环境不会使用演示商品填充空目录。"}
            </p>
            {!catalogLoading && (
              <button type="button" onClick={() => void loadCatalog()} className="mt-4 h-10 rounded-full bg-slate-950 px-5 text-[12px] font-extrabold text-white">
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
        {subView === "aiResults" && aiResultsPayload && (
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
        {subView === "productionCheck" && (
          <ProductionCheckView onBack={pop} onContinue={() => goTab("studio")} />
        )}
        {subView === "productDetail" && productDetailItem && (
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
            />
          </Suspense>
        )}
        {subView === "createdProduct" && createdProductPayload && (
          <CreatedProductView
            payload={createdProductPayload}
            onBack={() => goTab("create")}
            onBuy={item => goCheckout([item], "created")}
            onStudio={() => goTab("studio")}
            onAddToCart={addToCart}
            inCart={cartIds.includes(createdProductPayload.item.id)}
          />
        )}
        {subView === "contentDetail" && contentDetail && (
          <ContentDetailView
            item={contentDetail}
            onBack={pop}
            onProduct={item => push("productDetail", item)}
            onCustomize={goCustomize}
            onBuy={item => goCheckout([item], "content")}
          />
        )}
        {subView === "creatorDetail" && creatorDetail && (
          <CreatorDetailView
            item={creatorDetail}
            onBack={pop}
            onProduct={item => push("productDetail", item)}
            onContent={item => push("contentDetail", item)}
            onCustomize={goCustomize}
          />
        )}
        {subView === "orderDetail" && orderDetail && (
          <Suspense fallback={<AsyncPageFallback label="正在载入订单详情" />}>
            <OrderDetailPage
              order={orderDetail}
              onBack={goProfileOrders}
              onSupport={() => showNotice("在线客服已接入，请描述你的问题")}
              onShare={() => showNotice("订单分享链接已准备")}
              onBuyAgain={() => {
                const currentOrder = orderDetail;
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
        {subView === "checkout" && checkoutPayload && (
          <Suspense fallback={<AsyncPageFallback label="正在载入结算页面" />}>
            <CheckoutPage
              payload={checkoutPayload}
              fallbackItem={PRODUCTS[0]}
              addresses={addresses}
              onBack={pop}
              onDone={(order, addressId, paymentMethod, idempotencyKey) => completeCheckout(order, checkoutPayload.items, addressId, paymentMethod, idempotencyKey)}
              onCustomize={item => goCustomize(item as ProductItem)}
              onCreateAddress={createCheckoutAddress}
            />
          </Suspense>
        )}

        {/* Keep the current tab mounted behind detail views so return restores its exact state. */}
        <div className={`${subView === null ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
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
                />
              )}
              {tab === "create" && (
                <TemplateFirstCreatePage
                  key={draftStorageKey ?? "creation-draft-disabled"}
                  onComplete={completeCreation}
                  template={createTemplate}
                  products={catalogProducts}
                  fallbackProduct={PRODUCTS[0]}
                  draftStorageKey={draftStorageKey}
                />
              )}
              {tab === "studio"  && (
                <DisplayPage
                  createdProducts={createdProducts}
                  cartItems={cartItems}
                  cartIds={cartIds}
                  onNavigate={goTab}
                  onAddToCart={addToCart}
                  onBuy={items => goCheckout(items, "studio")}
                />
              )}
              {tab === "market"  && (
                <ResourceMarketplacePage
                  products={catalogProducts}
                  catalogLoading={catalogLoading}
                  catalogError={catalogError}
                  merchantStore={merchantStore}
                  canReviewStores={authSession?.user.app_metadata?.role === "admin"}
                  onStoreChanged={refreshMerchantStore}
                  onRefreshCatalog={loadCatalog}
                  onDetail={item => push("productDetail", item)}
                  onNavigate={goTab}
                  onCustomize={goCustomize}
                  onCheckout={items => goCheckout(items, "market")}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  cartIds={cartIds}
                  cartItems={cartItems}
                  onAddToCart={addToCart}
                  onRemoveFromCart={removeFromCart}
                  onQuantityChange={updateCartQuantity}
                />
              )}
              {tab === "profile" && (
                <ProfilePage
                  key={`profile-${profileInitialSection}`}
                  orders={orders}
                  createdProducts={createdProducts}
                  products={catalogProducts}
                  initialSection={profileInitialSection}
                  onOrder={order => push("orderDetail", order)}
                  onCustomize={goCustomize}
                  onNavigate={goTab}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  identity={profileIdentity}
                  includeDemoAssets={presentationDemo}
                  onSignOut={() => void handleSignOut()}
                />
              )}
            </div>
            <BottomNav active={tab} onNavigate={goTab} cartCount={cartItems.reduce((sum, item) => sum + (item.quantity ?? 1), 0)} />
        </div>
      </div>
    </div>
  );
}
