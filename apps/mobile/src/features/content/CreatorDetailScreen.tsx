import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { demoCatalog, type DemoProductId } from "../../shared/catalog/demoCatalog";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { ProductRow } from "../../shared/ui/ProductRow";
import { ShareSheet } from "../../shared/ui/ShareSheet";

const copy = zhCN.entries.creatorDetail;
const avatar = require("../../../assets/creator-zdy-avatar.webp");
const backIcon = require("../../../assets/history-back.png");
const creatorWorks = [
  { id: "polar", title: "极昼冰川计划", meta: "860 喜欢", image: require("../../../assets/ski-polar-glacier.webp") },
  { id: "shell", title: "黑色机能外壳", meta: "可定制", image: require("../../../assets/technical-shell-black.webp") },
] as const;

export type CreatorDetailState = {
  activeTab: keyof typeof copy.tabs;
  followed: boolean;
};

export const initialCreatorDetailState: CreatorDetailState = { activeTab: "works", followed: false };

type CreatorDetailScreenProps = {
  state: CreatorDetailState;
  onBack: () => void;
  onChangeState: (next: CreatorDetailState) => void;
  onOpenContent: () => void;
  onOpenProduct: (id?: DemoProductId) => void;
};

export function CreatorDetailScreen({ state, onBack, onChangeState, onOpenContent, onOpenProduct }: CreatorDetailScreenProps) {
  const { width } = useWindowDimensions();
  const [shareVisible, setShareVisible] = useState(false);
  const [notice, setNotice] = useState("");
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const workWidth = (width - horizontalPadding * 2 - spacing.xs) / 2;
  const selectTab = (activeTab: CreatorDetailState["activeTab"]) => onChangeState({ ...state, activeTab });
  const toggleFollow = () => {
    onChangeState({ ...state, followed: !state.followed });
    setNotice(copy.localFollowNotice);
    setTimeout(() => setNotice(""), 1800);
  };

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="返回" accessibilityRole="button" hitSlop={touchTargets.compactHeaderHitSlop} onPress={onBack} style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}><Image accessible={false} source={backIcon} style={styles.backIcon} /></Pressable>
        <View style={styles.headerCopy}><Text style={styles.headerName}>{copy.name}</Text><Text style={styles.headerSubtitle}>{copy.subtitle}</Text></View>
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: horizontalPadding }]} showsVerticalScrollIndicator={false}>
        <View style={styles.profileCard}>
          <View style={styles.identityRow}>
            <Image accessibilityLabel={`${copy.name}头像`} source={avatar} style={styles.avatar} />
            <View style={styles.identityCopy}>
              <Text style={styles.name}>{copy.name}</Text>
              <Text numberOfLines={2} style={styles.description}>{copy.description}</Text>
              <View style={styles.profileActions}>
                <Pressable accessibilityHint="仅更新本地演示状态" accessibilityRole="button" accessibilityState={{ selected: state.followed }} onPress={toggleFollow} style={({ pressed }) => [styles.followButton, state.followed && styles.followButtonSelected, pressed && styles.pressed]}><Text style={[styles.followText, state.followed && styles.followTextSelected]}>{state.followed ? copy.followed : copy.follow}</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => setShareVisible(true)} style={({ pressed }) => [styles.shareButton, pressed && styles.pressed]}><Text style={styles.shareText}>{copy.share}</Text></Pressable>
              </View>
            </View>
          </View>
          <View style={styles.statsRow}>
            {copy.stats.map((stat) => <View key={stat.label} accessibilityLabel={`${stat.label}${stat.value}`} style={styles.stat}><Text style={styles.statValue}>{stat.value}</Text><Text style={styles.statLabel}>{stat.label}</Text></View>)}
          </View>
        </View>

        <View accessibilityRole="tablist" style={styles.tabs}>
          {(Object.keys(copy.tabs) as CreatorDetailState["activeTab"][]).map((tab) => {
            const selected = state.activeTab === tab;
            return <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => selectTab(tab)} style={({ pressed }) => [styles.tab, selected && styles.tabSelected, pressed && styles.pressed]}><Text style={[styles.tabText, selected && styles.tabTextSelected]}>{copy.tabs[tab]}</Text></Pressable>;
          })}
        </View>

        {state.activeTab === "works" ? (
          <>
            <View style={styles.workGrid}>
              {creatorWorks.map((work) => <Pressable key={work.id} accessibilityHint="打开作品详情" accessibilityLabel={`${work.title}，${work.meta}`} accessibilityRole="button" onPress={onOpenContent} style={({ pressed }) => [styles.workCard, { width: workWidth }, pressed && styles.pressed]}><Image accessible={false} source={work.image} style={[styles.workImage, { height: workWidth * 158 / 174 }]} /><View style={styles.workCopy}><Text numberOfLines={1} style={styles.workTitle}>{work.title}</Text><Text style={styles.workMeta}>{work.meta}</Text></View></Pressable>)}
            </View>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{copy.featuredProducts}</Text>
            <ProductRow image={demoCatalog.lava.image} meta="可定制 · 三层防水" onPress={() => onOpenProduct("lava")} price={demoCatalog.lava.price} title={demoCatalog.lava.title} />
          </>
        ) : null}

        {state.activeTab === "products" ? (
          <View style={styles.productList}>
            <ProductRow image={demoCatalog.lava.image} meta="可定制 · 三层防水" onPress={() => onOpenProduct("lava")} price={demoCatalog.lava.price} title={demoCatalog.lava.title} />
            <ProductRow image={demoCatalog.shell.image} meta="可定制 · 城市机能" onPress={() => onOpenProduct("shell")} price={demoCatalog.shell.price} title={demoCatalog.shell.title} />
          </View>
        ) : null}

        {state.activeTab === "intro" ? <View style={styles.introCard}><Text accessibilityRole="header" style={styles.introTitle}>关于创作者</Text><Text style={styles.introBody}>{copy.introduction}</Text><View style={styles.introTags}><Text style={styles.introTag}>认证创作者</Text><Text style={styles.introTag}>支持定制</Text><Text style={styles.introTag}>上海</Text></View></View> : null}
      </ScrollView>
      {notice ? <View accessibilityLiveRegion="polite" style={styles.notice}><Text style={styles.noticeText}>{notice}</Text></View> : null}
      <ShareSheet onClose={() => setShareVisible(false)} title={copy.name} visible={shareVisible} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { height: 56, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingHorizontal: spacing.xs, flexDirection: "row", alignItems: "center" },
  backButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  backIcon: { width: 22, height: 22, resizeMode: "contain" },
  headerCopy: { flex: 1, minWidth: 0, marginLeft: spacing.xxs },
  headerName: { ...typography.heading, color: colors.ink },
  headerSubtitle: { ...typography.small, color: colors.muted, marginTop: 1 },
  content: { paddingTop: 12, paddingBottom: spacing.xl },
  profileCard: { minHeight: 170, borderRadius: radii.xl, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: 18, paddingBottom: 10 },
  identityRow: { flexDirection: "row", minHeight: 106 },
  avatar: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.softFill },
  identityCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  name: { ...typography.title, color: colors.ink },
  description: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  profileActions: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.sm },
  followButton: { width: 92, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  followButtonSelected: { backgroundColor: colors.softFill },
  followText: { ...typography.small, color: colors.inverse },
  followTextSelected: { color: colors.ink },
  shareButton: { width: 92, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  shareText: { ...typography.small, color: colors.ink },
  statsRow: { flexDirection: "row", minHeight: 32 },
  stat: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xxs },
  statValue: { ...typography.heading, color: colors.ink },
  statLabel: { ...typography.small, color: colors.muted },
  tabs: { flexDirection: "row", gap: spacing.xs, marginTop: 13 },
  tab: { width: 76, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  tabSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  tabText: { ...typography.small, color: colors.ink },
  tabTextSelected: { color: colors.inverse },
  workGrid: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.sm },
  workCard: { overflow: "hidden", borderRadius: radii.lg, backgroundColor: colors.surface },
  workImage: { width: "100%", backgroundColor: colors.softFill, resizeMode: "cover" },
  workCopy: { minHeight: 72, paddingHorizontal: spacing.sm, justifyContent: "center" },
  workTitle: { ...typography.heading, color: colors.ink },
  workMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  sectionTitle: { ...typography.heading, color: colors.ink, marginTop: 18, marginBottom: spacing.sm },
  productList: { gap: spacing.sm, marginTop: spacing.sm },
  introCard: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, marginTop: spacing.sm, ...shadows.card },
  introTitle: { ...typography.heading, color: colors.ink },
  introBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs },
  introTags: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.md },
  introTag: { ...typography.small, color: colors.secondaryInk, backgroundColor: colors.softFill, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  notice: { position: "absolute", top: 66, left: spacing.lg, right: spacing.lg, minHeight: 38, borderRadius: radii.pill, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  noticeText: { ...typography.small, color: colors.inverse, textAlign: "center" },
  pressed: { opacity: 0.62 },
});
