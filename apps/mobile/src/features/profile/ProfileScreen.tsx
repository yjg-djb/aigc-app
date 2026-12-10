import { productFavoritesCopy as favoritesCopy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { getConsumerTrust, type ConsumerTrustSnapshot } from "../../shared/account/trustRepository.ts";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { zhCN } from "../../shared/messages/zh-CN";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { colors, productCards, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { SectionHeading } from "../../shared/ui/Primitives";
import { useOwnedContentPublications } from "../publication/useOwnedContentPublications.ts";
import { ProfileSettingsSheet } from "./ProfileSettingsSheet.tsx";
import { NotificationPreferencesSwitches } from "./NotificationPreferencesSwitches.tsx";
import type { ProfileDestination } from "./ProfileDestinations";
import { ProfileOwnedWorks } from "./ProfileOwnedWorks.tsx";
import { ProfileConfirmedWorks } from "./ProfileConfirmedWorks.tsx";
import { ProfileProductFavorites } from "./ProfileProductFavorites.tsx";
import { ProfileSavedWorks } from "./ProfileSavedWorks.tsx";
import { useNotificationCenter } from "./useNotificationCenter.ts";
import { useMessageUnread } from "../messages/MessageCenterProvider.tsx";
import { resolveProfileIdentity } from "./profilePresentation.ts";

const accountCopy = zhCN.profileAccount;

const profileWorks = [
  { id: "shell", title: "夜航几何机能外套", meta: "服装 · 三层防水机能尼龙", status: "已发布", image: require("../../../assets/technical-shell-black.webp") },
  { id: "coat", title: "蓝线建筑廓形长外套", meta: "服装 · 复合羊毛棉", status: "已购买", image: require("../../../assets/architectural-coat-ivory.webp") },
  { id: "lilac", title: "暮色渐变飞行夹克", meta: "服装 · 再生绒面尼龙", status: "创作中", image: require("../../../assets/longsleeve-lilac.webp") },
  { id: "frost", title: "银线阔腿机能裤", meta: "裤子 · 高密机能斜纹布", status: "已发布", image: require("../../../assets/trousers-frost-grey.webp") },
  { id: "lava", title: "熔岩雪脊滑雪服", meta: "服装 · 雪山系列", status: "已发布", image: require("../../../assets/ski-lava-ridge.webp") },
  { id: "bag", title: "烟雾新月手袋", meta: "配饰 · 柔雾皮革", status: "已收藏", image: require("../../../assets/crescent-bag-smoke.webp") },
] as const;

type ProfileScreenProps = {
  activeTab: 0 | 2;
  onTabChange: (tab: 0 | 2) => void;
  onOpenDestination: (destination: ProfileDestination) => void;
  savedIds: readonly string[];
  onNavigate: (entry: ProductEntryKey) => void;
  onOpenAccount: () => void;
  onOpenRealName?: () => void;
  onOpenAddresses: () => void;
  onOpenHistory: () => void;
  onOpenOrders: () => void;
  onOpenPublishing: () => void;
  onToggleSave: (id: string) => void;
  onOpenProduct: (id: string) => void;
  onOpenConfirmedProduct?: (id: string) => void;
  onOpenSharedWork?: (id: string) => void;
};

export function ProfileScreen({ activeTab, onTabChange, onOpenDestination, savedIds, onNavigate, onOpenAccount, onOpenRealName, onOpenAddresses, onOpenHistory, onOpenOrders, onOpenPublishing, onToggleSave, onOpenProduct, onOpenConfirmedProduct, onOpenSharedWork }: ProfileScreenProps) {
  const screenActive = useScreenActivity();
  const reducedMotion = useReducedMotion();
  const ownedWorks = useOwnedContentPublications();
  const notificationCenter = useNotificationCenter();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [workFilter, setWorkFilter] = useState<"creation" | "sharing">("creation");
  const [savedFilter, setSavedFilter] = useState<"creation" | "sharing">("creation");
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [trust, setTrust] = useState<ConsumerTrustSnapshot | null>(null);
  const identity = resolveProfileIdentity(ownedWorks.session);
  const identityReady = identity.status === "ready";
  const binding = ownedWorks.session.sessionBinding;

  useEffect(() => {
    if (!identityReady || !binding || mobileApiConfiguration.status !== "configured") {
      setTrust(null);
      return;
    }
    if (!screenActive) return;
    let active = true;
    void getConsumerTrust(mobileApi, binding)
      .then(data => { if (active) setTrust(data); })
      .catch(() => {});
    return () => { active = false; };
  }, [binding, identityReady, screenActive]);
  const worksNeedVerification = identityReady && ownedWorks.state.status === "authentication-required";
  const stackedIdentity = layoutPolicy.isLargeText || identity.name.length > 16;
  const unread = useMessageUnread();
  const unreadCount = unread.count;
  const allowLocalPreview = mobileApiConfiguration.status === "unavailable";
  const savedWorks = profileWorks.filter((work) => savedIds.includes(work.id));


  return (
    <>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.profileRow, stackedIdentity && styles.profileRowStacked]}>
          <View style={styles.headerAvatar}><ProfileAvatar key={identity.avatarUrl ?? "anonymous"} url={identity.avatarUrl} /></View>
          <View accessibilityLiveRegion={identity.status === "offline" || identity.status === "error" ? "assertive" : "polite"} accessibilityRole={identity.status === "offline" || identity.status === "error" ? "alert" : undefined} style={[styles.identity, stackedIdentity && styles.identityStacked]}>
            <Text accessibilityRole="header" style={styles.name}>{identity.name}</Text>
            {identityReady ? <>
              <Text selectable numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={identity.accountId ? accountCopy.accountId.replace("{id}", shortAccountId(identity.accountId)) : accountCopy.accountIdUnavailable} style={styles.accountId}>{identity.accountId ? accountCopy.accountId.replace("{id}", shortAccountId(identity.accountId)) : accountCopy.accountIdUnavailable}</Text>
              <Text style={styles.account}>{identity.bio ?? accountCopy.emptyBio}</Text>
              {worksNeedVerification || ownedWorks.session.account?.profile.accountStatus === "deletion_scheduled" ? <Text style={styles.account}>{worksNeedVerification ? zhCN.profileWorks.verificationNeeded : accountCopy.deletionScheduled}</Text> : null}
            </> : <Text style={styles.account}>{identity.description}</Text>}
          </View>
          <View style={[styles.headerActions, stackedIdentity && styles.headerActionsStacked]}>
            <Pressable accessibilityRole="button" accessibilityLabel={unread.label} onPress={() => onOpenDestination("messages")} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
              <OutlineIcon name="messageSquare" size={24} />{unreadCount !== null && unreadCount > 0 ? <View style={styles.headerBadge}><Text style={styles.headerBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text></View> : null}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="设置" onPress={() => setSettingsVisible(true)} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><FigmaIcon name="settings" color={colors.ink} size={24} /></Pressable>
          </View>
        </View>

        {!identityReady ? <View accessibilityLiveRegion="polite" style={styles.identityAction}>
          {identity.status === "loading" ? <ActivityIndicator color={colors.info} /> : <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.manageButton}><Text style={styles.manageButtonText}>{accountCopy.openAccount}</Text></Pressable>}
        </View> : trust?.ai_quota ? (
          <Pressable accessibilityRole="button" onPress={() => { if (trust.identity.status !== "approved" && onOpenRealName) onOpenRealName(); else onOpenAccount(); }} style={({ pressed }) => [styles.trustStrip, pressed && styles.pressed]}>
            <View style={styles.trustStripLeft}>
              <Text style={styles.trustStripTitle}>
                {trust.identity.status === "approved" ? "已实名（L2）" : "未实名（L1）"}
                {trust.creator.status === "approved" ? ` · ${trust.creator.display_title ?? "认证创作者"}` : ""}
              </Text>
              <Text style={styles.trustStripSub}>
                本月免费 AI 额度：剩余 {trust.ai_quota.monthly_remaining}/{trust.ai_quota.monthly_limit} 次
                {trust.ai_quota.can_upgrade_by_real_name ? ` · 实名升级至 ${trust.ai_quota.verified_monthly_limit} 次/月` : ""}
              </Text>
            </View>
            <Text style={styles.trustStripAction}>{trust.identity.status === "approved" ? "认证中心 ›" : "去实名 ›"}</Text>
          </Pressable>
        ) : null}

        <View style={styles.services}>
          <Pressable accessibilityRole="button" onPress={onOpenOrders} style={styles.service}><FigmaIcon name="orders" color={colors.ink} size={21} /><Text style={styles.serviceText}>{zhCN.profileHome.orders}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={onOpenHistory} style={styles.service}><Image source={require("../../../assets/figma-main/history.png")} style={styles.serviceIcon} /><Text style={styles.serviceText}>{zhCN.profileHome.history}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={onOpenAddresses} style={styles.service}><OutlineIcon name="truck" color={colors.ink} size={21} /><Text style={styles.serviceText}>{zhCN.profileHome.addresses}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => onOpenDestination("features")} style={styles.service}><FigmaIcon name="grid" color={colors.ink} size={21} /><Text style={styles.serviceText}>{zhCN.profileHome.functions}</Text></Pressable>
        </View>
        <View style={styles.navBar}>
          <View accessibilityRole="tablist" style={styles.tabs}>
            {([{ value: 0, label: zhCN.profileHome.works }, { value: 2, label: zhCN.profileHome.saved }] as const).map(tab => (
              <Pressable key={tab.value} accessibilityRole="tab" accessibilityState={{ selected: activeTab === tab.value }} onPress={() => onTabChange(tab.value)} style={styles.tab}>
                <Text style={[styles.tabText, activeTab === tab.value && styles.tabTextActive]}>{tab.label}</Text>
                {activeTab === tab.value ? <View style={styles.tabUnderline} /> : null}
              </Pressable>
            ))}
          </View>
          <View accessibilityRole="tablist" style={styles.subSwitch}>
            {activeTab === 0
              ? (["creation", "sharing"] as const).map(value => (
                <Pressable key={value} accessibilityRole="tab" accessibilityLabel={zhCN.profileHome[value]} accessibilityState={{ selected: workFilter === value }} hitSlop={touchTargets.compactHeaderHitSlop} onPress={() => setWorkFilter(value)} style={[styles.subSwitchItem, workFilter === value && styles.subSwitchItemActive]}>
                  <Text style={[styles.subSwitchText, workFilter === value && styles.subSwitchTextActive]}>{value === "creation" ? zhCN.profileHome.creationShort : zhCN.profileHome.sharingShort}</Text>
                </Pressable>
              ))
              : (["creation", "sharing"] as const).map(value => (
                <Pressable key={value} accessibilityRole="tab" accessibilityLabel={!allowLocalPreview && value === "creation" ? favoritesCopy.products : zhCN.profileHome[value]} accessibilityState={{ selected: savedFilter === value }} hitSlop={touchTargets.compactHeaderHitSlop} onPress={() => setSavedFilter(value)} style={[styles.subSwitchItem, savedFilter === value && styles.subSwitchItemActive]}>
                  <Text style={[styles.subSwitchText, savedFilter === value && styles.subSwitchTextActive]}>{!allowLocalPreview && value === "creation" ? favoritesCopy.products : value === "creation" ? zhCN.profileHome.creationShort : zhCN.profileHome.sharingShort}</Text>
                </Pressable>
              ))}
          </View>
        </View>

        {activeTab === 0 ? (
          identityReady ? workFilter === "creation" && onOpenConfirmedProduct && ownedWorks.session.sessionBinding
            ? <ProfileConfirmedWorks key={ownedWorks.session.sessionBinding} binding={ownedWorks.session.sessionBinding} onOpen={onOpenConfirmedProduct} onCreate={() => onNavigate("create")} />
            : <ProfileOwnedWorks sessionAuthenticated filter={workFilter} busy={ownedWorks.session.busy} onOpenSharedWork={onOpenSharedWork} onOpenPublishing={onOpenPublishing} onRetry={ownedWorks.retry} onSignIn={onOpenAccount} state={ownedWorks.state} />
            : <View style={styles.emptyState}><Text style={styles.emptyBody}>{accountCopy.protectedBody}</Text></View>
        ) : null}

        {activeTab === 2 && allowLocalPreview && savedFilter === "creation" ? (
          <>
            <LocalPreviewNotice message={zhCN.boundaries.localProfile} style={styles.previewBoundary} />
            <View style={styles.worksHeader}><SectionHeading title={`${accountCopy.localSaved} · ${savedWorks.length}`} /></View>
            {savedWorks.length ? <WorkGrid works={savedWorks} onCustomize={() => onNavigate("create")} onToggleSave={onToggleSave} /> : <View style={styles.emptyState}><View style={styles.emptyCircle}><AppIcon color={colors.muted} name="favorite" size={25} /></View><Text style={styles.emptyTitle}>还没有收藏</Text><Pressable accessibilityRole="button" onPress={() => onNavigate("market")} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}><Text style={styles.emptyActionText}>去市场看看</Text></Pressable></View>}
          </>
        ) : null}
        {activeTab === 2 && !allowLocalPreview && savedFilter === "creation" ? <ProfileProductFavorites onOpenProduct={onOpenProduct} onOpenAccount={onOpenAccount} /> : null}
        {activeTab === 2 && savedFilter === "sharing" ? (allowLocalPreview
          ? <View style={styles.emptyState}><Text accessibilityRole="header" style={styles.emptyTitle}>{accountCopy.savedUnavailableTitle}</Text><Text style={styles.emptyBody}>{accountCopy.savedUnavailableBody}</Text></View>
          : <ProfileSavedWorks onOpenWork={onOpenSharedWork} onOpenAccount={onOpenAccount} onExplore={() => onNavigate("discover")} />) : null}

      </ScrollView>

      <ProfileSettingsSheet visible={settingsVisible} reducedMotion={reducedMotion} maxHeight={layoutPolicy.sheetMaxHeight}
        onClose={() => setSettingsVisible(false)} onAccount={onOpenAccount} onAddresses={onOpenAddresses} onMessages={() => onOpenDestination("messages")}
        accountCard={<View style={styles.accountCard}><ProfileAvatar key={identity.avatarUrl ?? "anonymous"} url={identity.avatarUrl} /><View style={styles.accountCopy}><Text style={styles.accountName}>{identity.name}</Text><Text style={styles.accountMeta}>{identity.description}</Text></View></View>}
        preferences={identityReady ? <NotificationPreferencesSwitches controller={notificationCenter} /> : null} />
    </>
  );
}

/** The IDO number shown to people: the first 8 characters of the account id, never the full internal key. */
export function shortAccountId(accountId: string): string {
  return accountId.replaceAll("-", "").slice(0, 8).toUpperCase();
}

function ProfileAvatar({ url }: { readonly url: string | null }) {
  const [failed, setFailed] = useState(false);
  return url && !failed
    ? <Image accessibilityLabel={accountCopy.avatar} source={{ uri: url }} onError={() => setFailed(true)} style={styles.avatar} />
    : <View accessibilityLabel={accountCopy.avatarFallback} accessibilityRole="image" style={styles.avatarPlaceholder}><View style={styles.avatarHead} /><View style={styles.avatarShoulders} /></View>;
}

function WorkGrid({ works, onCustomize, onToggleSave }: { works: readonly (typeof profileWorks)[number][]; onCustomize?: () => void; onToggleSave?: (id: string) => void }) {
  const viewport = useWindowDimensions();
  const grid = useProductGrid(viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2);
  return (
    <View onLayout={grid.onLayout} style={styles.grid}>
      {works.map((work) => (
        <View key={work.title} style={[styles.workCard, { width: grid.cardWidth }]}>
          <View>
            <View style={styles.workImageWrap}>
            <Image source={work.image} resizeMode="cover" style={styles.workImage} />
            <View style={styles.workStatus}><Text style={styles.workStatusText}>{work.status}</Text></View>
            </View>
            <View style={styles.workFooter}>
              <Text numberOfLines={1} style={styles.workTitle}>{work.title}</Text>
              <Text numberOfLines={1} style={styles.workMeta}>{work.meta}</Text>
            </View>
          </View>
          {onToggleSave ? <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityRole="button" accessibilityLabel={`从本地收藏预览移除${work.title}`} hitSlop={touchTargets.compactIconHitSlop} onPress={() => onToggleSave(work.id)} style={({ pressed }) => [styles.unsaveButton, pressed && styles.pressed]}><AppIcon color={colors.inverse} filled name="favorite" size={14} /></Pressable> : null}
          {onCustomize ? <Pressable accessibilityRole="button" accessibilityLabel={`定制${work.title}`} onPress={onCustomize} style={({ pressed }) => [styles.savedCustomize, pressed && styles.pressed]}><Text style={styles.savedCustomizeText}>定制同款</Text></Pressable> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.md, paddingTop: 0, paddingBottom: spacing.lg, backgroundColor: colors.canvas },
  profileRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingBottom: spacing.lg },
  profileRowStacked: { flexDirection: "column", alignItems: "stretch" },
  headerAvatar: { paddingTop: (touchTargets.minimum - 24) / 2 },
  identityAction: { marginTop: spacing.sm, alignItems: "flex-start", minHeight: touchTargets.minimum },
  trustStrip: { marginBottom: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  trustStripLeft: { flex: 1, minWidth: 0, gap: 2 },
  trustStripTitle: { ...typography.label, color: colors.ink },
  trustStripSub: { ...typography.caption, color: colors.muted },
  trustStripAction: { ...typography.small, color: colors.ink, fontWeight: "700" },
  previewBoundary: { marginTop: spacing.sm },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.surface },
  avatarPlaceholder: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", gap: spacing.xxs },
  avatarHead: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.muted },
  avatarShoulders: { width: 26, height: 13, borderTopLeftRadius: 13, borderTopRightRadius: 13, backgroundColor: colors.muted },
  identity: { flex: 1, minWidth: 0, paddingTop: (touchTargets.minimum - 24) / 2 },
  identityStacked: { flex: 0, minWidth: 0, width: "100%", paddingTop: 0 },
  name: { ...typography.title, color: colors.ink },
  accountId: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  account: { ...typography.small, color: colors.muted, marginTop: 4 },
  headerActions: { flexDirection: "row", gap: 0, marginLeft: "auto" },
  headerActionsStacked: { position: "absolute", right: 0, top: 0 },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  headerBadge: { position: "absolute", top: 2, right: 2, minWidth: 17, minHeight: 17, borderRadius: 12, paddingHorizontal: 4, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  headerBadgeText: { color: colors.inverse, fontSize: 10, lineHeight: 15, fontWeight: "700" },
  stats: { minHeight: 76, marginTop: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, flexDirection: "row", flexWrap: "wrap", overflow: "hidden", ...shadows.card },
  stat: { flexGrow: 1, flexBasis: 96, minHeight: 76, padding: spacing.xs, alignItems: "center", justifyContent: "center" },
  statDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
  statValue: { fontSize: 20, lineHeight: 25, color: colors.ink, fontWeight: "900" },
  statLabel: { ...typography.small, color: colors.secondaryInk, marginTop: 2, textAlign: "center" },
  services: { flexDirection: "row", flexWrap: "wrap", borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, marginBottom: spacing.sm },
  service: { flexGrow: 1, flexBasis: 76, minHeight: 80, alignItems: "center", justifyContent: "center", padding: spacing.xs, gap: spacing.xs },
  serviceIcon: { width: 21, height: 21 },
  serviceText: { ...typography.small, color: colors.ink, textAlign: "center" },
  navBar: { minHeight: 48, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, marginBottom: spacing.sm },
  tabs: { flexDirection: "row", alignItems: "center", gap: 22 },
  tab: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", paddingHorizontal: 2 },
  tabUnderline: { position: "absolute", bottom: 0, width: 22, height: 2.5, borderRadius: 2, backgroundColor: colors.ink },
  tabText: { ...typography.body, color: colors.muted, fontWeight: "600" },
  tabTextActive: { fontSize: 16, lineHeight: 22, color: colors.ink, fontWeight: "800" },
  subSwitch: { flexDirection: "row", alignItems: "center", backgroundColor: colors.subduedFill, borderRadius: radii.xs, padding: 2, gap: 2 },
  subSwitchItem: { minHeight: 28, paddingHorizontal: 11, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  subSwitchItemActive: { backgroundColor: colors.surface, shadowColor: colors.ink, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 2, elevation: 1 },
  subSwitchText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  subSwitchTextActive: { color: colors.ink, fontWeight: "700" },
  tabBadge: { position: "absolute", top: -8, right: 2, minWidth: 17, minHeight: 17, borderRadius: 12, paddingHorizontal: 4, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  tabBadgeText: { color: colors.inverse, fontSize: 10, lineHeight: 15, fontWeight: "700" },
  worksHeader: { minHeight: 64, paddingVertical: spacing.sm, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  workActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  manageButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 11, alignItems: "center", justifyContent: "center" },
  manageButtonText: { ...typography.label, color: colors.secondaryInk, fontWeight: "900" },
  createButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
  buttonLabel: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  createButtonText: { ...typography.small, color: colors.ink, fontWeight: "800" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  workCard: { borderRadius: productCards.radius, overflow: "hidden", backgroundColor: colors.surface, ...shadows.card },
  workImageWrap: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill },
  workImage: { width: "100%", height: "100%" },
  workStatus: { position: "absolute", top: 10, left: 10, minHeight: 22, borderRadius: radii.pill, paddingHorizontal: 8, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
  workStatusText: { ...typography.utility, color: colors.ink, fontWeight: "800" },
  workFooter: { minHeight: 60, paddingHorizontal: 10, paddingVertical: 8 },
  workTitle: { ...typography.small, color: colors.ink, fontWeight: "800" },
  workMeta: { ...typography.utility, color: colors.secondaryInk, marginTop: 3 },
  unsaveButton: { position: "absolute", top: 10, right: 10, width: 30, height: 30, borderRadius: 15, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  savedCustomize: { minHeight: touchTargets.minimum, borderRadius: 12, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginHorizontal: 9, marginBottom: 9 },
  savedCustomizeText: { ...typography.label, color: colors.inverse },
  emptyState: { minHeight: 260, alignItems: "center", justifyContent: "center", padding: 24 },
  emptyCircle: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 12 },
  emptyBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 4 },
  emptyAction: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 14 },
  emptyActionText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  notificationsSection: { marginHorizontal: -spacing.lg, paddingTop: 14 },
  messageFilters: { paddingHorizontal: spacing.lg, gap: 7, paddingBottom: 12 },
  messageFilter: { minHeight: touchTargets.minimum, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  messageFilterActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  messageFilterText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  messageFilterTextActive: { color: colors.inverse },
  notificationList: { gap: 10, paddingHorizontal: spacing.lg },
  notificationCard: { minHeight: 96, borderRadius: 18, backgroundColor: colors.surface, padding: 14, flexDirection: "row", alignItems: "flex-start", ...shadows.card },
  notificationCardUnread: { borderWidth: 1, borderColor: "#BFDBFE" },
  noticeIcon: { width: 40, height: 40, borderRadius: 16, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", marginRight: 11 },
  noticeIconUnread: { backgroundColor: colors.infoSoft },
  noticeIconText: { ...typography.label, color: colors.secondaryInk },
  noticeIconTextUnread: { color: colors.info },
  noticeCopy: { flex: 1, minWidth: 0 },
  noticeTitleRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  noticeTitle: { ...typography.small, color: colors.ink, fontWeight: "900", flex: 1, minWidth: 0 },
  noticeBody: { ...typography.small, color: colors.secondaryInk, marginTop: 3 },
  noticeTimeRow: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 5 },
  noticeUnreadDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.info },
  noticeTime: { ...typography.utility, color: colors.muted },
  accountCard: { minHeight: 64, borderRadius: radii.md, backgroundColor: colors.raisedSurface, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", marginBottom: 8 },
  accountCopy: { flex: 1, marginLeft: 10 },
  accountName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  accountMeta: { ...typography.utility, color: colors.muted, marginTop: 2 },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.45 },
});
