import { useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { SectionHeading } from "../../shared/ui/Primitives";
import { useOwnedContentPublications } from "../publication/useOwnedContentPublications.ts";
import { NotificationPreferencesSwitches } from "./NotificationPreferencesSwitches.tsx";
import { ProfileNotifications } from "./ProfileNotifications.tsx";
import { ProfileOwnedWorks } from "./ProfileOwnedWorks.tsx";
import { useNotificationCenter } from "./useNotificationCenter.ts";
import { profileUnreadCount, profileWorkCount, resolveProfileIdentity } from "./profilePresentation.ts";

const copy = zhCN.entries.profile;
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
  initialTab: number;
  savedIds: readonly string[];
  onNavigate: (entry: ProductEntryKey) => void;
  onOpenAccount: () => void;
  onOpenAddresses: () => void;
  onOpenHistory: () => void;
  onOpenOrders: () => void;
  onOpenPublishing: () => void;
  onToggleSave: (id: string) => void;
};

export function ProfileScreen({ initialTab, savedIds, onNavigate, onOpenAccount, onOpenAddresses, onOpenHistory, onOpenOrders, onOpenPublishing, onToggleSave }: ProfileScreenProps) {
  const reducedMotion = useReducedMotion();
  const ownedWorks = useOwnedContentPublications();
  const notificationCenter = useNotificationCenter();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [activeTab, setActiveTab] = useState(initialTab);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const identity = resolveProfileIdentity(ownedWorks.session);
  const identityReady = identity.status === "ready";
  const stackedIdentity = layoutPolicy.isLargeText || identity.name.length > 16;
  const unread = profileUnreadCount(notificationCenter.state, identityReady);
  const unreadCount = unread.count;
  const allowLocalPreview = mobileApiConfiguration.status === "unavailable";
  const savedWorks = profileWorks.filter((work) => savedIds.includes(work.id));
  const ownedWorkCount = profileWorkCount(ownedWorks.state, identityReady);
  const statValues = [ownedWorkCount.value, accountCopy.ordersValue, allowLocalPreview ? String(savedWorks.length) : "—"];
  const statLabels = [ownedWorkCount.label, accountCopy.ordersHint, allowLocalPreview ? accountCopy.localSavedHint : accountCopy.savedUnavailableTitle];
  const selectSection = (index: number) => {
    if (index === 1) {
      onOpenOrders();
      return;
    }
    setActiveTab(index);
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.profileRow, stackedIdentity && styles.profileRowStacked]}>
          <ProfileAvatar key={identity.avatarUrl ?? "anonymous"} url={identity.avatarUrl} />
          <View accessibilityLiveRegion={identity.status === "offline" || identity.status === "error" ? "assertive" : "polite"} accessibilityRole={identity.status === "offline" || identity.status === "error" ? "alert" : undefined} style={[styles.identity, stackedIdentity && styles.identityStacked]}>
            <Text accessibilityRole="header" style={styles.name}>{identity.name}</Text>
            <Text style={styles.account}>{identity.description}</Text>
          </View>
          <View style={[styles.headerActions, stackedIdentity && styles.headerActionsStacked]}>
            <Pressable accessibilityRole="button" accessibilityLabel={unread.label} onPress={() => setActiveTab(3)} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
              <AppIcon name="comment" color={colors.ink} size={20} />{unreadCount !== null && unreadCount > 0 ? <View style={styles.headerBadge}><Text style={styles.headerBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text></View> : null}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="设置" onPress={() => setSettingsVisible(true)} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><SettingsGlyph /></Pressable>
          </View>
        </View>

        <View accessibilityLiveRegion="polite" style={styles.identityAction}>
          {identity.status === "loading" ? <ActivityIndicator accessibilityLabel={accountCopy.loadingName} color={colors.info} /> : null}
          {identity.action ? <Pressable accessibilityRole="button" accessibilityHint={identity.action === "account" ? accountCopy.profileHint : accountCopy.unverifiedBody} accessibilityState={{ busy: ownedWorks.session.busy, disabled: ownedWorks.session.busy }} disabled={ownedWorks.session.busy} onPress={identity.action === "account" ? onOpenAccount : () => void ownedWorks.session.verify()} style={({ pressed }) => [styles.manageButton, ownedWorks.session.busy && styles.disabled, pressed && !ownedWorks.session.busy && styles.pressed]}><Text style={styles.manageButtonText}>{identity.action === "account" && ownedWorks.session.status === "signed-out" ? accountCopy.signIn : identity.action === "account" ? accountCopy.openAccount : accountCopy.verify}</Text></Pressable> : null}
        </View>

        <View style={styles.stats}>
          {copy.stats.map((stat, index) => (
            <Pressable key={stat.label} accessibilityRole="button" accessibilityLabel={statLabels[index]} onPress={() => selectSection(index)} style={({ pressed }) => [styles.stat, index > 0 && styles.statDivider, pressed && styles.pressed]}>
              <Text style={styles.statValue}>{statValues[index]}</Text>
              <Text style={styles.statLabel}>{index === 2 && allowLocalPreview ? accountCopy.localSaved : stat.label}</Text>
            </Pressable>
          ))}
        </View>

        <View accessibilityRole="tablist" style={styles.tabs}>
          {copy.tabs.map((tab, index) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === index }}
              onPress={() => selectSection(index)}
              style={({ pressed }) => [styles.tab, activeTab === index && styles.tabActive, pressed && styles.pressed]}
            >
              <Text style={[styles.tabText, activeTab === index && styles.tabTextActive]}>{tab}</Text>
              {index === 3 && unreadCount !== null && unreadCount > 0 ? <View style={styles.tabBadge}><Text style={styles.tabBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text></View> : null}
            </Pressable>
          ))}
        </View>

        {activeTab === 0 ? (
          <>
            <View style={styles.worksHeader}>
              <SectionHeading title={copy.worksTitle} />
              <View style={styles.workActions}>
                <Pressable accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.manageButton, pressed && styles.pressed]}><Text style={styles.manageButtonText}>发布管理</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => onNavigate("create")} style={({ pressed }) => [styles.createButton, pressed && styles.pressed]}><View style={styles.buttonLabel}><AppIcon color={colors.ink} name="plus" size={14} /><Text style={styles.createButtonText}>{copy.create}</Text></View></Pressable>
              </View>
            </View>
            {identityReady ? <ProfileOwnedWorks busy={ownedWorks.session.busy} onOpenPublishing={onOpenPublishing} onRetry={ownedWorks.retry} onSignIn={() => void ownedWorks.session.signIn()} state={ownedWorks.state} /> : <View style={styles.emptyState}><Text style={styles.emptyBody}>{accountCopy.protectedBody}</Text></View>}
          </>
        ) : null}

        {activeTab === 2 && allowLocalPreview ? (
          <>
            <LocalPreviewNotice message={zhCN.boundaries.localProfile} style={styles.previewBoundary} />
            <View style={styles.worksHeader}><SectionHeading title={`${accountCopy.localSaved} · ${savedWorks.length}`} /></View>
            {savedWorks.length ? <WorkGrid works={savedWorks} onCustomize={() => onNavigate("create")} onToggleSave={onToggleSave} /> : <View style={styles.emptyState}><View style={styles.emptyCircle}><AppIcon color={colors.muted} name="favorite" size={25} /></View><Text style={styles.emptyTitle}>还没有收藏</Text><Text style={styles.emptyBody}>在首页或市场收藏喜欢的产品，{`\n`}它们就会出现在这里。</Text><Pressable accessibilityRole="button" onPress={() => onNavigate("market")} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}><Text style={styles.emptyActionText}>去市场看看</Text></Pressable></View>}
          </>
        ) : null}
        {activeTab === 2 && !allowLocalPreview ? <View style={styles.emptyState}><Text accessibilityRole="header" style={styles.emptyTitle}>{accountCopy.savedUnavailableTitle}</Text><Text style={styles.emptyBody}>{accountCopy.savedUnavailableBody}</Text></View> : null}

        {activeTab === 3 ? (
          <View style={styles.notificationsSection}>
            {identityReady ? <ProfileNotifications controller={notificationCenter} /> : <View style={styles.emptyState}><Text style={styles.emptyBody}>{accountCopy.protectedBody}</Text></View>}
          </View>
        ) : null}
      </ScrollView>

      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setSettingsVisible(false)} transparent visible={settingsVisible}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭设置" accessibilityRole="button" onPress={() => setSettingsVisible(false)} style={styles.scrim} />
          <View accessibilityViewIsModal style={[styles.settingsSheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
            <View style={styles.sheetHandle} />
            <ScrollView contentContainerStyle={styles.settingsContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.settingsScroll}>
              <View style={styles.settingsHeader}>
                <View style={styles.settingCopy}><Text style={styles.settingsTitle}>偏好设置</Text><Text style={styles.settingsSubtitle}>{accountCopy.settingsSubtitle}</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel="关闭" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setSettingsVisible(false)} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={16} /></Pressable>
              </View>
              <View style={styles.accountCard}><ProfileAvatar key={identity.avatarUrl ?? "anonymous"} url={identity.avatarUrl} /><View style={styles.accountCopy}><Text style={styles.accountName}>{identity.name}</Text><Text style={styles.accountMeta}>{identity.description}</Text></View></View>
              <Pressable accessibilityHint="打开账号、隐私与安全" accessibilityRole="button" onPress={() => { setSettingsVisible(false); onOpenAccount(); }} style={({ pressed }) => [styles.accountCenterRow, pressed && styles.rowPressed]}><View style={styles.settingCopy}><Text style={styles.accountCenterTitle}>账号、隐私与安全</Text><Text style={styles.accountCenterBody}>资料、数据副本、MFA 与账号注销</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
              <Pressable accessibilityHint="打开真实收货地址管理" accessibilityRole="button" onPress={() => { setSettingsVisible(false); onOpenAddresses(); }} style={({ pressed }) => [styles.historyRow, pressed && styles.rowPressed]}><View style={styles.settingCopy}><Text style={styles.accountCenterTitle}>收货地址</Text><Text style={styles.accountCenterBody}>{accountCopy.addressesBody}</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
              <Pressable accessibilityHint={`打开${zhCN.entries.history.title}`} accessibilityRole="button" onPress={() => { setSettingsVisible(false); onOpenHistory(); }} style={({ pressed }) => [styles.historyRow, pressed && styles.rowPressed]}><View style={styles.settingCopy}><Text style={styles.accountCenterTitle}>{zhCN.entries.history.title}</Text><Text style={styles.accountCenterBody}>作品、商品与创作者浏览记录</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
              {identityReady ? <NotificationPreferencesSwitches controller={notificationCenter} /> : null}
              <Pressable accessibilityRole="button" accessibilityHint={accountCopy.profileHint} onPress={() => { setSettingsVisible(false); onOpenAccount(); }} style={({ pressed }) => [styles.historyRow, pressed && styles.rowPressed]}><View style={styles.settingCopy}><Text style={styles.accountCenterTitle}>{accountCopy.preferencesTitle}</Text><Text style={styles.accountCenterBody}>{accountCopy.preferencesBody}</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

function ProfileAvatar({ url }: { readonly url: string | null }) {
  const [failed, setFailed] = useState(false);
  return url && !failed
    ? <Image accessibilityLabel={accountCopy.avatar} source={{ uri: url }} onError={() => setFailed(true)} style={styles.avatar} />
    : <View accessibilityLabel={accountCopy.avatarFallback} accessibilityRole="image" style={styles.avatarPlaceholder}><View style={styles.avatarHead} /><View style={styles.avatarShoulders} /></View>;
}

function WorkGrid({ works, onCustomize, onToggleSave }: { works: readonly (typeof profileWorks)[number][]; onCustomize?: () => void; onToggleSave?: (id: string) => void }) {
  return (
    <View style={styles.grid}>
      {works.map((work) => (
        <View key={work.title} style={styles.workCard}>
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

function SettingsGlyph() {
  return (
    <View accessible={false} style={styles.settingsGlyph}>
      <View style={[styles.settingsGlyphLine, styles.settingsGlyphLineTop]} />
      <View style={[styles.settingsGlyphLine, styles.settingsGlyphLineMiddle]} />
      <View style={[styles.settingsGlyphLine, styles.settingsGlyphLineBottom]} />
      <View style={[styles.settingsGlyphKnob, styles.settingsGlyphKnobTop]} />
      <View style={[styles.settingsGlyphKnob, styles.settingsGlyphKnobMiddle]} />
      <View style={[styles.settingsGlyphKnob, styles.settingsGlyphKnobBottom]} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: 18, paddingBottom: 20, backgroundColor: colors.canvas },
  profileRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  profileRowStacked: { flexDirection: "column", alignItems: "stretch" },
  identityAction: { marginTop: spacing.sm, alignItems: "flex-start", minHeight: touchTargets.minimum },
  previewBoundary: { marginTop: spacing.sm },
  avatar: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.surface },
  avatarPlaceholder: { width: 56, height: 56, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", gap: spacing.xxs },
  avatarHead: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.muted },
  avatarShoulders: { width: 26, height: 13, borderTopLeftRadius: 13, borderTopRightRadius: 13, backgroundColor: colors.muted },
  identity: { flex: 1, minWidth: 140 },
  identityStacked: { flex: 0, minWidth: 0, width: "100%" },
  name: { ...typography.title, color: colors.ink },
  account: { ...typography.small, color: colors.info, marginTop: 1 },
  headerActions: { flexDirection: "row", gap: spacing.sm, marginLeft: "auto" },
  headerActionsStacked: { position: "absolute", right: 0, top: 0 },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  settingsGlyph: { width: 20, height: 20 },
  settingsGlyphLine: { position: "absolute", left: 2, right: 2, height: 2, borderRadius: 1, backgroundColor: colors.ink },
  settingsGlyphLineTop: { top: 4 },
  settingsGlyphLineMiddle: { top: 9 },
  settingsGlyphLineBottom: { top: 14 },
  settingsGlyphKnob: { position: "absolute", width: 5, height: 5, borderRadius: 3, borderWidth: 1.5, borderColor: colors.ink, backgroundColor: colors.surface },
  settingsGlyphKnobTop: { left: 5, top: 2.5 },
  settingsGlyphKnobMiddle: { right: 5, top: 7.5 },
  settingsGlyphKnobBottom: { left: 7, top: 12.5 },
  headerBadge: { position: "absolute", top: -4, right: -2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  headerBadgeText: { color: colors.inverse, fontSize: 8, lineHeight: 10, fontWeight: "800" },
  stats: { minHeight: 76, marginTop: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, flexDirection: "row", flexWrap: "wrap", overflow: "hidden", ...shadows.card },
  stat: { flexGrow: 1, flexBasis: 96, minHeight: 76, padding: spacing.xs, alignItems: "center", justifyContent: "center" },
  statDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
  statValue: { fontSize: 20, lineHeight: 25, color: colors.ink, fontWeight: "900" },
  statLabel: { ...typography.small, color: colors.secondaryInk, marginTop: 2, textAlign: "center" },
  tabs: { minHeight: 46, marginHorizontal: -spacing.lg, marginTop: 14, borderRadius: 0, backgroundColor: colors.softFill, paddingHorizontal: spacing.lg, paddingVertical: 4, flexDirection: "row" },
  tab: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.sm, alignItems: "center", justifyContent: "center", paddingVertical: spacing.xs },
  tabActive: { backgroundColor: colors.surface, ...shadows.card },
  tabText: { ...typography.small, color: colors.muted, fontWeight: "600" },
  tabTextActive: { color: colors.ink, fontWeight: "800" },
  tabBadge: { position: "absolute", top: -8, right: 2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  tabBadgeText: { color: colors.inverse, fontSize: 8, lineHeight: 10, fontWeight: "800" },
  worksHeader: { minHeight: 64, paddingVertical: spacing.sm, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  workActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  manageButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 11, alignItems: "center", justifyContent: "center" },
  manageButtonText: { ...typography.label, color: colors.secondaryInk, fontWeight: "900" },
  createButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
  buttonLabel: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  createButtonText: { ...typography.small, color: colors.ink, fontWeight: "800" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12 },
  workCard: { width: "48.4%", borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, ...shadows.card },
  workImageWrap: { width: "100%", height: 160, backgroundColor: colors.softFill },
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
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  settingsSheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 34 },
  sheetHandle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  settingsScroll: { flexShrink: 1 },
  settingsContent: { paddingBottom: spacing.xs },
  settingsHeader: { minHeight: 66, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  settingsTitle: { ...typography.title, color: colors.ink },
  settingsSubtitle: { ...typography.utility, color: colors.muted, marginTop: 2 },
  closeButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  accountCard: { minHeight: 64, borderRadius: radii.md, backgroundColor: colors.raisedSurface, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", marginBottom: 8 },
  accountCopy: { flex: 1, marginLeft: 10 },
  accountName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  accountMeta: { ...typography.utility, color: colors.muted, marginTop: 2 },
  accountCenterRow: { minHeight: 64, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 13, marginBottom: 2, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  historyRow: { minHeight: 64, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 13, marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accountCenterTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  accountCenterBody: { ...typography.utility, color: colors.muted, marginTop: 2 },
  rowPressed: { backgroundColor: colors.softFill },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.45 },
  settingCopy: { flex: 1, minWidth: 0 },
});
