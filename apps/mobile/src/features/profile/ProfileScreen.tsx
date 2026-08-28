import { useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { demoOrders } from "../../shared/catalog/demoOrders";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { SectionHeading } from "../../shared/ui/Primitives";
import { useOwnedContentPublications } from "../publication/useOwnedContentPublications.ts";
import { ProfileOwnedWorks } from "./ProfileOwnedWorks.tsx";

const copy = zhCN.entries.profile;
const avatar = require("../../../assets/ido-auth-original.png");

const profileWorks = [
  { id: "shell", title: "夜航几何机能外套", meta: "服装 · 三层防水机能尼龙", status: "已发布", image: require("../../../assets/technical-shell-black.webp") },
  { id: "coat", title: "蓝线建筑廓形长外套", meta: "服装 · 复合羊毛棉", status: "已购买", image: require("../../../assets/architectural-coat-ivory.webp") },
  { id: "lilac", title: "暮色渐变飞行夹克", meta: "服装 · 再生绒面尼龙", status: "创作中", image: require("../../../assets/longsleeve-lilac.webp") },
  { id: "frost", title: "银线阔腿机能裤", meta: "裤子 · 高密机能斜纹布", status: "已发布", image: require("../../../assets/trousers-frost-grey.webp") },
  { id: "lava", title: "熔岩雪脊滑雪服", meta: "服装 · 雪山系列", status: "已发布", image: require("../../../assets/ski-lava-ridge.webp") },
  { id: "bag", title: "烟雾新月手袋", meta: "配饰 · 柔雾皮革", status: "已收藏", image: require("../../../assets/crescent-bag-smoke.webp") },
] as const;

const notifications = [
  { cat: "订单", icon: "订", title: "猫爪银戒已进入制作阶段", body: "制作方已确认，预计 7 个工作日完成", time: "刚刚", unread: true },
  { cat: "订单", icon: "订", title: "星月项链已发货", body: "顺丰快递 SF1234567890，预计明天到达", time: "1小时前", unread: true },
  { cat: "创作建议", icon: "创", title: "作品可以继续优化", body: "你的草稿「星月吊坠」有一条新的视觉建议", time: "昨天", unread: true },
  { cat: "作品", icon: "作", title: "作品已发布", body: "「猫爪银戒 · 极简版」已出现在你的展示空间", time: "昨天", unread: false },
  { cat: "互动", icon: "互", title: "有人定制了你的作品", body: "Li Ming 基于「猫爪银戒」定制了新版本", time: "昨天", unread: false },
  { cat: "互动", icon: "互", title: "有人购买了你的作品", body: "Chen Xiao 购买了「极简耳饰套装」¥560", time: "2天前", unread: false },
  { cat: "互动", icon: "互", title: "Zhang Wei 收藏了你的作品", body: "猫爪银戒 · 极简版 被收藏了", time: "2天前", unread: false },
  { cat: "通知", icon: "通", title: "平台公告", body: "新增树脂材质支持，快去试试吧！", time: "3天前", unread: false },
  { cat: "客服", icon: "客", title: "客服回复", body: "关于您咨询的戒指尺寸问题已有答复", time: "3天前", unread: false },
] as const;
const messageCategories = ["全部", "订单", "创作建议", "作品", "互动", "通知", "客服"] as const;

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
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [activeTab, setActiveTab] = useState(initialTab);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [messageCategory, setMessageCategory] = useState<(typeof messageCategories)[number]>("全部");
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [publicByDefault, setPublicByDefault] = useState(false);
  const unreadCount = notifications.filter((item) => item.unread).length;
  const visibleNotifications = messageCategory === "全部" ? notifications : notifications.filter((item) => item.cat === messageCategory);
  const savedWorks = profileWorks.filter((work) => savedIds.includes(work.id));
  const ownedWorkCount = ownedWorks.state.status === "content" || ownedWorks.state.status === "empty" ? ownedWorks.state.items.length : null;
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
        <View style={styles.profileRow}>
          <View style={styles.avatarWrap}>
            <Image source={avatar} style={styles.avatar} />
            <View style={styles.sparkBadge}><Text style={styles.sparkBadgeText}>✦</Text></View>
          </View>
          <View style={styles.identity}>
            <Text style={styles.name}>{copy.name}</Text>
            <Text style={styles.account}>{copy.account}</Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={`消息，${unreadCount} 条未读`} onPress={() => setActiveTab(3)} style={styles.headerButton}>
              <Text style={styles.headerButtonText}>▱</Text><View style={styles.headerBadge}><Text style={styles.headerBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text></View>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="设置" onPress={() => setSettingsVisible(true)} style={styles.headerButton}><SettingsGlyph /></Pressable>
          </View>
        </View>

        <LocalPreviewNotice message={zhCN.boundaries.localProfile} style={styles.previewBoundary} />

        <View style={styles.stats}>
          {copy.stats.map((stat, index) => (
            <Pressable key={stat.label} accessibilityRole="button" onPress={() => selectSection(index)} style={[styles.stat, index > 0 && styles.statDivider]}>
              <Text style={styles.statValue}>{index === 0 ? ownedWorkCount ?? "—" : index === 1 ? demoOrders.length : index === 2 ? savedWorks.length : stat.value}</Text>
              <Text style={styles.statLabel}>{stat.label}</Text>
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
              style={[styles.tab, activeTab === index && styles.tabActive]}
            >
              <Text style={[styles.tabText, activeTab === index && styles.tabTextActive]}>{tab}</Text>
              {index === 3 ? <View style={styles.tabBadge}><Text style={styles.tabBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text></View> : null}
            </Pressable>
          ))}
        </View>

        {activeTab === 0 ? (
          <>
            <View style={styles.worksHeader}>
              <SectionHeading title={copy.worksTitle} />
              <View style={styles.workActions}>
                <Pressable accessibilityRole="button" onPress={onOpenPublishing} style={styles.manageButton}><Text style={styles.manageButtonText}>发布管理</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => onNavigate("create")} style={({ pressed }) => [styles.createButton, pressed && styles.pressed]}><View style={styles.buttonLabel}><AppIcon color={colors.ink} name="plus" size={14} /><Text style={styles.createButtonText}>{copy.create}</Text></View></Pressable>
              </View>
            </View>
            <ProfileOwnedWorks busy={ownedWorks.session.busy} onOpenPublishing={onOpenPublishing} onRetry={ownedWorks.retry} onSignIn={() => void ownedWorks.session.signIn()} state={ownedWorks.state} />
          </>
        ) : null}

        {activeTab === 2 ? (
          <>
            <View style={styles.worksHeader}><SectionHeading title={`${savedWorks.length} 件收藏`} /></View>
            {savedWorks.length ? <WorkGrid works={savedWorks} onCustomize={() => onNavigate("create")} onToggleSave={onToggleSave} /> : <View style={styles.emptyState}><View style={styles.emptyCircle}><AppIcon color={colors.muted} name="favorite" size={25} /></View><Text style={styles.emptyTitle}>还没有收藏</Text><Text style={styles.emptyBody}>在首页或市场收藏喜欢的产品，{`\n`}它们就会出现在这里。</Text><Pressable accessibilityRole="button" onPress={() => onNavigate("market")} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}><Text style={styles.emptyActionText}>去市场看看</Text></Pressable></View>}
          </>
        ) : null}

        {activeTab === 3 ? (
          <View style={styles.notificationsSection}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.messageFilters}>
              {messageCategories.map((category) => <Pressable key={category} accessibilityRole="button" accessibilityState={{ selected: category === messageCategory }} onPress={() => setMessageCategory(category)} style={[styles.messageFilter, category === messageCategory && styles.messageFilterActive]}><Text style={[styles.messageFilterText, category === messageCategory && styles.messageFilterTextActive]}>{category}{category === "全部" ? ` (${unreadCount})` : ""}</Text></Pressable>)}
            </ScrollView>
            <View style={styles.notificationList}>
            {visibleNotifications.map((notice) => (
              <View key={notice.title} style={[styles.notificationCard, notice.unread && styles.notificationCardUnread]}>
                <View accessible={false} style={[styles.noticeIcon, notice.unread && styles.noticeIconUnread]}><Text style={[styles.noticeIconText, notice.unread && styles.noticeIconTextUnread]}>{notice.icon}</Text></View>
                <View style={styles.noticeCopy}>
                  <View style={styles.noticeTitleRow}><Text style={styles.noticeTitle}>{notice.title}</Text><View style={styles.noticeTimeRow}>{notice.unread ? <View style={styles.noticeUnreadDot} /> : null}<Text style={styles.noticeTime}>{notice.time}</Text></View></View>
                  <Text style={styles.noticeBody}>{notice.body}</Text>
                </View>
              </View>
            ))}
            </View>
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
                <View><Text style={styles.settingsTitle}>偏好设置</Text><Text style={styles.settingsSubtitle}>演示设置只保存在当前设备</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel="关闭" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setSettingsVisible(false)} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={16} /></Pressable>
              </View>
              <View style={styles.accountCard}><Image source={avatar} style={styles.accountAvatar} /><View style={styles.accountCopy}><Text style={styles.accountName}>{copy.name}</Text><Text style={styles.accountMeta}>{copy.account}</Text></View></View>
              <Pressable accessibilityHint="打开账号、隐私与安全" accessibilityRole="button" onPress={() => { setSettingsVisible(false); onOpenAccount(); }} style={({ pressed }) => [styles.accountCenterRow, pressed && styles.rowPressed]}><View><Text style={styles.accountCenterTitle}>账号、隐私与安全</Text><Text style={styles.accountCenterBody}>资料、数据副本、MFA 与账号注销</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
              <Pressable accessibilityHint="打开真实收货地址管理" accessibilityRole="button" onPress={() => { setSettingsVisible(false); onOpenAddresses(); }} style={({ pressed }) => [styles.historyRow, pressed && styles.rowPressed]}><View><Text style={styles.accountCenterTitle}>收货地址</Text><Text style={styles.accountCenterBody}>真实服务端地址、幂等写入与版本冲突保护</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
              <Pressable accessibilityHint={`打开${zhCN.entries.history.title}`} accessibilityRole="button" onPress={() => { setSettingsVisible(false); onOpenHistory(); }} style={({ pressed }) => [styles.historyRow, pressed && styles.rowPressed]}><View><Text style={styles.accountCenterTitle}>{zhCN.entries.history.title}</Text><Text style={styles.accountCenterBody}>作品、商品与创作者浏览记录</Text></View><AppIcon color={colors.muted} name="chevron-right" size={17} /></Pressable>
              {[
                { label: "消息提醒", description: "订单、互动和创作进度", value: notificationEnabled, toggle: () => setNotificationEnabled((value) => !value) },
                { label: "自动保存创作", description: "编辑时持续保存草稿", value: autoSaveEnabled, toggle: () => setAutoSaveEnabled((value) => !value) },
                { label: "作品默认公开", description: "发布时允许社区浏览", value: publicByDefault, toggle: () => setPublicByDefault((value) => !value) },
              ].map((item) => (
                <Pressable key={item.label} accessibilityRole="switch" accessibilityState={{ checked: item.value }} onPress={item.toggle} style={styles.settingRow}><View style={styles.settingCopy}><Text style={styles.settingLabel}>{item.label}</Text><Text style={styles.settingDescription}>{item.description}</Text></View><View style={[styles.switchTrack, item.value && styles.switchTrackActive]}><View style={[styles.switchThumb, item.value && styles.switchThumbActive]} /></View></Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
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
  profileRow: { flexDirection: "row", alignItems: "center" },
  previewBoundary: { marginTop: spacing.sm },
  avatarWrap: { width: 58, height: 58 },
  avatar: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.surface },
  sparkBadge: { position: "absolute", right: -1, bottom: -1, width: 19, height: 19, borderRadius: 7, backgroundColor: colors.ink, borderWidth: 2, borderColor: colors.canvas, alignItems: "center", justifyContent: "center" },
  sparkBadgeText: { color: colors.inverse, fontSize: 10, lineHeight: 11 },
  identity: { flex: 1, minWidth: 0, marginLeft: 11 },
  name: { fontSize: 20, lineHeight: 26, color: colors.ink, fontWeight: "900" },
  account: { ...typography.small, color: colors.info, marginTop: 1 },
  headerActions: { flexDirection: "row", gap: 6 },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  headerButtonText: { color: colors.ink, fontSize: 17, lineHeight: 20 },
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
  stats: { minHeight: 76, marginTop: 16, borderRadius: 18, backgroundColor: colors.surface, flexDirection: "row", overflow: "hidden", ...shadows.card },
  stat: { flex: 1, alignItems: "center", justifyContent: "center" },
  statDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
  statValue: { fontSize: 20, lineHeight: 25, color: colors.ink, fontWeight: "900" },
  statLabel: { ...typography.small, color: colors.secondaryInk, marginTop: 2 },
  tabs: { minHeight: 46, marginHorizontal: -spacing.lg, marginTop: 14, borderRadius: 0, backgroundColor: colors.softFill, paddingHorizontal: spacing.lg, paddingVertical: 4, flexDirection: "row" },
  tab: { flex: 1, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: colors.surface, ...shadows.card },
  tabText: { ...typography.small, color: colors.muted, fontWeight: "600" },
  tabTextActive: { color: colors.ink, fontWeight: "800" },
  tabBadge: { position: "absolute", top: -8, right: 2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  tabBadgeText: { color: colors.inverse, fontSize: 8, lineHeight: 10, fontWeight: "800" },
  worksHeader: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  workActions: { flexDirection: "row", alignItems: "center", gap: 7 },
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
  closeButton: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  accountCard: { minHeight: 64, borderRadius: radii.md, backgroundColor: colors.raisedSurface, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", marginBottom: 8 },
  accountAvatar: { width: 42, height: 42, borderRadius: 13 },
  accountCopy: { flex: 1, marginLeft: 10 },
  accountName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  accountMeta: { ...typography.utility, color: colors.muted, marginTop: 2 },
  accountCenterRow: { minHeight: 64, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 13, marginBottom: 2, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  historyRow: { minHeight: 64, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 13, marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accountCenterTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  accountCenterBody: { ...typography.utility, color: colors.muted, marginTop: 2 },
  rowPressed: { backgroundColor: colors.softFill },
  pressed: { opacity: 0.68 },
  settingRow: { minHeight: 64, borderRadius: radii.md, backgroundColor: colors.raisedSurface, paddingHorizontal: 13, marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  settingCopy: { flex: 1, minWidth: 0 },
  settingLabel: { ...typography.small, color: colors.ink, fontWeight: "900" },
  settingDescription: { ...typography.utility, color: colors.muted, marginTop: 2 },
  switchTrack: { width: 42, height: 25, borderRadius: 13, backgroundColor: colors.subduedFill, padding: 4 },
  switchTrackActive: { backgroundColor: colors.teal },
  switchThumb: { width: 17, height: 17, borderRadius: 9, backgroundColor: colors.surface, ...shadows.card },
  switchThumbActive: { transform: [{ translateX: 17 }] },
});
