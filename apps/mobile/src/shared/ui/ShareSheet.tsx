import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import type { ShareTarget } from "../../platform/sharing/sharingContract.ts";
import { useShareFlow, type ShareContact, type ShareFlowOutcome } from "../../platform/sharing/useShareFlow.ts";
import { useReducedMotion } from "../accessibility/useReducedMotion";
import { useKeyboardLift } from "../layout/useKeyboardHeight.ts";
import { KeyboardSyncView } from "../layout/KeyboardSyncView.tsx";
import { resolveMobileLayoutPolicy } from "../layout/mobileLayoutPolicy";
import { zhCN } from "../messages/zh-CN";
import { ACTIVE_NAVIGATION_APPEARANCE, type SheetAppearance } from "../theme/sheetAppearance.ts";
import { colors, radii, spacing, typography } from "../theme/tokens";
import { AppIcon } from "./AppIcon";
import { AppModal, SheetKeyboardSurface } from "./AppModal";
import { OutlineIcon, type OutlineIconName } from "./OutlineIcon";
import { RemoteImage } from "./RemoteImage.tsx";
import { ToastCapsule } from "./ToastCapsule.tsx";
import type { ToastTone } from "./toastContext.ts";

const copy = zhCN.entries.shareSheet;

type ShareSubMode =
  | { readonly kind: "dm"; readonly contact: ShareContact }
  | { readonly kind: "repost" }
  | { readonly kind: "link" }
  | { readonly kind: "poster" }
  | null;

type ShareSheetProps = {
  readonly title: string;
  readonly target?: ShareTarget;
  readonly coverUrl?: string | null;
  readonly authorName?: string | null;
  readonly recommendationSessionId?: string | null;
  readonly appearance?: SheetAppearance;
  readonly visible: boolean;
  readonly onClose: () => void;
};

/**
 * Approved Douyin-inspired 2-row ShareSheet (Row 1 real friends DM + Row 2 real end-to-end actions).
 * Follows the bottom main navigation bar theme by default (light in day mode, ready for global dark mode).
 */
export function ShareSheet({
  title,
  target,
  coverUrl,
  authorName,
  recommendationSessionId,
  appearance = ACTIVE_NAVIGATION_APPEARANCE,
  visible,
  onClose,
}: ShareSheetProps) {
  const dark = appearance === "dark";
  const reducedMotion = useReducedMotion();
  const viewport = useWindowDimensions();
  const layout = resolveMobileLayoutPolicy(viewport);
  const { lift: keyboardLift, inset: keyboardInset, rootRef: keyboardRootRef, onRootLayout: onKeyboardRootLayout, nativeSyncId } = useKeyboardLift(0, visible, 0);
  const sheetMaxHeight = keyboardInset > 0
    ? Math.max(220, Math.round(viewport.height - keyboardInset - 80))
    : layout.sheetMaxHeight;
  const flow = useShareFlow({
    visible,
    title,
    target,
    recommendationSessionId,
    onRequireAuth: onClose,
  });

  const targetId = target && "id" in target ? target.id : "";
  const [openCycle, setOpenCycle] = useState(0);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) setOpenCycle((value) => value + 1);
  }

  const panelScope = `${openCycle}:${visible}:${flow.accountKey}:${target?.kind ?? "none"}:${targetId}:${title}`;
  const [subState, setSubState] = useState<{ readonly scope: string; readonly mode: ShareSubMode }>({ scope: panelScope, mode: null });
  const [noteState, setNoteState] = useState<{ readonly scope: string; readonly value: string }>({ scope: panelScope, value: "" });
  const [toastState, setToastState] = useState<{ readonly scope: string; readonly message: string; readonly tone: ToastTone } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (toastTimer.current !== null) clearTimeout(toastTimer.current);
  }, []);

  const subMode = visible && subState.scope === panelScope ? subState.mode : null;
  const note = noteState.scope === panelScope ? noteState.value : "";
  const activeToast = visible && toastState?.scope === panelScope ? toastState : null;

  const setSubMode = (mode: ShareSubMode) => setSubState({ scope: panelScope, mode });
  const setNote = (value: string) => setNoteState({ scope: panelScope, value });

  const showToast = (message: string, tone: ToastTone = "success") => {
    if (!message) return;
    if (toastTimer.current !== null) clearTimeout(toastTimer.current);
    setToastState({ scope: panelScope, message, tone });
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null;
      setToastState((current) => current?.scope === panelScope && current.message === message ? null : current);
    }, 2200);
  };

  const applyOutcome = (outcome: ShareFlowOutcome) => {
    if (!outcome.message) return;
    showToast(outcome.message, outcome.ok ? "success" : "warn");
  };

  const openContactDm = (contact: ShareContact) => {
    if (flow.isPrivateTarget) {
      showToast("该作品仅自己可见，公开后才可分享。", "warn");
      return;
    }
    setNote("");
    setSubMode({ kind: "dm", contact });
  };

  const handleSendDm = async () => {
    if (subMode?.kind !== "dm") return;
    const outcome = await flow.sendToContact(subMode.contact, note);
    if (outcome.ok) {
      setSubMode(null);
      setNote("");
    }
    applyOutcome(outcome);
  };

  const handleConfirmRepost = async () => {
    const outcome = await flow.repostToDaily(note);
    if (outcome.ok) {
      setSubMode(null);
      setNote("");
    }
    applyOutcome(outcome);
  };

  const handleAction = async (actionId: "repost" | "recommend" | "dm" | "link" | "poster" | "system") => {
    if (flow.busy) return;
    if (flow.isPrivateTarget) {
      showToast("该作品仅自己可见，公开后才可分享。", "warn");
      return;
    }
    if (actionId === "repost") {
      if (!flow.authenticated) {
        flow.authenticate();
        return;
      }
      setNote("");
      setSubMode(subMode?.kind === "repost" ? null : { kind: "repost" });
      return;
    }
    if (actionId === "recommend") {
      applyOutcome(await flow.recommendWork());
      return;
    }
    if (actionId === "dm") {
      if (!flow.authenticated) {
        flow.authenticate();
        return;
      }
      if (flow.contacts.length > 0) {
        openContactDm(flow.contacts[0]!);
      } else {
        showToast("暂无可私信联系人，可先从作品或商品页发起聊天", "warn");
      }
      return;
    }
    if (actionId === "link") {
      const direct = await flow.tryDirectCopyLink();
      if (direct) {
        applyOutcome(direct);
        return;
      }
      if (flow.shareUrl) {
        setSubMode(subMode?.kind === "link" ? null : { kind: "link" });
      } else {
        showToast(flow.shareUrlReason ?? copy.unavailable, "warn");
      }
      return;
    }
    if (actionId === "poster") {
      setSubMode({ kind: "poster" });
      return;
    }
    applyOutcome(await flow.performSystemShare("system_share"));
  };

  const monoIconColor = dark ? "#F3F4F6" : colors.ink;
  const actions: readonly {
    readonly id: "repost" | "recommend" | "dm" | "link" | "poster" | "system";
    readonly label: string;
    readonly icon: OutlineIconName;
    readonly iconColor: string;
    readonly highlighted?: boolean;
  }[] = [
    { id: "repost", label: "转发到日常", icon: "repeat", iconColor: dark ? "#2DD4BF" : "#0D9488" },
    ...(target?.kind === "content" ? [{
      id: "recommend" as const,
      label: flow.recommended ? "已推荐" : "推荐",
      icon: "thumbsUp" as const,
      iconColor: dark ? "#22C55E" : "#16A34A",
      highlighted: flow.recommended,
    }] : []),
    { id: "dm", label: "私信", icon: "send", iconColor: monoIconColor },
    { id: "link", label: "复制链接", icon: "link2", iconColor: monoIconColor },
    { id: "poster", label: "生成海报", icon: "image", iconColor: monoIconColor },
    { id: "system", label: "系统分享", icon: "shareUp", iconColor: monoIconColor },
  ];

  return (
    <AppModal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View ref={keyboardRootRef} collapsable={false} onLayout={onKeyboardRootLayout} style={styles.root}>
        <Pressable accessibilityLabel={copy.close} accessibilityRole="button" onPress={onClose} style={[styles.scrim, dark && styles.scrimDark]} />
        <KeyboardSyncView nativeSyncId={nativeSyncId} lift={keyboardLift} style={styles.sheetLiftWrap}>
        <SheetKeyboardSurface enabled={false} accessibilityViewIsModal style={[styles.sheet, dark && styles.sheetDark, { maxHeight: sheetMaxHeight }]}>
          <View style={styles.content}>
            <View style={styles.header}>
              <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, dark && styles.titleDark]}>分享给</Text>
              <Pressable accessibilityLabel={copy.close} accessibilityRole="button" hitSlop={8} onPress={onClose} style={({ pressed }) => [styles.closeButton, dark && styles.closeButtonDark, pressed && styles.pressed]}>
                <AppIcon name="close" size={14} color={dark ? "rgba(255,255,255,0.86)" : "#3F3F46"} />
              </Pressable>
            </View>

            {/* Row 1: Real friends / recent conversation peers */}
            {flow.isPrivateTarget ? (
              <View style={[styles.subCard, dark && styles.subCardDark]}>
                <Text style={[styles.subTitle, dark && styles.subTitleDark]}>该作品仅自己可见</Text>
                <Text style={[styles.subHint, dark && styles.subHintDark]}>未公开发布的作品不可通过私信、转发或链接对外分享，公开后可随时分享给好友。</Text>
              </View>
            ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {flow.contactsLoading ? (
                <View style={styles.friendLoading}>
                  <ActivityIndicator color={dark ? "rgba(255,255,255,0.72)" : colors.muted} />
                  <Text style={[styles.friendRole, dark && styles.friendRoleDark]}>加载好友…</Text>
                </View>
              ) : flow.contacts.length > 0 ? (
                flow.contacts.map((contact) => {
                  const sent = flow.sentKeys.has(contact.key);
                  const selected = subMode?.kind === "dm" && subMode.contact.key === contact.key;
                  return (
                    <Pressable
                      key={contact.key}
                      accessibilityRole="button"
                      accessibilityLabel={`私信分享给${contact.name}`}
                      accessibilityState={{ selected, disabled: flow.busy }}
                      disabled={flow.busy}
                      onPress={() => openContactDm(contact)}
                      style={({ pressed }) => [styles.friendItem, pressed && styles.pressed]}
                    >
                      <View style={styles.avatarWrap}>
                        <View style={[
                          styles.avatarCircle,
                          { backgroundColor: contact.color },
                          selected && (dark ? styles.avatarSelectedDark : styles.avatarSelected),
                          sent && styles.avatarSent,
                        ]}>
                          <Text style={styles.avatarInitial}>{contact.initial}</Text>
                        </View>
                        {sent ? (
                          <View style={[styles.sentBadge, dark && styles.sentBadgeDark]}>
                            <AppIcon name="check" size={10} color={colors.inverse} />
                          </View>
                        ) : null}
                      </View>
                      <Text numberOfLines={1} style={[styles.friendName, dark && styles.friendNameDark]}>{contact.name}</Text>
                      <Text numberOfLines={1} style={[styles.friendRole, dark && styles.friendRoleDark]}>{sent ? "已发送" : contact.roleLabel}</Text>
                    </Pressable>
                  );
                })
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={flow.authenticated ? "暂无最近私信好友" : "登录后选择好友"}
                  disabled={flow.busy}
                  onPress={() => {
                    if (!flow.authenticated) flow.authenticate();
                    else showToast("暂无最近私信好友，发过私信后将自动出现在这里", "warn");
                  }}
                  style={({ pressed }) => [styles.friendItem, pressed && styles.pressed]}
                >
                  <View style={[styles.moreCircle, dark && styles.moreCircleDark]}>
                    <AppIcon name="plus" size={18} color={dark ? "rgba(255,255,255,0.78)" : "#52525B"} />
                  </View>
                  <Text numberOfLines={1} style={[styles.friendName, dark && styles.friendNameDark]}>{flow.authenticated ? "暂无好友" : "登录选好友"}</Text>
                </Pressable>
              )}
            </ScrollView>
            )}

            <View style={[styles.separator, dark && styles.separatorDark]} />

            {/* Row 2: Real end-to-end action circles */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {actions.map((action) => (
                <Pressable
                  key={action.id}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  accessibilityState={{ disabled: flow.busy, busy: flow.busy, selected: Boolean(action.highlighted) }}
                  disabled={flow.busy}
                  onPress={() => void handleAction(action.id)}
                  style={({ pressed }) => [styles.actionItem, pressed && styles.pressed]}
                >
                  <View style={[
                    styles.actionCircle,
                    dark && styles.actionCircleDark,
                    action.highlighted && (dark ? styles.actionCircleActiveDark : styles.actionCircleActive),
                  ]}>
                    <OutlineIcon name={action.icon} size={22} color={action.iconColor} />
                  </View>
                  <Text numberOfLines={1} style={[styles.actionLabel, dark && styles.actionLabelDark]}>{action.label}</Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Inline sub-panel for DM / Repost to Daily / Copy Link */}
            {subMode?.kind === "dm" ? (
              <View style={[styles.subCard, dark && styles.subCardDark]}>
                <View style={styles.subMetaRow}>
                  <View style={styles.subMetaCopy}>
                    <Text numberOfLines={1} style={[styles.subTitle, dark && styles.subTitleDark]}>私信发送给 {subMode.contact.name}</Text>
                  </View>
                </View>
                <TextInput
                  accessibilityLabel="私信附言"
                  editable={!flow.busy}
                  maxLength={300}
                  onChangeText={setNote}
                  placeholder="说点什么…（可选）"
                  placeholderTextColor={dark ? "rgba(255,255,255,0.42)" : colors.muted}
                  style={[styles.subInput, dark && styles.subInputDark]}
                  value={note}
                />
                <View style={styles.subButtons}>
                  <Pressable accessibilityRole="button" accessibilityLabel="取消私信" disabled={flow.busy} onPress={() => setSubMode(null)} style={({ pressed }) => [styles.subSecondary, dark && styles.subSecondaryDark, pressed && styles.pressed]}>
                    <Text style={[styles.subSecondaryText, dark && styles.subSecondaryTextDark]}>取消</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="确认发送私信" accessibilityState={{ busy: flow.busy, disabled: flow.busy }} disabled={flow.busy} onPress={() => void handleSendDm()} style={({ pressed }) => [styles.subPrimaryInk, dark && styles.subPrimaryRose, flow.busy && styles.disabled, pressed && styles.pressed]}>
                    {flow.busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.subPrimaryText}>发送</Text>}
                  </Pressable>
                </View>
              </View>
            ) : null}

            {subMode?.kind === "repost" ? (
              <View style={[styles.subCard, dark && styles.subCardDark]}>
                <View style={styles.subMetaRow}>
                  <View style={styles.subMetaCopy}>
                    <Text numberOfLines={1} style={[styles.subTitle, dark && styles.subTitleDark]}>转发到日常 · {title}</Text>
                  </View>
                </View>
                <TextInput
                  accessibilityLabel="转发日常附言"
                  editable={!flow.busy}
                  maxLength={500}
                  onChangeText={setNote}
                  placeholder="写一句推荐理由或心情…（可选）"
                  placeholderTextColor={dark ? "rgba(255,255,255,0.42)" : colors.muted}
                  style={[styles.subInput, dark && styles.subInputDark]}
                  value={note}
                />
                <View style={styles.subButtons}>
                  <Pressable accessibilityRole="button" accessibilityLabel="取消转发" disabled={flow.busy} onPress={() => setSubMode(null)} style={({ pressed }) => [styles.subSecondary, dark && styles.subSecondaryDark, pressed && styles.pressed]}>
                    <Text style={[styles.subSecondaryText, dark && styles.subSecondaryTextDark]}>取消</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="立即发布日常" accessibilityState={{ busy: flow.busy, disabled: flow.busy }} disabled={flow.busy} onPress={() => void handleConfirmRepost()} style={({ pressed }) => [styles.subPrimaryTeal, flow.busy && styles.disabled, pressed && styles.pressed]}>
                    {flow.busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.subPrimaryText}>立即发布日常</Text>}
                  </Pressable>
                </View>
              </View>
            ) : null}

            {subMode?.kind === "link" && flow.shareUrl ? (
              <View style={[styles.subCard, dark && styles.subCardDark]}>
                <Text style={[styles.subTitle, dark && styles.subTitleDark]}>公开分享链接</Text>
                <Text selectable style={[styles.linkText, dark && styles.linkTextDark]}>{flow.shareUrl}</Text>
                <View style={styles.subButtons}>
                  <Pressable accessibilityRole="button" accessibilityLabel="收起链接" onPress={() => setSubMode(null)} style={({ pressed }) => [styles.subSecondary, dark && styles.subSecondaryDark, pressed && styles.pressed]}>
                    <Text style={[styles.subSecondaryText, dark && styles.subSecondaryTextDark]}>收起</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="系统拷贝或分享链接" disabled={flow.busy} onPress={() => void flow.performSystemShare("copy_link").then(applyOutcome)} style={({ pressed }) => [styles.subPrimaryTeal, flow.busy && styles.disabled, pressed && styles.pressed]}>
                    <Text style={styles.subPrimaryText}>系统拷贝 / 分享</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        </SheetKeyboardSurface>
        {keyboardInset > 0 ? <View pointerEvents="none" style={[styles.sheetBackdrop, dark && styles.sheetBackdropDark]} /> : null}
        </KeyboardSyncView>

        {/* Full poster preview overlay inside Share Modal */}
        {subMode?.kind === "poster" ? (
          <View style={styles.posterOverlay}>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭海报预览" onPress={() => setSubMode(null)} style={styles.posterScrim} />
            <View style={styles.posterCard}>
              <View style={styles.posterHero}>
                {coverUrl ? (
                  <RemoteImage uri={coverUrl} label={`${title}分享海报`} usage="display" resizeMode="cover" style={styles.posterImage} />
                ) : (
                  <View style={styles.posterPlaceholder}>
                    <OutlineIcon name="image" size={32} color={colors.muted} />
                  </View>
                )}
                <View style={styles.posterBrandPill}>
                  <Text style={styles.posterBrandText}>精选分享</Text>
                </View>
              </View>
              <View style={styles.posterBody}>
                <Text numberOfLines={2} style={styles.posterTitle}>{title}</Text>
                {authorName ? <Text numberOfLines={1} style={styles.posterAuthor}>@{authorName}</Text> : null}
                {flow.shareUrl ? <Text selectable numberOfLines={2} style={styles.posterUrl}>{flow.shareUrl}</Text> : null}
                <Text style={styles.posterAuthor}>截屏可保存海报图片；下方按钮将调起系统分享公开链接</Text>
              </View>
            </View>
            <View style={styles.posterActions}>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭海报" onPress={() => setSubMode(null)} style={({ pressed }) => [styles.posterCloseBtn, pressed && styles.pressed]}>
                <Text style={styles.posterCloseText}>关闭</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="分享公开链接"
                disabled={flow.busy}
                onPress={() => void flow.performSystemShare("poster").then((outcome) => {
                  if (outcome.ok && outcome.message) setSubMode(null);
                  applyOutcome(outcome);
                })}
                style={({ pressed }) => [styles.posterShareBtn, flow.busy && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.posterShareText}>分享公开链接</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {activeToast ? (
          <View pointerEvents="none" style={styles.toastLayer}>
            <ToastCapsule message={activeToast.message} tone={activeToast.tone} />
          </View>
        ) : null}
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0, 0, 0, 0.36)" },
  scrimDark: { backgroundColor: "rgba(0, 0, 0, 0.48)" },
  sheetLiftWrap: { width: "100%", alignItems: "center" },
  sheet: {
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    backgroundColor: "#F3F4F6",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  sheetDark: { backgroundColor: "#1A1B1F" },
  sheetBackdrop: { position: "absolute", top: "100%", width: "100%", maxWidth: 600, alignSelf: "center", height: 600, backgroundColor: "#F3F4F6" },
  sheetBackdropDark: { backgroundColor: "#1A1B1F" },
  content: { paddingTop: 14, paddingBottom: 24 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  title: { fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.ink },
  titleDark: { color: "#F3F4F6" },
  closeButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(17, 17, 19, 0.07)",
    alignItems: "center",
    justifyContent: "center",
  },
  closeButtonDark: { backgroundColor: "rgba(255, 255, 255, 0.12)" },
  strip: { paddingHorizontal: 16, gap: 14, alignItems: "flex-start" },
  friendLoading: { minWidth: 64, height: 84, alignItems: "center", justifyContent: "center", gap: 6 },
  friendItem: { width: 60, alignItems: "center", gap: 5 },
  avatarWrap: { width: 50, height: 50, position: "relative" },
  avatarCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "transparent",
  },
  avatarSelected: { borderColor: colors.ink },
  avatarSelectedDark: { borderColor: "#FE2C55" },
  avatarSent: { borderColor: "#10B981" },
  avatarInitial: { fontSize: 17, fontWeight: "700", color: colors.inverse },
  sentBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#10B981",
    borderWidth: 2,
    borderColor: "#F3F4F6",
    alignItems: "center",
    justifyContent: "center",
  },
  sentBadgeDark: { borderColor: "#1A1B1F" },
  moreCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  moreCircleDark: { backgroundColor: "rgba(255, 255, 255, 0.09)" },
  friendName: { fontSize: 11, lineHeight: 15, fontWeight: "500", color: colors.ink, textAlign: "center", width: 60 },
  friendNameDark: { color: "rgba(255, 255, 255, 0.88)" },
  friendRole: { fontSize: 10, lineHeight: 13, color: colors.muted, textAlign: "center", width: 60 },
  friendRoleDark: { color: "rgba(255, 255, 255, 0.45)" },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: "#E5E7EB", marginHorizontal: 16, marginVertical: 12 },
  separatorDark: { backgroundColor: "rgba(255, 255, 255, 0.08)" },
  actionItem: { width: 60, alignItems: "center", gap: 7 },
  actionCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  actionCircleDark: { backgroundColor: "rgba(255, 255, 255, 0.09)" },
  actionCircleActive: { backgroundColor: "rgba(22, 163, 74, 0.14)" },
  actionCircleActiveDark: { backgroundColor: "rgba(34, 197, 94, 0.22)" },
  actionLabel: { fontSize: 11, lineHeight: 15, fontWeight: "500", color: "#3F3F46", textAlign: "center" },
  actionLabelDark: { color: "rgba(255, 255, 255, 0.8)" },
  subCard: {
    marginTop: 14,
    marginHorizontal: 14,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#E5E7EB",
    gap: 10,
  },
  subCardDark: {
    backgroundColor: "rgba(255, 255, 255, 0.07)",
    borderColor: "rgba(255, 255, 255, 0.10)",
  },
  subMetaRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  subMetaCopy: { flex: 1, minWidth: 0 },
  subTitle: { ...typography.label, color: colors.ink },
  subTitleDark: { color: "#F3F4F6" },
  subHint: { ...typography.caption, color: colors.muted, marginTop: 2 },
  subHintDark: { color: "rgba(255, 255, 255, 0.56)" },
  subInput: {
    minHeight: 40,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#F4F5F7",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#E4E4E7",
    ...typography.small,
    color: colors.ink,
  },
  subInputDark: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderColor: "rgba(255, 255, 255, 0.14)",
    color: colors.inverse,
  },
  linkText: { ...typography.small, color: "#2563EB", paddingVertical: 4 },
  linkTextDark: { color: "#93C5FD" },
  subButtons: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  subSecondary: {
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: radii.xs,
    backgroundColor: "#F4F5F7",
    alignItems: "center",
    justifyContent: "center",
  },
  subSecondaryDark: { backgroundColor: "rgba(255, 255, 255, 0.10)" },
  subSecondaryText: { ...typography.small, color: "#3F3F46", fontWeight: "600" },
  subSecondaryTextDark: { color: "rgba(255, 255, 255, 0.86)" },
  subPrimaryInk: {
    minHeight: 34,
    minWidth: 72,
    paddingHorizontal: 16,
    borderRadius: radii.xs,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  subPrimaryRose: { backgroundColor: "#FE2C55" },
  subPrimaryTeal: {
    minHeight: 34,
    minWidth: 96,
    paddingHorizontal: 16,
    borderRadius: radii.xs,
    backgroundColor: "#10B981",
    alignItems: "center",
    justifyContent: "center",
  },
  subPrimaryText: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  posterOverlay: { ...StyleSheet.absoluteFill, zIndex: 20, alignItems: "center", justifyContent: "center", padding: spacing.lg, gap: 16 },
  posterScrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0, 0, 0, 0.64)" },
  posterCard: { width: 272, borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, zIndex: 1 },
  posterHero: { height: 220, backgroundColor: colors.softFill, position: "relative" },
  posterImage: { width: "100%", height: "100%" },
  posterPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  posterBrandPill: {
    position: "absolute",
    top: 10,
    left: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: "rgba(17, 17, 19, 0.76)",
  },
  posterBrandText: { fontSize: 10, fontWeight: "700", color: colors.inverse },
  posterBody: { padding: 14, gap: 4 },
  posterTitle: { ...typography.heading, color: colors.ink },
  posterAuthor: { ...typography.small, color: colors.muted },
  posterUrl: { ...typography.caption, color: colors.muted, marginTop: 4 },
  posterActions: { flexDirection: "row", gap: 12, zIndex: 1 },
  posterCloseBtn: {
    minHeight: 40,
    paddingHorizontal: 20,
    borderRadius: 10,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  posterCloseText: { ...typography.label, color: colors.inverse },
  posterShareBtn: {
    minHeight: 40,
    paddingHorizontal: 22,
    borderRadius: 10,
    backgroundColor: "#10B981",
    alignItems: "center",
    justifyContent: "center",
  },
  posterShareText: { ...typography.label, color: colors.inverse },
  toastLayer: { position: "absolute", left: 0, right: 0, top: "42%", zIndex: 30, alignItems: "center" },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
});
