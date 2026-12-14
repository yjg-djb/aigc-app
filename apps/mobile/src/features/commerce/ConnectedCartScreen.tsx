import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { assertCartDeletionAuthority, assertCartMutationAuthority } from "../../shared/commerce/commerceMutationAuthority.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import { cartReferenceTotal, formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes.ts";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { cartCopy as copy } from "../../shared/messages/cart";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AppModal } from "../../shared/ui/AppModal";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useToast } from "../../shared/ui/toastContext.ts";
import { PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen.tsx";
import { CartMutationFeedbackView } from "./CartMutationFeedback.tsx";
import { CartProductRow } from "./CartProductRow";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { DesignerCartPanel } from "./DesignerCartPanel.tsx";
import { useCommerceMutationController, type CommerceMutationController } from "./useCommerceMutationController.ts";
import { useCommerceAddresses, useCommerceCart } from "./useCommerceReads.ts";

type CartFilter = "all" | "custom" | "invalid";

type StoreCartGroup = {
  readonly key: string;
  readonly storeId: string | null;
  readonly storeName: string;
  readonly items: readonly CommerceCartItem[];
};

function invalidReasonText(item: CommerceCartItem): string {
  const product = item.product;
  if (!product) return copy.invalidHint;
  if (product.availabilityReason === "insufficient_stock" && typeof product.stock === "number" && product.stock > 0) {
    return `库存仅剩 ${product.stock} 件（当前 ${item.quantity} 件），可调减数量后结算`;
  }
  if (product.availabilityReason === "variant_required") return "商品需重新选择必选规格后方可结算";
  if (product.availabilityReason === "variant_unavailable") return "所选规格已失效，请重新选品或清理";
  if (product.availabilityReason === "out_of_stock") return "当前规格暂时无货，可清理或稍后再试";
  if (product.availabilityReason === "product_or_store_unavailable") return "商品已下架或商家当前不可交易";
  return copy.invalidHint;
}

function isItemAvailable(item: CommerceCartItem): boolean {
  if (item.product === null) return false;
  if (item.product.available === false) return false;
  if (typeof item.product.stock === "number" && item.product.stock < item.quantity) return false;
  return true;
}

function groupCartItemsByStore(items: readonly CommerceCartItem[]): readonly StoreCartGroup[] {
  const groups: { key: string; storeId: string | null; storeName: string; items: CommerceCartItem[] }[] = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  for (const item of items) {
    const storeId = item.product?.storeId ?? null;
    const storeName = item.product?.storeName?.trim() || copy.defaultStore;
    const key = storeId ?? `name:${storeName}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, storeId, storeName, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

/** Approved Scheme C1: Store-grouped white cards, top count + default address strip, spec pills & real service tags, dual-mode batch delete footer. */
export function ConnectedCartScreen({ onBack, onCheckout, onMarket, onOpenProduct, onOpenAddresses, onOpenDesign, initialDesigner = false }: {
  readonly onBack: () => void; readonly onCheckout: (selectedItemIds?: readonly string[]) => void; readonly onMarket: () => void;
  readonly onOpenProduct?: (productId: string) => void;
  readonly onOpenAddresses?: () => void;
  readonly onOpenDesign?: (item: DesignerCartItem) => void; readonly initialDesigner?: boolean;
}) {
  const session = useMobileSession(), { fontScale } = useWindowDimensions();
  const toast = useToast();
  const cart = useCommerceCart();
  const addresses = useCommerceAddresses();
  const mutation = useCommerceMutationController(session.sessionBinding, cart.authorityReceiver);
  const [managing, setManaging] = useState(false);
  const [filter, setFilter] = useState<CartFilter>("all");
  const [batchBusy, setBatchBusy] = useState(false);
  const [activeStore, setActiveStore] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(() => new Set());

  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);
  const controlsLocked = mutation.busy || mutation.canRetrySameKey || batchBusy;
  const items = useMemo(() => cart.state.status === "content" ? cart.state.data.items : [], [cart.state]);
  const activeItems = useMemo(() => items.filter(isItemAvailable), [items]);
  const invalidItems = useMemo(() => items.filter(item => !isItemAvailable(item)), [items]);
  const customizableCount = useMemo(() => activeItems.filter(item => item.product?.customizable === true).length, [activeItems]);
  const totalCartQuantity = useMemo(() => activeItems.reduce((sum, item) => sum + item.quantity, 0), [activeItems]);

  const effectiveFilter: CartFilter = filter === "custom" && customizableCount === 0
    ? "all"
    : filter === "invalid" && invalidItems.length === 0
      ? "all"
      : filter;
  const visibleActiveItems = useMemo(
    () => effectiveFilter === "invalid" ? [] : effectiveFilter === "custom" ? activeItems.filter(item => item.product?.customizable === true) : activeItems,
    [activeItems, effectiveFilter],
  );
  const storeGroups = useMemo(() => groupCartItemsByStore(visibleActiveItems), [visibleActiveItems]);

  // Selection and batch actions strictly operate on the currently visible filter scope so off-screen items are never deleted or checked out by surprise.
  const visibleSelectableItems = useMemo(() => {
    if (effectiveFilter === "invalid") return managing ? invalidItems : [];
    return visibleActiveItems;
  }, [effectiveFilter, invalidItems, managing, visibleActiveItems]);
  const selectedItems = useMemo(
    () => visibleSelectableItems.filter(item => !excludedIds.has(item.id)),
    [excludedIds, visibleSelectableItems],
  );
  const allSelected = visibleSelectableItems.length > 0 && selectedItems.length === visibleSelectableItems.length;

  const toggleItem = (id: string) => setExcludedIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const toggleStore = (groupItems: readonly CommerceCartItem[]) => setExcludedIds(current => {
    const next = new Set(current);
    const allInStoreSelected = groupItems.every(item => !next.has(item.id));
    for (const item of groupItems) {
      if (allInStoreSelected) next.add(item.id); else next.delete(item.id);
    }
    return next;
  });

  const toggleAll = () => setExcludedIds(current => {
    const next = new Set(current);
    for (const item of visibleSelectableItems) {
      if (allSelected) next.add(item.id); else next.delete(item.id);
    }
    return next;
  });

  const removeBatch = async (targets: readonly CommerceCartItem[], successLabel: (count: number) => string) => {
    if (controlsLocked || targets.length === 0) return;
    setBatchBusy(true);
    const totalTargets = targets.length;
    let removed = 0;
    let failed = false;
    try {
      for (const target of targets) {
        const outcome = await mutation.execute({
          fingerprint: commerceMutationFingerprint({ id: target.id, expectedUpdatedAt: target.updatedAt }),
          operation: "commerce-cart-delete",
          targetId: target.id,
          successMessage: "商品已移出购物车。",
          mutate: (key, commerceRepository) => commerceRepository.removeCartItem(target.id, target.updatedAt, key),
          readAuthority: (commerceRepository) => commerceRepository.listCartSnapshot(),
          verifyAuthority: (authoritative) => assertCartDeletionAuthority(target.id, authoritative),
        });
        if (outcome === "failure") {
          failed = true;
          break;
        }
        if (outcome === "success") removed += 1;
      }
      if (!failed && removed === totalTargets) {
        toast.show(successLabel(removed), "success");
        if (removed >= items.length) setManaging(false);
      } else if (removed > 0) {
        toast.show(`已删除 ${removed} 条，剩余 ${totalTargets - removed} 条删除失败，请重试`, "warn");
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const defaultAddress = useMemo(() => {
    if (addresses.state.status !== "content" || !addresses.state.data.length) return null;
    return addresses.state.data.find(entry => entry.isDefault) ?? addresses.state.data[0]!;
  }, [addresses.state]);
  const addressSummary = defaultAddress
    ? `${defaultAddress.district || defaultAddress.city} ${defaultAddress.detail}`.trim()
    : null;

  const hasDesigns = Boolean(onOpenDesign && session.status === "authenticated" && session.sessionBinding);
  const count = effectiveFilter === "invalid" ? 0 : selectedItems.reduce((sum, item) => sum + item.quantity, 0);
  const total = effectiveFilter === "invalid" ? null : cartReferenceTotal(selectedItems);
  const checkoutDisabled = controlsLocked || effectiveFilter === "invalid" || selectedItems.length === 0;
  const batchDeleteDisabled = controlsLocked || selectedItems.length === 0;
  const headerTitle = totalCartQuantity > 0 ? `购物车 (${totalCartQuantity})` : "购物车";
  const showFilterStrip = items.length > 0 && (customizableCount > 0 || invalidItems.length > 0);

  const emptyCart = <CommerceReadStateView title="购物车为空" body="去市场挑选喜欢的商品吧。" actionLabel="浏览市场" onAction={onMarket} />;
  const designs = hasDesigns && onOpenDesign && session.sessionBinding
    ? <DesignerCartPanel key={`designer:${session.sessionBinding}`} binding={session.sessionBinding} onOpen={onOpenDesign} embedded emptyContent={cart.state.status === "empty" ? emptyCart : undefined} /> : null;
  const manageAction = items.length ? (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: managing, disabled: controlsLocked }} disabled={controlsLocked}
      onPress={() => setManaging(value => !value)} style={({ pressed }) => [styles.manageButton, (pressed || controlsLocked) && styles.disabled]}>
      <Text style={[styles.manageButtonText, managing && styles.manageButtonTextActive]}>{managing ? copy.done : copy.manage}</Text>
    </Pressable>
  ) : undefined;

  return <View style={styles.screen}>
    <DetailHeader backLabel="返回市场" title={headerTitle} onBack={onBack} right={manageAction} />
    {onOpenAddresses && items.length > 0 ? (
      <View style={styles.addressStrip}>
        <Pressable accessibilityRole="button" accessibilityLabel={copy.openAddresses} onPress={onOpenAddresses} style={({ pressed }) => [styles.addressBar, pressed && styles.pressed]}>
          <View accessible={false} style={styles.addressPinDot} />
          {addressSummary ? (
            <>
              <Text style={styles.addressPrefix}>收货至</Text>
              <Text numberOfLines={1} style={styles.addressValue}>{addressSummary}</Text>
            </>
          ) : (
            <Text numberOfLines={1} style={styles.addressPlaceholder}>{copy.addAddressHint}</Text>
          )}
          <AppIcon name="chevron-right" size={15} color={colors.muted} />
        </Pressable>
      </View>
    ) : null}
    {showFilterStrip ? (
      <View style={styles.filterStrip}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: effectiveFilter === "all" }} onPress={() => setFilter("all")}
          style={[styles.filterChip, effectiveFilter === "all" && styles.filterChipSelected]}>
          <Text style={[styles.filterChipText, effectiveFilter === "all" && styles.filterChipTextSelected]}>{copy.filterAll(activeItems.length)}</Text>
        </Pressable>
        {customizableCount > 0 ? (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: effectiveFilter === "custom" }} onPress={() => setFilter("custom")}
            style={[styles.filterChip, effectiveFilter === "custom" && styles.filterChipSelected]}>
            <Text style={[styles.filterChipText, effectiveFilter === "custom" && styles.filterChipTextSelected]}>{copy.filterCustom(customizableCount)}</Text>
          </Pressable>
        ) : null}
        {invalidItems.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: effectiveFilter === "invalid" }} onPress={() => setFilter("invalid")}
            style={[styles.filterChip, effectiveFilter === "invalid" && styles.filterChipSelected]}>
            <Text style={[styles.filterChipText, effectiveFilter === "invalid" && styles.filterChipTextSelected]}>{copy.filterInvalid(invalidItems.length)}</Text>
          </Pressable>
        ) : null}
      </View>
    ) : null}
    {mutation.feedback.status === "failure"
      ? <View style={styles.bannerSlot}><CartMutationFeedbackView feedback={mutation.feedback} onAuthenticate={() => void authenticate()} onRetry={() => void mutation.retry()} /></View> : null}
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
      refreshControl={items.length ? <RefreshControl refreshing={false} enabled={!controlsLocked} onRefresh={cart.retry} accessibilityLabel={copy.refresh} /> : undefined}>
      {initialDesigner ? designs : null}
      {cart.state.status === "loading" ? <CommerceReadStateView busy title="正在读取购物车" body="请稍候。" />
        : cart.state.status === "authentication-required" ? <CommerceReadStateView title="需要重新登录" body={cart.state.message} failure={cart.state} actionLabel={session.status === "unverified" ? "重新验证" : "重新登录"} onAction={() => void authenticate()} />
          : cart.state.status === "offline" ? <CommerceReadStateView title="当前网络不可用" body={cart.state.message} failure={cart.state} actionLabel="重新读取" onAction={cart.retry} />
            : cart.state.status === "error" ? <CommerceReadStateView title="购物车读取失败" body={cart.state.message} failure={cart.state} actionLabel={cart.state.retryable ? "重新读取" : "返回市场"} onAction={cart.state.retryable ? cart.retry : onBack} />
              : cart.state.status === "empty" ? hasDesigns ? null : emptyCart
                : <CartContent
                    key={`ordinary:${session.sessionBinding}`}
                    groups={storeGroups}
                    invalidItems={effectiveFilter === "all" || effectiveFilter === "invalid" ? invalidItems : []}
                    excludedIds={excludedIds}
                    managing={managing}
                    locked={controlsLocked}
                    mutation={mutation}
                    onToggleSelect={toggleItem}
                    onToggleStore={toggleStore}
                    onOpenStore={(id, name) => setActiveStore({ id, name })}
                    onOpenProduct={onOpenProduct}
                    invalidSelectable={managing && effectiveFilter === "invalid"}
                    onClearInvalid={() => void removeBatch(invalidItems, () => "已清空失效商品")}
                  />}
      {!initialDesigner ? designs : null}
    </ScrollView>
    {items.length ? <View style={[styles.footer, fontScale >= 1.5 && styles.footerStacked]}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: allSelected, disabled: controlsLocked || visibleSelectableItems.length === 0 }}
        accessibilityLabel={allSelected ? copy.unselectAll : copy.selectAll} disabled={controlsLocked || visibleSelectableItems.length === 0} onPress={toggleAll}
        style={({ pressed }) => [styles.selectAllTarget, (pressed || controlsLocked || visibleSelectableItems.length === 0) && styles.disabled]}>
        <View style={[styles.checkBox, allSelected && styles.checkBoxSelected]}>
          {allSelected ? <AppIcon name="check" size={12} color={colors.inverse} /> : null}
        </View>
        <Text style={styles.selectAllText}>{copy.selectAll}</Text>
      </Pressable>
      {managing ? (
        <>
          <View style={[styles.footerCopy, fontScale >= 1.5 && styles.footerCopyStacked]}>
            <Text style={styles.footerMeta}>{copy.selectedKindCount(selectedItems.length)}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: batchDeleteDisabled, busy: batchBusy }}
            disabled={batchDeleteDisabled}
            onPress={() => void removeBatch(selectedItems, (removed) => `已移出 ${removed} 件商品`)}
            style={({ pressed }) => [styles.batchDeleteAction, (pressed || batchDeleteDisabled) && styles.disabled]}
          >
            <Text style={styles.batchDeleteText}>{copy.batchDelete(selectedItems.length)}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View style={[styles.footerCopy, fontScale >= 1.5 && styles.footerCopyStacked]}>
            {selectedItems.length === 0 ? <>
              <Text style={styles.footerPrice}>{copy.total("¥0")}</Text>
              <Text style={styles.footerMeta}>{copy.selectNoneHint}</Text>
            </> : total ? <>
              <Text style={styles.footerPrice}>{copy.total(formatCommerceMoney(total.amount, total.currency))}</Text>
              <Text style={styles.footerMeta}>{copy.totalNote(count)}</Text>
            </> : <>
              <Text style={styles.footerMeta}>{copy.count(count)}</Text>
              <Text style={styles.footerPrice}>金额在结算时确认</Text>
            </>}
          </View>
          <Pressable accessibilityHint="确认收货地址和订单金额" accessibilityRole="button" accessibilityState={{ disabled: checkoutDisabled }} disabled={checkoutDisabled}
            onPress={() => onCheckout(selectedItems.map(item => item.id))}
            style={({ pressed }) => [styles.checkoutAction, (pressed || checkoutDisabled) && styles.disabled]}>
            <Text style={styles.checkoutActionText}>{copy.checkoutCount(count)}</Text>
          </Pressable>
        </>
      )}
    </View> : null}

    {activeStore ? (
      <AppModal visible animationType="slide" onRequestClose={() => setActiveStore(null)}>
        <PublicEntityDetailScreen
          entity={{ type: "store", id: activeStore.id, title: activeStore.name, subtitle: "", imageUrl: null, badge: "" }}
          backLabel="返回购物车"
          onBack={() => setActiveStore(null)}
          onOpenProduct={onOpenProduct ? (id) => { setActiveStore(null); onOpenProduct(id); } : undefined}
        />
      </AppModal>
    ) : null}
  </View>;
}

function CartContent({ groups, invalidItems, invalidSelectable, excludedIds, managing, locked, mutation, onToggleSelect, onToggleStore, onOpenStore, onOpenProduct, onClearInvalid }: {
  groups: readonly StoreCartGroup[];
  invalidItems: readonly CommerceCartItem[];
  invalidSelectable: boolean;
  excludedIds: ReadonlySet<string>;
  managing: boolean;
  locked: boolean;
  mutation: CommerceMutationController<"cart">;
  onToggleSelect: (id: string) => void;
  onToggleStore: (items: readonly CommerceCartItem[]) => void;
  onOpenStore: (id: string, name: string) => void;
  onOpenProduct?: (productId: string) => void;
  onClearInvalid: () => void;
}) {
  const toast = useToast();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const updateQuantity = async (item: CommerceCartItem, quantity: number) => {
    let written: CommerceCartItem | null = null;
    await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: item.id, expectedUpdatedAt: item.updatedAt, quantity, customization: item.customization }),
      operation: "commerce-cart-update",
      targetId: item.id,
      successMessage: `数量已更新为 ${quantity}。`,
      mutate: async (key, commerceRepository) => { written = await commerceRepository.updateCartItem(item.id, { quantity, customization: item.customization }, item.updatedAt, key); },
      readAuthority: (commerceRepository) => commerceRepository.listCartSnapshot(),
      verifyAuthority: (authoritative) => assertCartMutationAuthority({
        productId: item.productId,
        variantId: item.variantId,
        quantity,
        customization: item.customization,
      }, written, authoritative),
    });
  };

  const remove = async (item: CommerceCartItem) => {
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: item.id, expectedUpdatedAt: item.updatedAt }),
      operation: "commerce-cart-delete",
      targetId: item.id,
      successMessage: "商品已移出购物车。",
      mutate: (key, commerceRepository) => commerceRepository.removeCartItem(item.id, item.updatedAt, key),
      readAuthority: (commerceRepository) => commerceRepository.listCartSnapshot(),
      verifyAuthority: (authoritative) => assertCartDeletionAuthority(item.id, authoritative),
    });
    if (outcome !== "failure") {
      setConfirmDeleteId(null);
      if (outcome === "success") toast.show("已移出购物车", "success");
    }
  };

  return <>
    {groups.map(group => {
      const storeAllSelected = group.items.every(item => !excludedIds.has(item.id));
      return (
        <View key={group.key} style={styles.storeCard}>
          <View style={styles.storeHeader}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: storeAllSelected, disabled: locked }}
              accessibilityLabel={storeAllSelected ? copy.unselectStore(group.storeName) : copy.selectStore(group.storeName)}
              disabled={locked}
              hitSlop={8}
              onPress={() => onToggleStore(group.items)}
              style={({ pressed }) => [styles.storeCheckTarget, locked && styles.disabled, pressed && styles.pressed]}
            >
              <View style={[styles.checkBox, storeAllSelected && styles.checkBoxSelected]}>
                {storeAllSelected ? <AppIcon name="check" size={12} color={colors.inverse} /> : null}
              </View>
            </Pressable>
            {group.storeId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.openStore(group.storeName)}
                onPress={() => onOpenStore(group.storeId!, group.storeName)}
                style={({ pressed }) => [styles.storeTitleButton, pressed && styles.pressed]}
              >
                <View style={styles.storeBadge}><Text style={styles.storeBadgeText}>{copy.storeBadge}</Text></View>
                <Text numberOfLines={1} style={styles.storeName}>{group.storeName}</Text>
                <AppIcon name="chevron-right" size={14} color={colors.muted} />
              </Pressable>
            ) : (
              <View style={styles.storeTitleButton}>
                <View style={styles.storeBadge}><Text style={styles.storeBadgeText}>{copy.storeBadge}</Text></View>
                <Text numberOfLines={1} style={styles.storeName}>{group.storeName}</Text>
              </View>
            )}
          </View>
          {group.items.map((item, index) => (
            <View key={item.id}>
              {index > 0 ? <View style={styles.storeDivider} /> : null}
              <CartProductRow
                item={item}
                embedded
                open={confirmDeleteId === item.id}
                locked={locked}
                selected={!excludedIds.has(item.id)}
                managing={managing}
                deleting={mutation.busy && mutation.feedback.status === "submitting" && mutation.feedback.operation === "commerce-cart-delete" && mutation.feedback.targetId === item.id}
                onToggleSelect={() => onToggleSelect(item.id)}
                onOpenProduct={onOpenProduct}
                onReveal={open => setConfirmDeleteId(open ? item.id : null)}
                onRemove={() => void remove(item)}
                onQuantity={quantity => void updateQuantity(item, quantity)}
              />
            </View>
          ))}
        </View>
      );
    })}

    {invalidItems.length > 0 ? (
      <View style={styles.invalidCard}>
        <View style={styles.invalidHeader}>
          <Text style={styles.invalidTitle}>{copy.invalidTitle(invalidItems.length)}</Text>
          <Pressable accessibilityRole="button" disabled={locked} onPress={onClearInvalid} style={({ pressed }) => [styles.clearInvalidBtn, (pressed || locked) && styles.disabled]}>
            <Text style={styles.clearInvalidText}>{copy.clearInvalid}</Text>
          </Pressable>
        </View>
        {invalidItems.map((item, index) => {
          const title = item.product?.name ?? copy.productUnavailable;
          const reducibleStock = item.product?.availabilityReason === "insufficient_stock" && typeof item.product.stock === "number" && item.product.stock > 0
            ? item.product.stock
            : null;
          return (
            <View key={item.id}>
              {index > 0 ? <View style={styles.invalidDivider} /> : null}
              <View style={styles.invalidRow}>
                {invalidSelectable ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: !excludedIds.has(item.id), disabled: locked }}
                    accessibilityLabel={!excludedIds.has(item.id) ? copy.unselectItem(title) : copy.selectItem(title)}
                    disabled={locked}
                    hitSlop={8}
                    onPress={() => onToggleSelect(item.id)}
                    style={({ pressed }) => [styles.storeCheckTarget, locked && styles.disabled, pressed && styles.pressed]}
                  >
                    <View style={[styles.checkBox, !excludedIds.has(item.id) && styles.checkBoxSelected]}>
                      {!excludedIds.has(item.id) ? <AppIcon name="check" size={12} color={colors.inverse} /> : null}
                    </View>
                  </Pressable>
                ) : null}
                <View style={styles.soldOutBadge}><Text style={styles.soldOutBadgeText}>{reducibleStock ? "超库存" : copy.soldOutBadge}</Text></View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={item.product ? `查看${title}` : title}
                  disabled={!item.product || !onOpenProduct}
                  onPress={() => { if (item.product && onOpenProduct) onOpenProduct(item.productId); }}
                  style={({ pressed }) => [styles.invalidMain, pressed && item.product && onOpenProduct && styles.pressed]}
                >
                  {item.product?.coverUrl
                    ? <RemoteImage uri={item.product.coverUrl} label={title} usage="thumbnail" resizeMode="contain" style={styles.invalidThumb} />
                    : <View style={[styles.invalidThumb, styles.invalidPlaceholder]}><OutlineIcon name="package" size={20} color={colors.muted} /></View>}
                  <View style={styles.invalidCopy}>
                    <Text numberOfLines={1} style={styles.invalidName}>{title}</Text>
                    <Text numberOfLines={2} style={styles.invalidHint}>{invalidReasonText(item)}</Text>
                  </View>
                </Pressable>
                <View style={styles.invalidActions}>
                  {reducibleStock ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`将${title}数量调整为${reducibleStock}件`}
                      disabled={locked}
                      onPress={() => void updateQuantity(item, reducibleStock)}
                      style={({ pressed }) => [styles.adjustStockBtn, (pressed || locked) && styles.disabled]}
                    >
                      <Text style={styles.adjustStockText}>调整为 {reducibleStock} 件</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`移除${title}`}
                    disabled={locked}
                    onPress={() => void remove(item)}
                    style={({ pressed }) => [styles.invalidRemoveBtn, (pressed || locked) && styles.disabled]}
                  >
                    <Text style={styles.invalidRemoveText}>移除</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })}
      </View>
    ) : null}
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F4F5F7" },
  content: { flexGrow: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: spacing.xl, gap: 10 },
  manageButton: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  manageButtonText: { ...typography.label, color: colors.ink },
  manageButtonTextActive: { color: colors.rose },
  addressStrip: { backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  addressBar: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: "#F4F5F7" },
  addressPinDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.ink, flexShrink: 0 },
  addressPrefix: { fontSize: 13.5, lineHeight: 18, color: colors.muted, flexShrink: 0 },
  addressValue: { fontSize: 14, lineHeight: 19, fontWeight: "600", color: colors.ink, flex: 1, minWidth: 0 },
  addressPlaceholder: { fontSize: 13.5, lineHeight: 18, color: colors.muted, flex: 1, minWidth: 0 },
  filterStrip: { backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingVertical: 8, flexDirection: "row", flexWrap: "wrap", gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  filterChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radii.pill, backgroundColor: "#F4F5F7" },
  filterChipSelected: { backgroundColor: colors.ink },
  filterChipText: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.muted },
  filterChipTextSelected: { color: colors.inverse },
  storeCard: { backgroundColor: colors.surface, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  storeHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 6 },
  storeCheckTarget: { minWidth: 26, minHeight: 32, alignItems: "center", justifyContent: "center" },
  storeTitleButton: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 },
  storeBadge: { paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.ink },
  storeBadgeText: { fontSize: 10, lineHeight: 12, fontWeight: "700", color: colors.inverse },
  storeName: { ...typography.label, fontSize: 14, color: colors.ink, flexShrink: 1 },
  storeDivider: { height: StyleSheet.hairlineWidth, backgroundColor: "#F0F1F4", marginLeft: 32, marginVertical: 4 },
  invalidCard: { backgroundColor: colors.surface, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 12, gap: 10, opacity: 0.85 },
  invalidHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  invalidTitle: { ...typography.label, color: colors.muted },
  clearInvalidBtn: { minHeight: 28, paddingHorizontal: 8, justifyContent: "center" },
  clearInvalidText: { ...typography.small, color: colors.secondaryInk, fontWeight: "600" },
  invalidDivider: { height: StyleSheet.hairlineWidth, backgroundColor: "#F0F1F4", marginVertical: 6 },
  invalidRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  invalidMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  invalidActions: { alignItems: "flex-end", gap: 6, flexShrink: 0 },
  invalidRemoveBtn: { minHeight: 28, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  invalidRemoveText: { fontSize: 11, lineHeight: 15, fontWeight: "600", color: colors.secondaryInk },
  soldOutBadge: { paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, backgroundColor: "#E4E4E7" },
  soldOutBadgeText: { fontSize: 10, fontWeight: "700", color: "#52525B" },
  invalidThumb: { width: 52, height: 52, borderRadius: 8, backgroundColor: colors.softFill },
  invalidPlaceholder: { alignItems: "center", justifyContent: "center" },
  invalidCopy: { flex: 1, minWidth: 0, gap: 2 },
  invalidName: { ...typography.small, fontWeight: "600", color: colors.muted },
  invalidHint: { fontSize: 11, lineHeight: 15, color: colors.quiet },
  adjustStockBtn: { alignSelf: "flex-start", marginTop: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: colors.ink },
  adjustStockText: { fontSize: 11, lineHeight: 15, fontWeight: "600", color: colors.inverse },
  footer: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  footerStacked: { flexDirection: "column", alignItems: "stretch", gap: spacing.sm },
  selectAllTarget: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingRight: spacing.xs },
  checkBox: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  checkBoxSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  selectAllText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  footerCopyStacked: { flexGrow: 0, flexBasis: "auto" },
  footerCopy: { flex: 1, minWidth: 0, alignItems: "flex-end" },
  footerMeta: { fontSize: 11, lineHeight: 15, color: colors.muted },
  footerPrice: { ...typography.heading, fontSize: 16, color: colors.ink },
  checkoutAction: { minHeight: 40, paddingHorizontal: 18, paddingVertical: 8, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  checkoutActionText: { ...typography.label, color: colors.inverse },
  batchDeleteAction: { minHeight: 40, paddingHorizontal: 18, paddingVertical: 8, borderRadius: radii.pill, backgroundColor: colors.roseSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: "#FECDD3", alignItems: "center", justifyContent: "center" },
  batchDeleteText: { ...typography.label, color: colors.rose, fontWeight: "700" },
  bannerSlot: { marginHorizontal: spacing.md, marginTop: spacing.sm },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.4 },
});
