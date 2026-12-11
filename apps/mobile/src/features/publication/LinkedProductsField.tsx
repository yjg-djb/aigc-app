import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { isMobileApiError } from "../../platform/network/apiError.ts";
import {
  checkProductLinkability,
  getConsumerTrust,
  requestProductLinkAuthorization,
  type ConsumerTrustSnapshot,
  type ProductLinkabilityItem,
} from "../../shared/account/trustRepository.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { LinkableProduct } from "../../shared/content/linkableProducts.ts";
import { MAX_LINKED_PRODUCTS } from "../../shared/content/ownedContentRepository.ts";
import { linkedProductsCopy as copy } from "../../shared/messages/linkedProducts.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { useLinkableProducts, type LinkableTab } from "./useLinkableProducts.ts";

export type LinkedProduct = LinkableProduct & { readonly source: LinkableTab | "existing" };

function linkBadge(info: ProductLinkabilityItem | undefined): {
  readonly label: string;
  readonly tone: "ok" | "pending" | "blocked" | "info";
} | null {
  if (!info) return null;
  if (info.reason === "store_owner_or_staff") return { label: "本店商品", tone: "info" };
  if (info.reason === "authorized") return { label: "已获店铺授权", tone: "ok" };
  if (info.reason === "verified_buyer") return { label: "已购可晒单", tone: "ok" };
  if (info.reason === "open_policy") return { label: "公开可关联", tone: "info" };
  if (info.reason === "product_disabled") return { label: "暂不开放关联", tone: "blocked" };
  if (info.reason === "requires_authorization") {
    if (info.auth_status === "pending") return { label: "授权审核中", tone: "pending" };
    return { label: "需店铺授权", tone: "blocked" };
  }
  return { label: "暂不可关联", tone: "blocked" };
}

/** 关联商品 on the publish form: at most six on-sale platform products, in order; never an outside link. */
export function LinkedProductsField({ value, disabled, onChange, onOpenAccount, sessionBinding, topBorder = true }: {
  readonly value: readonly LinkedProduct[];
  readonly disabled: boolean;
  readonly onChange: (next: readonly LinkedProduct[]) => void;
  readonly onOpenAccount?: () => void;
  readonly sessionBinding?: string | null;
  readonly topBorder?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [attachedEligibility, setAttachedEligibility] = useState<Readonly<Record<string, ProductLinkabilityItem>>>({});
  const [attachedRequest, setAttachedRequest] = useState<{ readonly product: LinkableProduct; readonly info: ProductLinkabilityItem } | null>(null);
  const [attachedNonce, setAttachedNonce] = useState(0);
  const [attachedNotice, setAttachedNotice] = useState<string | null>(null);

  const attachedIdsKey = value.map(item => item.id).join(",");
  useEffect(() => {
    if (!sessionBinding || !attachedIdsKey) return;
    let live = true;
    const ids = attachedIdsKey.split(",").filter(Boolean);
    void checkProductLinkability(mobileApi, sessionBinding, ids)
      .then((items) => {
        if (!live) return;
        setAttachedEligibility((prev) => {
          const next = { ...prev };
          for (const item of items) next[item.product_id] = item;
          return next;
        });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [sessionBinding, attachedIdsKey, attachedNonce]);

  const move = (index: number) => {
    const next = [...value];
    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
    onChange(next);
  };
  return <View style={topBorder ? styles.field : undefined}>
    <Pressable accessibilityHint={copy.addHint} accessibilityRole="button" disabled={disabled || value.length >= MAX_LINKED_PRODUCTS} onPress={() => setOpen(true)}
      style={({ pressed }) => [styles.header, pressed && styles.pressed]}>
      <Text style={styles.label}>{copy.title(value.length, MAX_LINKED_PRODUCTS)}</Text>
      <Text style={styles.hint}>{value.length >= MAX_LINKED_PRODUCTS ? copy.full : copy.add}</Text>
    </Pressable>
    {attachedNotice ? <View accessibilityLiveRegion="polite" style={styles.noticeBanner}><Text style={styles.noticeBannerText}>{attachedNotice}</Text></View> : null}
    {value.map((item, index) => {
      const info = attachedEligibility[item.id];
      const revokedOrBlocked = Boolean(info && !info.can_link);
      const pill = info ? linkBadge(info) : null;
      return <View key={item.id} style={[styles.row, revokedOrBlocked && styles.rowBlocked]}>
        <Thumb uri={item.coverUrl} />
        <View style={styles.copy}>
          <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
          <Text style={styles.meta}>{formatMoney(item.price, item.currency)}{item.source !== "existing" && item.source !== "search" ? ` · ${copy.tabs[item.source]}` : ""}</Text>
          {revokedOrBlocked && pill ? (
            <View style={styles.metaRow}>
              <View style={[styles.badge, pill.tone === "pending" ? styles.badgePending : styles.badgeBlocked]}>
                <Text style={[styles.badgeText, pill.tone === "pending" ? styles.badgeTextPending : styles.badgeTextBlocked]}>{pill.label}</Text>
              </View>
              {info?.can_request_authorization && info.auth_status !== "pending" && sessionBinding ? (
                <Pressable accessibilityRole="button" onPress={() => setAttachedRequest({ product: item, info })} style={styles.requestBtn}>
                  <Text style={styles.requestBtnText}>重新申请授权</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
        {index > 0 ? <Pressable accessibilityLabel={copy.moveUp(item.name)} accessibilityRole="button" disabled={disabled} hitSlop={touchTargets.compactIconHitSlop} onPress={() => move(index)} style={styles.icon}><Text style={styles.iconText}>↑</Text></Pressable> : null}
        <Pressable accessibilityLabel={copy.remove(item.name)} accessibilityRole="button" disabled={disabled} hitSlop={touchTargets.compactIconHitSlop} onPress={() => onChange(value.filter(other => other.id !== item.id))} style={styles.icon}><Text style={styles.iconText}>×</Text></Pressable>
      </View>;
    })}
    <LinkablePicker visible={open} chosen={value} onClose={() => setOpen(false)} onChange={onChange} onOpenAccount={onOpenAccount} binding={sessionBinding ?? null} />
    {attachedRequest && sessionBinding ? (
      <LinkAuthorizationRequestSheet
        binding={sessionBinding}
        target={attachedRequest}
        onClose={() => setAttachedRequest(null)}
        onOpenAccount={onOpenAccount ? () => { setAttachedRequest(null); onOpenAccount(); } : undefined}
        onSubmitted={(storeName) => {
          setAttachedRequest(null);
          setAttachedNotice(`已向「${storeName}」重新提交关联授权申请，审核通过后可发布。`);
          setAttachedNonce(n => n + 1);
        }}
      />
    ) : null}
  </View>;
}

function LinkablePicker({ visible, chosen, onClose, onChange, onOpenAccount, binding }: {
  readonly visible: boolean;
  readonly chosen: readonly LinkedProduct[];
  readonly onClose: () => void;
  readonly onChange: (next: readonly LinkedProduct[]) => void;
  readonly onOpenAccount?: () => void;
  readonly binding: string | null;
}) {
  const [tab, setTab] = useState<LinkableTab>("bought");
  const [query, setQuery] = useState("");
  const [eligibility, setEligibility] = useState<Readonly<Record<string, ProductLinkabilityItem>>>({});
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [eligibilityNonce, setEligibilityNonce] = useState(0);
  const [requestTarget, setRequestTarget] = useState<{ readonly product: LinkableProduct; readonly info: ProductLinkabilityItem } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { view, retry } = useLinkableProducts(visible, tab, query);
  const full = chosen.length >= MAX_LINKED_PRODUCTS;

  const readyIdsKey = view.status === "ready" ? view.items.map((item) => item.id).join(",") : "";
  useEffect(() => {
    if (!visible || !binding || !readyIdsKey) return;
    let live = true;
    const ids = readyIdsKey.split(",").filter(Boolean);
    setEligibilityLoading(true);
    setEligibilityError(null);
    void checkProductLinkability(mobileApi, binding, ids)
      .then((items) => {
        if (!live) return;
        setEligibility((prev) => {
          const next = { ...prev };
          for (const item of items) next[item.product_id] = item;
          return next;
        });
      })
      .catch(() => {
        if (live) setEligibilityError("暂未能核验商品授权状态，请点击重试");
      })
      .finally(() => {
        if (live) setEligibilityLoading(false);
      });
    return () => { live = false; };
  }, [visible, binding, readyIdsKey, eligibilityNonce]);

  const toggle = (item: LinkableProduct) => {
    const selected = chosen.some(other => other.id === item.id);
    if (selected) {
      onChange(chosen.filter(other => other.id !== item.id));
      return;
    }
    const info = eligibility[item.id];
    if (binding && !info && tab !== "bought") return;
    if (info && !info.can_link) return;
    if (full) return;
    onChange([...chosen, { ...item, source: tab }]);
  };

  return <ConsumerSheet title={copy.pickerTitle} expanded visible={visible} onClose={onClose}>
    <View style={styles.pickerBody}>
      <View style={styles.pickerTop}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          {(["bought", "favorites", "search"] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: tab === value }} onPress={() => setTab(value)}
            style={[styles.tab, tab === value && styles.tabSelected]}><Text style={[styles.tabText, tab === value && styles.tabTextSelected]}>{copy.tabs[value]}</Text></Pressable>)}
        </View>
        {tab === "search" ? <View style={styles.searchWrap}>
          <OutlineIcon name="search" size={18} color={colors.muted} />
          <TextInput accessibilityLabel={copy.searchPlaceholder} autoCapitalize="none" maxLength={200} onChangeText={setQuery} placeholder={copy.searchPlaceholder}
            placeholderTextColor={colors.quiet} returnKeyType="search" style={styles.searchInput} value={query} />
        </View> : null}
        <View style={styles.metaBar}>
          <Text style={styles.meta}>{copy.chosen(chosen.length, MAX_LINKED_PRODUCTS)} · 已购商品或已获店铺授权商品可直接挂链</Text>
        </View>
        {notice ? <View style={styles.noticeBanner}>
          <Text style={styles.noticeBannerText}>{notice}</Text>
        </View> : null}
        {eligibilityError ? <Pressable accessibilityRole="button" onPress={() => setEligibilityNonce(n => n + 1)} style={styles.retryBanner}>
          <Text style={styles.errorText}>{eligibilityError} · 点此重试</Text>
        </Pressable> : null}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.list} contentContainerStyle={styles.listContent}>
        {view.status === "loading" ? <View style={styles.emptyBox}><ActivityIndicator accessibilityLabel={copy.loading} color={colors.ink} /></View> : null}
        {view.status === "error" ? <View style={styles.emptyBox}><Pressable accessibilityRole="button" onPress={retry} style={styles.emptyAction}><Text style={styles.emptyActionText}>{copy.failed}</Text></Pressable></View> : null}
        {view.status === "idle" && tab === "search" ? <View style={styles.emptyBox}><Text style={styles.emptyTitle}>{copy.searchHint}</Text></View> : null}
        {view.status === "ready" && !view.items.length ? <View style={styles.emptyBox}>
          <View style={styles.emptyIcon}><OutlineIcon name="package" size={22} color={colors.muted} /></View>
          <Text style={styles.emptyTitle}>{copy.empty[tab]}</Text>
          {tab !== "search" ? <Pressable accessibilityRole="button" onPress={() => setTab("search")} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}>
            <Text style={styles.emptyActionText}>去搜索商品 ›</Text>
          </Pressable> : null}
        </View> : null}
        {view.status === "ready" ? view.items.map(item => {
          const selected = chosen.some(other => other.id === item.id);
          const info = eligibility[item.id];
          const badge = linkBadge(info);
          const awaitingCheck = Boolean(binding && !info && tab !== "bought" && eligibilityLoading);
          const unauthorized = Boolean((info && !info.can_link && !selected) || awaitingCheck);
          const blocked = (!selected && full) || unauthorized;
          const showRequestButton = Boolean(
            info && !info.can_link && info.can_request_authorization && info.store_id && info.auth_status !== "pending",
          );
          return <View key={item.id} style={[styles.pickerRow, selected && styles.pickerRowSelected, unauthorized && styles.pickerRowLocked]}>
            <Pressable
              accessibilityLabel={`${item.name}，${formatMoney(item.price, item.currency)}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected, disabled: blocked }}
              disabled={blocked}
              onPress={() => toggle(item)}
              style={({ pressed }) => [styles.pickerMain, blocked && !showRequestButton && styles.blocked, pressed && !blocked && styles.pressed]}
            >
              <Thumb uri={item.coverUrl} />
              <View style={styles.copy}>
                <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
                <View style={styles.metaRow}>
                  <Text style={styles.meta}>{formatMoney(item.price, item.currency)}</Text>
                  {badge ? <View style={[
                    styles.badge,
                    badge.tone === "ok" && styles.badgeOk,
                    badge.tone === "pending" && styles.badgePending,
                    badge.tone === "blocked" && styles.badgeBlocked,
                    badge.tone === "info" && styles.badgeInfo,
                  ]}>
                    <Text style={[
                      styles.badgeText,
                      badge.tone === "ok" && styles.badgeTextOk,
                      badge.tone === "pending" && styles.badgeTextPending,
                      badge.tone === "blocked" && styles.badgeTextBlocked,
                      badge.tone === "info" && styles.badgeTextInfo,
                    ]}>{badge.label}</Text>
                  </View> : null}
                </View>
              </View>
              {!unauthorized ? <View style={[styles.check, selected && styles.checkSelected]}>{selected ? <Text style={styles.checkText}>✓</Text> : null}</View> : null}
            </Pressable>
            {showRequestButton && info ? <Pressable
              accessibilityRole="button"
              onPress={() => { setNotice(null); setRequestTarget({ product: item, info }); }}
              style={({ pressed }) => [styles.requestBtn, pressed && styles.pressed]}
            >
              <Text style={styles.requestBtnText}>申请授权</Text>
            </Pressable> : null}
          </View>;
        }) : null}
      </ScrollView>
      <View style={styles.pickerFooter}>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.done, pressed && styles.pressed]}>
          <Text style={styles.doneText}>{chosen.length ? `${copy.done}（已选 ${chosen.length} 件）` : copy.done}</Text>
        </Pressable>
      </View>
    </View>
    {requestTarget && binding ? (
      <LinkAuthorizationRequestSheet
        binding={binding}
        target={requestTarget}
        onClose={() => setRequestTarget(null)}
        onOpenAccount={onOpenAccount ? () => {
          setRequestTarget(null);
          onClose();
          onOpenAccount();
        } : undefined}
        onSubmitted={(storeName) => {
          setRequestTarget(null);
          setNotice(`已向「${storeName}」提交商品关联授权申请，审核通过后系统将通知您。`);
          setEligibilityNonce((v) => v + 1);
        }}
      />
    ) : null}
  </ConsumerSheet>;
}

function LinkAuthorizationRequestSheet({ binding, target, onClose, onOpenAccount, onSubmitted }: {
  readonly binding: string;
  readonly target: { readonly product: LinkableProduct; readonly info: ProductLinkabilityItem };
  readonly onClose: () => void;
  readonly onOpenAccount?: () => void;
  readonly onSubmitted: (storeName: string) => void;
}) {
  const [trust, setTrust] = useState<ConsumerTrustSnapshot | null>(null);
  const [loadingTrust, setLoadingTrust] = useState(true);
  const [trustError, setTrustError] = useState<string | null>(null);
  const [trustNonce, setTrustNonce] = useState(0);
  const [scope, setScope] = useState<"product" | "store">("product");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoadingTrust(true);
    setTrustError(null);
    void getConsumerTrust(mobileApi, binding)
      .then((snap) => { if (live) setTrust(snap); })
      .catch((err) => {
        if (live) {
          setTrust(null);
          setTrustError(err instanceof Error ? err.message : "暂时无法核验您的实名与创作者认证状态，请检查网络后重试。");
        }
      })
      .finally(() => { if (live) setLoadingTrust(false); });
    return () => { live = false; };
  }, [binding, trustNonce]);

  const l2Ready = trust?.identity.level === "L2" && trust?.identity.status === "approved";
  const creatorReady = trust?.creator.status === "approved";
  const qualified = l2Ready && creatorReady;
  const storeName = target.info.store_name ?? "目标店铺";

  const submit = async () => {
    if (!target.info.store_id || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await requestProductLinkAuthorization(mobileApi, binding, {
        store_id: target.info.store_id,
        product_id: scope === "product" ? target.product.id : null,
        scope,
        note: note.trim(),
      });
      onSubmitted(storeName);
    } catch (err) {
      if (isMobileApiError(err)) {
        setError(err.message || "提交授权申请失败，请稍后重试");
      } else {
        setError("提交授权申请失败，请检查网络后重试");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return <ConsumerSheet fit title="申请店铺商品关联授权" visible onClose={onClose}>
    <View style={styles.authSheet}>
      <View style={styles.authSummary}>
        <Text style={styles.authStore}>{storeName}</Text>
        <Text numberOfLines={1} style={styles.authProduct}>{target.product.name}</Text>
      </View>
      {loadingTrust ? <View style={styles.authLoading}><ActivityIndicator color={colors.ink} /><Text style={styles.meta}>正在检查创作者资质…</Text></View>
        : trustError ? <View style={styles.reqBox}>
          <Text style={styles.reqTitle}>认证状态读取失败</Text>
          <Text style={styles.errorText}>{trustError}</Text>
          <Pressable accessibilityRole="button" onPress={() => setTrustNonce(n => n + 1)} style={({ pressed }) => [styles.done, pressed && styles.pressed]}>
            <Text style={styles.doneText}>重新加载</Text>
          </Pressable>
        </View>
        : !qualified ? <View style={styles.reqBox}>
          <Text style={styles.reqTitle}>需要完成实名与创作者认证</Text>
          <Text style={styles.reqBody}>向店铺发起商品关联授权申请，须先完成「实名认证」并通过「个人创作者认证」；如果您已购买该商品，可直接在「已购」页签免授权关联晒单。</Text>
          <View style={styles.reqStatusRow}>
            <Text style={styles.reqStatusItem}>实名认证：{l2Ready ? "已通过 ✓" : trust?.identity.status === "pending" ? "审核中" : "未认证"}</Text>
            <Text style={styles.reqStatusItem}>创作者认证：{creatorReady ? "已通过 ✓" : trust?.creator.status === "pending" ? "审核中" : "未认证"}</Text>
          </View>
          {onOpenAccount ? <Pressable accessibilityRole="button" onPress={() => { onClose(); onOpenAccount(); }} style={({ pressed }) => [styles.done, pressed && styles.pressed]}>
            <Text style={styles.doneText}>前往完成认证 ›</Text>
          </Pressable> : null}
        </View> : <>
          <View style={styles.scopeRow}>
            {([
              { value: "product" as const, label: "仅申请此单品" },
              { value: "store" as const, label: "申请全店授权" },
            ]).map((opt) => {
              const active = scope === opt.value;
              return <Pressable key={opt.value} accessibilityRole="radio" accessibilityState={{ checked: active }} onPress={() => setScope(opt.value)}
                style={[styles.scopeBtn, active && styles.scopeBtnActive]}>
                <Text style={[styles.scopeBtnText, active && styles.scopeBtnTextActive]}>{opt.label}</Text>
              </Pressable>;
            })}
          </View>
          <TextInput
            accessibilityLabel="申请说明"
            editable={!submitting}
            maxLength={300}
            multiline
            onChangeText={setNote}
            placeholder="简述您的创作内容方向或合作意向（选填）"
            placeholderTextColor={colors.quiet}
            style={styles.noteInput}
            textAlignVertical="top"
            value={note}
          />
          {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={submitting} onPress={() => void submit()} style={({ pressed }) => [styles.done, submitting && styles.blocked, pressed && styles.pressed]}>
            <Text style={styles.doneText}>{submitting ? "正在提交…" : "提交关联授权申请"}</Text>
          </Pressable>
        </>}
    </View>
  </ConsumerSheet>;
}

function Thumb({ uri }: { readonly uri: string | null }) {
  return uri ? <Image accessibilityIgnoresInvertColors source={{ uri }} style={styles.thumb} /> : <View style={[styles.thumb, styles.thumbEmpty]} />;
}

const styles = StyleSheet.create({
  field: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  header: { minHeight: 54, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  label: { ...typography.label, color: colors.ink }, hint: { ...typography.small, color: colors.muted },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xxs },
  rowBlocked: { paddingHorizontal: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.roseSoft },
  retryBanner: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.roseSoft },
  copy: { flex: 1, minWidth: 0 }, name: { ...typography.label, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  metaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.xs, marginTop: 2 },
  thumb: { width: 46, height: 46, borderRadius: radii.xs + 2, backgroundColor: colors.softFill }, thumbEmpty: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  icon: { width: 32, height: 32, alignItems: "center", justifyContent: "center" }, iconText: { ...typography.heading, color: colors.muted },
  pickerBody: { flex: 1, minHeight: 0 },
  pickerTop: { paddingHorizontal: spacing.md },
  tabs: { flexDirection: "row", backgroundColor: colors.canvas, borderRadius: radii.sm, padding: 3 },
  tab: { flex: 1, minHeight: 38, borderRadius: radii.sm - 3, alignItems: "center", justifyContent: "center" },
  tabSelected: { backgroundColor: colors.surface }, tabText: { ...typography.small, fontWeight: "600", color: colors.muted }, tabTextSelected: { color: colors.ink, fontWeight: "700" },
  searchWrap: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.sm },
  searchInput: { flex: 1, minWidth: 0, ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
  metaBar: { paddingTop: spacing.sm, paddingBottom: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  noticeBanner: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.successSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.success },
  noticeBannerText: { ...typography.caption, color: colors.success, fontWeight: "600" },
  list: { flex: 1, minHeight: 0 },
  listContent: { flexGrow: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
  emptyBox: { flex: 1, minHeight: 220, alignItems: "center", justifyContent: "center", gap: spacing.sm, paddingHorizontal: spacing.lg },
  emptyIcon: { width: 48, height: 48, borderRadius: radii.md, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...typography.small, color: colors.muted, textAlign: "center" },
  emptyAction: { minHeight: 38, paddingHorizontal: spacing.md, borderRadius: radii.xs + 2, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  emptyActionText: { ...typography.label, color: colors.ink },
  pickerRow: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface },
  pickerRowSelected: { backgroundColor: colors.raisedSurface, borderColor: colors.strongLine },
  pickerRowLocked: { backgroundColor: colors.raisedSurface },
  pickerMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  badge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 },
  badgeOk: { backgroundColor: colors.successSoft },
  badgePending: { backgroundColor: "#FEF3C7" },
  badgeBlocked: { backgroundColor: colors.roseSoft },
  badgeInfo: { backgroundColor: colors.infoSoft },
  badgeText: { ...typography.caption, fontSize: 10, lineHeight: 14, fontWeight: "700" },
  badgeTextOk: { color: colors.success },
  badgeTextPending: { color: colors.warning },
  badgeTextBlocked: { color: colors.rose },
  badgeTextInfo: { color: colors.info },
  requestBtn: { minHeight: 32, paddingHorizontal: spacing.sm, borderRadius: radii.xs + 2, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  requestBtnText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkSelected: { backgroundColor: colors.ink, borderColor: colors.ink }, checkText: { ...typography.caption, fontWeight: "800", color: colors.inverse },
  blocked: { opacity: 0.45 }, pressed: { opacity: 0.7 },
  pickerFooter: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface },
  done: { minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  doneText: { ...typography.label, color: colors.inverse },
  authSheet: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.lg, gap: spacing.sm },
  authSummary: { padding: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: 2 },
  authStore: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  authProduct: { ...typography.label, color: colors.ink },
  authLoading: { minHeight: 80, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs },
  reqBox: { padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.sm },
  reqTitle: { ...typography.label, color: colors.ink },
  reqBody: { ...typography.small, color: colors.secondaryInk, lineHeight: 20 },
  reqStatusRow: { gap: 4 },
  reqStatusItem: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  scopeRow: { flexDirection: "row", gap: spacing.xs },
  scopeBtn: { flex: 1, minHeight: 40, borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center" },
  scopeBtnActive: { backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.ink },
  scopeBtnText: { ...typography.small, color: colors.muted, fontWeight: "600" },
  scopeBtnTextActive: { color: colors.ink, fontWeight: "700" },
  noteInput: { minHeight: 84, padding: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...typography.body, color: colors.ink },
  errorText: { ...typography.small, color: colors.rose },
});
