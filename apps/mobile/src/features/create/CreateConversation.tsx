import type { ReactNode } from "react";
import { Animated, Easing, Image, Pressable, ScrollView, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { ThinkingText } from "./ThinkingText";
import { canvasExperienceCopy as experience } from "../../shared/messages/canvasExperience";
import { createStudioOverlays as overlayCopy } from "../../shared/messages/createStudioOverlays.zh-CN";
import { designerSessionCopy } from "../../shared/messages/designerSession.zh-CN";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { CreatePromptComposer } from "./CreatePromptComposer";
import { ChatVersionChip, type ChatVersionEntry } from "./ChatVersionChip.tsx";
import type { HoldToTalk } from "./useHoldToTalk.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shopTemplateCopy } from "../../shared/messages/shopTemplates.ts";
import { extractProductShortKind } from "./shopTemplates.ts";

export type CreateConcept = {
  id: string;
  title: string;
  summary: string;
  keywords: readonly string[];
  palette: string;
};

export type CreateSpecVault = {
  readonly productKind?: string;
  readonly title: string;
  readonly summary: string;
  readonly chips?: readonly string[];
  readonly priceText?: string;
  readonly hasSpecs: boolean;
  readonly onOpenSheet: () => void;
};

export type CreateConversationItem =
  | { id: string; role: "user"; content: string; quote?: string; delivery?: "sending" | "unknown" | "failed" }
  | { id: string; role: "assistant"; content: string; kind: "text"; versions?: readonly ChatVersionEntry[] }
  | { id: string; role: "assistant"; content: string; kind: "understanding"; versions?: readonly ChatVersionEntry[] }
  | { id: string; role: "assistant"; content: string; kind: "concepts"; concepts: readonly CreateConcept[]; versions?: readonly ChatVersionEntry[] }
  | { id: string; role: "assistant"; content: string; kind: "candidate"; image: number; versions?: readonly ChatVersionEntry[] };

type Props = {
  toolsExpanded?: boolean; onToolsExpanded?: (value: boolean) => void;
  composing?: boolean;
  composerBottomOffset?: number;
  renderComposerExternally?: boolean;
  onComposerHiddenChange?: (hidden: boolean) => void;
  specDismissSignal?: number;
  inputLocked?: boolean;
  onComposerLayout?: (height: number) => void;
  onPromptFocus?: () => void;
  localPreview?: boolean;
  serviceMessage?: string;
  designerName: string;
  designerAvatar: ImageSourcePropType;
  designerRole: string;
  prompt: string;
  items: readonly CreateConversationItem[];
  quickStarts: readonly string[];
  selectedConceptId: string;
  appliedItemId: string;
  referenceName: string;
  attachments?: ReactNode;
  generating: boolean;
  stageLabel: string;
  generationCredits?: number;
  remainingCredits?: number | null;
  specVault?: CreateSpecVault;
  versionClient?: AgentWorkspaceClient | null;
  extraVersions?: readonly ChatVersionEntry[];
  onSelectVersion?: (task: AgentTask) => void;
  onEditDesigner: () => void;
  onEditDesignerAvatar?: () => void;
  onDesignerAvatarError?: () => void;
  onOpenDrafts?: () => void;
  onPromptChange: (value: string) => void;
  onRequestLogin?: () => void;
  onSubmit: (value?: string) => void;
  onSelectConcept: (concept: CreateConcept) => void;
  onApply: (item: Extract<CreateConversationItem, { kind: "candidate" }>) => void;
  onReference: () => void;
  onClearReference: () => void;
  voiceHold?: Pick<HoldToTalk, "begin" | "move" | "release">;
  onIP: () => void;
};

export const createConcepts: readonly CreateConcept[] = [
  {
    id: "snowline",
    title: "雪线坐标",
    summary: "以雪场路径和经纬度为结构语言，保留克制底色与少量熔岩红识别。",
    keywords: ["雪线", "坐标", "动态辨识"],
    palette: "曜石黑 · 冰川白 · 熔岩红",
  },
  {
    id: "memory",
    title: "私人纪念",
    summary: "把日期、缩写和一次重要经历藏进袖口与结构拼接，日常看起来仍然干净。",
    keywords: ["日期", "缩写", "隐藏细节"],
    palette: "深海蓝 · 雾灰 · 银色",
  },
  {
    id: "horizon",
    title: "极昼地平线",
    summary: "用大面积明暗分界表现极昼光线，适合远距离拍摄和真实运动场景。",
    keywords: ["极昼", "地平线", "高反差"],
    palette: "冰川白 · 墨黑 · 冷青",
  },
] as const;

const SCROLL_REVEAL_DELAY_MS = 480;

export function CreateConversation({
  toolsExpanded, onToolsExpanded,
  composing = false,
  composerBottomOffset = 0,
  renderComposerExternally = false,
  onComposerHiddenChange,
  specDismissSignal = 0,
  inputLocked = false,
  onComposerLayout,
  onPromptFocus,
  localPreview = false,
  serviceMessage,
  designerName,
  designerAvatar,
  prompt,
  items,
  quickStarts,
  selectedConceptId,
  appliedItemId,
  referenceName,
  attachments,
  generating,
  specVault,
  versionClient = null,
  extraVersions,
  onSelectVersion,
  onEditDesigner,
  onEditDesignerAvatar,
  onDesignerAvatarError,
  onPromptChange,
  onRequestLogin,
  onSubmit,
  onSelectConcept,
  onApply,
  onReference,
  onClearReference,
  voiceHold,
  onIP,
}: Props) {
  const [suggestionOffset, setSuggestionOffset] = useState(0);
  const [specExpanded, setSpecExpanded] = useState(false);
  const [specCardMounted, setSpecCardMounted] = useState(false);
  const [specCardHeight, setSpecCardHeight] = useState(0);
  const [headerRowWidth, setHeaderRowWidth] = useState(0);
  const [collapsedSpecWidth, setCollapsedSpecWidth] = useState(0);
  const [expandedSpecWidth, setExpandedSpecWidth] = useState(0);
  const [composerHeight, setComposerHeight] = useState(64);
  const [composerHidden, setComposerHidden] = useState(false);
  const reducedMotion = useReducedMotion();
  const [composerAnim] = useState(() => new Animated.Value(1));
  const [pillProgress] = useState(() => new Animated.Value(0));
  const [cardProgress] = useState(() => new Animated.Value(0));
  const prevSpecExpandedRef = useRef(false);
  const touchInsideSpecRef = useRef(false);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrollY = useRef(0);

  const [seenDismissSignal, setSeenDismissSignal] = useState(specDismissSignal);
  if (specDismissSignal !== seenDismissSignal) {
    setSeenDismissSignal(specDismissSignal);
    if (specExpanded) setSpecExpanded(false);
  }
  const [wasComposing, setWasComposing] = useState(composing);
  if (composing !== wasComposing) {
    setWasComposing(composing);
    if (composing && specExpanded) setSpecExpanded(false);
  }

  const visibleQuickStarts = quickStarts.length <= 2
    ? quickStarts
    : [0, 1].map(step => quickStarts[(suggestionOffset + step) % quickStarts.length]!);
  const conversation = useRef<ScrollView>(null);
  const followTail = useRef(true);
  const hasMessages = items.length > 0;
  const lastItemId = items.at(-1)?.id;
  const lastUserId = items.findLast(item => item.role === "user")?.id;
  const previousUserId = useRef(lastUserId);
  // User, 2026-11-10: a new reply opens at its first line, not at the end of the reply.
  const lastUserIndex = items.findLastIndex(item => item.role === "user");
  const replyId = items.slice(lastUserIndex + 1).find(item => item.role === "assistant")?.id;
  const previousReplyId = useRef(replyId);
  const replyAnchor = useRef<string | null>(null);
  const listY = useRef(0);
  const rowY = useRef(new Map<string, number>());

  const effectiveComposerHidden = !composing && !toolsExpanded && hasMessages && composerHidden;

  useEffect(() => {
    onComposerHiddenChange?.(effectiveComposerHidden);
  }, [effectiveComposerHidden, onComposerHiddenChange]);

  useEffect(() => {
    const visible = !effectiveComposerHidden;
    if (visible && revealTimer.current) { clearTimeout(revealTimer.current); revealTimer.current = null; }
    if (renderComposerExternally) return;
    if (reducedMotion) {
      composerAnim.setValue(visible ? 1 : 0);
      return;
    }
    Animated.timing(composerAnim, {
      toValue: visible ? 1 : 0,
      duration: visible ? 220 : 180,
      useNativeDriver: true,
    }).start();
  }, [composerAnim, effectiveComposerHidden, reducedMotion, renderComposerExternally]);

  useEffect(() => () => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
  }, []);

  const revealReply = useCallback((id: string) => {
    const y = rowY.current.get(id);
    if (y === undefined || replyAnchor.current !== id || composing) return;
    replyAnchor.current = null;
    conversation.current?.scrollTo({ y: Math.max(0, listY.current + y - 8), animated: true });
  }, [composing]);
  const scrollToLatest = () => {
    if (hasMessages && followTail.current && !composing) conversation.current?.scrollToEnd({ animated: false });
  };
  useLayoutEffect(() => {
    // Sending a new message resumes following. Reading older replies must not
    // be interrupted by a background answer or a loading animation.
    if (previousUserId.current !== lastUserId) { followTail.current = true; replyAnchor.current = null; }
    previousUserId.current = lastUserId;
    if (replyId && previousReplyId.current !== replyId && followTail.current) {
      // Stop following the tail so the rest of the reply (directions, images) grows below without moving the view.
      followTail.current = false; replyAnchor.current = replyId; revealReply(replyId);
    }
    previousReplyId.current = replyId;
    if (hasMessages && followTail.current && !composing) conversation.current?.scrollToEnd({ animated: false });
  }, [composing, hasMessages, lastUserId, lastItemId, replyId, revealReply]);

  const handleComposerLayout = (height: number) => {
    setComposerHeight(height);
    onComposerLayout?.(height);
  };

  const renderVersions = (versions?: readonly ChatVersionEntry[]) => {
    if (!versions?.length || !onSelectVersion) return null;
    return (
      <View style={styles.versionRow}>
        {versions.map(version => (
          <ChatVersionChip
            key={version.id}
            client={versionClient}
            version={version}
            disabled={generating}
            onSelect={onSelectVersion}
          />
        ))}
      </View>
    );
  };

  const showSpecVault = Boolean(specVault && specVault.hasSpecs);
  const isSpecExpanded = specExpanded && showSpecVault && !composing;
  if (isSpecExpanded && !specCardMounted) setSpecCardMounted(true);

  useEffect(() => {
    if (!prevSpecExpandedRef.current && !isSpecExpanded) return;
    prevSpecExpandedRef.current = isSpecExpanded;
    let active = true;
    if (isSpecExpanded) {
      const expandAnim = Animated.sequence([
        Animated.timing(pillProgress, {
          toValue: 1,
          duration: reducedMotion ? 0 : 150,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.timing(cardProgress, {
          toValue: 1,
          duration: reducedMotion ? 0 : 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
      ]);
      expandAnim.start();
      return () => { active = false; expandAnim.stop(); };
    }
    let restorePillAnim: Animated.CompositeAnimation | null = null;
    const foldCardAnim = Animated.timing(cardProgress, {
      toValue: 0,
      duration: reducedMotion ? 0 : 130,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    foldCardAnim.start(({ finished }) => {
      if (!active || !finished) return;
      setSpecCardMounted(false);
      restorePillAnim = Animated.timing(pillProgress, {
        toValue: 0,
        duration: reducedMotion ? 0 : 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      });
      restorePillAnim.start();
    });
    return () => {
      active = false;
      foldCardAnim.stop();
      restorePillAnim?.stop();
    };
  }, [cardProgress, isSpecExpanded, pillProgress, reducedMotion]);

  const specChips = specVault
    ? (specVault.chips?.length
      ? specVault.chips
      : specVault.summary.split(/\s*[·/｜]\s*/u).map(part => part.trim()).filter(Boolean)
    ).slice(0, 4)
    : [];
  const pillProductLabel = specVault
    ? (specVault.productKind?.trim() || extractProductShortKind(specVault.title))
    : "";
  const compactRuleText = specChips.slice(0, 2).join(" · ");
  const maxSpecWidth = headerRowWidth > 0 ? Math.max(120, Math.floor((headerRowWidth - 32) * 0.64)) : 230;
  const clampedCollapsedW = collapsedSpecWidth > 0 ? Math.min(collapsedSpecWidth, maxSpecWidth) : 0;
  const clampedExpandedW = expandedSpecWidth > 0 ? Math.min(expandedSpecWidth, maxSpecWidth) : 0;
  const hasMeasuredSpecWidths = clampedCollapsedW > 0 && clampedExpandedW > 0;
  const specAnimatedWidth = hasMeasuredSpecWidths
    ? pillProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [clampedCollapsedW, clampedExpandedW],
      })
    : undefined;
  const collapsedLayerOpacity = pillProgress.interpolate({
    inputRange: [0, 0.45],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const expandedLayerOpacity = pillProgress.interpolate({
    inputRange: [0.55, 1],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const pillBackground = pillProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.raisedSurface, colors.ink],
  });
  const pillBorder = pillProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.line, colors.ink],
  });
  const chevronRotate = pillProgress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "180deg"],
  });
  const cardTranslateY = cardProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-6, 0],
  });
  const cardMaxHeight = cardProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, specCardHeight > 0 ? specCardHeight + 12 : 220],
  });

  const markTouchInsideSpec = () => {
    touchInsideSpecRef.current = true;
  };

  return (
    <View
      collapsable={false}
      onTouchStart={() => {
        if (touchInsideSpecRef.current) {
          touchInsideSpecRef.current = false;
          return;
        }
        if (specExpanded) setSpecExpanded(false);
      }}
      style={styles.shell}
    >
      {/* Always-clean designer row: left identity, right readable expandable product + rules rounded-rect */}
      <View
        onLayout={event => {
          const w = Math.round(event.nativeEvent.layout.width);
          if (w > 0 && w !== headerRowWidth) setHeaderRowWidth(w);
        }}
        style={styles.topHeaderRow}
      >
        <View style={styles.welcomeHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={overlayCopy.designer.avatarLabel}
            accessibilityHint={overlayCopy.designer.avatarHint}
            accessibilityActions={onEditDesignerAvatar ? [{ name: "activate", label: overlayCopy.designer.avatarLabel }] : undefined}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") onEditDesignerAvatar?.(); }}
            delayLongPress={350}
            hitSlop={6}
            onLongPress={onEditDesignerAvatar}
            style={({ pressed }) => [styles.avatarButton, pressed && styles.pressed]}
          >
            <Image source={designerAvatar} onError={onDesignerAvatarError} style={styles.messageAvatar} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="自定义 AI 设计师"
            accessibilityHint={overlayCopy.designer.nameHint}
            accessibilityActions={[{ name: "activate", label: "自定义 AI 设计师" }]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") onEditDesigner(); }}
            delayLongPress={350}
            hitSlop={8}
            onLongPress={onEditDesigner}
            style={({ pressed }) => [styles.inlineIdentity, pressed && styles.pressed]}
          >
            <Text numberOfLines={1} style={styles.inlineIdentityName}>{designerName}</Text>
          </Pressable>
        </View>

        {showSpecVault && specVault ? (
          <>
            {/* Invisible natural-width probes so expand/collapse interpolates exact container width with zero LayoutAnimation ghosting */}
            <View
              pointerEvents="none"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={styles.specMeasureStage}
            >
              <View
                onLayout={event => {
                  const w = Math.ceil(event.nativeEvent.layout.width);
                  if (w > 0 && w !== collapsedSpecWidth) setCollapsedSpecWidth(w);
                }}
                style={styles.specMeasureBox}
              >
                <Text numberOfLines={1} style={styles.specPillKind}>{pillProductLabel}</Text>
                {compactRuleText ? <Text numberOfLines={1} style={styles.specPillRule}> · {compactRuleText}</Text> : null}
                <View style={styles.specPillChevWrap}><Text style={styles.specPillChev}>▾</Text></View>
              </View>
              <View
                onLayout={event => {
                  const w = Math.ceil(event.nativeEvent.layout.width);
                  if (w > 0 && w !== expandedSpecWidth) setExpandedSpecWidth(w);
                }}
                style={styles.specMeasureBox}
              >
                <Text numberOfLines={1} style={styles.specPillKind}>{pillProductLabel}</Text>
                <Text numberOfLines={1} style={styles.specPillRule}> · 收起</Text>
                <View style={styles.specPillChevWrap}><Text style={styles.specPillChev}>▾</Text></View>
              </View>
            </View>
            <Pressable
              testID="spec-vault-button"
              accessibilityRole="button"
              accessibilityLabel="已定规格"
              accessibilityState={{ expanded: isSpecExpanded }}
              hitSlop={6}
              onTouchStart={markTouchInsideSpec}
              onPress={() => {
                setSpecExpanded(open => !open);
              }}
              style={({ pressed }) => [styles.specPillButton, pressed && styles.pressed]}
            >
              <Animated.View
                collapsable={false}
                onTouchStart={markTouchInsideSpec}
                style={[
                  styles.specPill,
                  { backgroundColor: pillBackground, borderColor: pillBorder },
                  specAnimatedWidth ? { width: specAnimatedWidth } : null,
                ]}
              >
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.specLayer,
                    hasMeasuredSpecWidths && [styles.specLayerAnchored, { width: clampedCollapsedW }],
                    { opacity: collapsedLayerOpacity },
                  ]}
                >
                  <Text numberOfLines={1} style={styles.specPillKind}>{pillProductLabel}</Text>
                  {compactRuleText ? <Text numberOfLines={1} style={styles.specPillRule}> · {compactRuleText}</Text> : null}
                  <Animated.View style={[styles.specPillChevWrap, { transform: [{ rotate: chevronRotate }] }]}>
                    <Text style={styles.specPillChev}>▾</Text>
                  </Animated.View>
                </Animated.View>
                {hasMeasuredSpecWidths || isSpecExpanded ? (
                  <Animated.View
                    pointerEvents="none"
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={[
                      styles.specLayer,
                      styles.specLayerAnchored,
                      hasMeasuredSpecWidths ? { width: clampedExpandedW } : null,
                      { opacity: expandedLayerOpacity },
                    ]}
                  >
                    <Text numberOfLines={1} style={[styles.specPillKind, styles.specPillKindOpen]}>{pillProductLabel}</Text>
                    <Text numberOfLines={1} style={[styles.specPillRule, styles.specPillRuleOpen]}> · 收起</Text>
                    <Animated.View style={[styles.specPillChevWrap, { transform: [{ rotate: chevronRotate }] }]}>
                      <Text style={[styles.specPillChev, styles.specPillRuleOpen]}>▾</Text>
                    </Animated.View>
                  </Animated.View>
                ) : null}
              </Animated.View>
            </Pressable>
          </>
        ) : null}
      </View>

      {specCardMounted && showSpecVault && specVault ? (
        <Animated.View
          testID="spec-vault-popover"
          collapsable={false}
          pointerEvents={isSpecExpanded ? "auto" : "none"}
          onTouchStart={markTouchInsideSpec}
          style={[
            styles.specExpandWrap,
            {
              opacity: cardProgress,
              maxHeight: cardMaxHeight,
              transform: [{ translateY: cardTranslateY }],
            },
          ]}
        >
          <View
            onLayout={event => {
              const h = Math.ceil(event.nativeEvent.layout.height);
              if (h > 0 && h !== specCardHeight) setSpecCardHeight(h);
            }}
            style={styles.specExpandCard}
          >
            <View style={styles.specRowTop}>
              <Text numberOfLines={2} style={styles.specTitle}>{specVault.title}</Text>
              {specVault.priceText ? <Text style={styles.specPrice}>{specVault.priceText}</Text> : null}
            </View>
            <View style={styles.specRowBottom}>
              <View style={styles.specChipsWrap}>
                {specChips.map(chip => (
                  <View key={chip} style={styles.specChip}>
                    <Text numberOfLines={1} style={styles.specChipText}>{chip}</Text>
                  </View>
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`更换规格，${specVault.title}`}
                onTouchStart={markTouchInsideSpec}
                onPress={() => { setSpecExpanded(false); specVault.onOpenSheet(); }}
                style={({ pressed }) => [styles.specEditBtn, pressed && styles.pressed]}
              >
                <Text style={styles.specEditText}>更换 ›</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      ) : null}

      <ScrollView ref={conversation} onContentSizeChange={scrollToLatest} onLayout={scrollToLatest}
        onScrollBeginDrag={() => { if (specExpanded) setSpecExpanded(false); }}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          followTail.current = contentSize.height - layoutMeasurement.height - contentOffset.y <= 48;
          const scrollable = contentSize.height - layoutMeasurement.height > 20;
          const delta = Math.abs(contentOffset.y - lastScrollY.current);
          lastScrollY.current = contentOffset.y;
          if (!composing && !toolsExpanded && scrollable && delta > 3) {
            if (specExpanded) setSpecExpanded(false);
            setComposerHidden(true);
            if (revealTimer.current) clearTimeout(revealTimer.current);
            revealTimer.current = setTimeout(() => {
              revealTimer.current = null;
              setComposerHidden(false);
            }, SCROLL_REVEAL_DELAY_MS);
          }
        }} scrollEventThrottle={32}
        style={styles.conversationScroll}
        contentContainerStyle={[styles.conversationContent, { paddingBottom: Math.max(76, composerHeight + 14) }]}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {items.length === 0 ? (
          <View style={styles.welcomeBlock}>
            <Text style={styles.welcomeTitle}>{experience.welcome}</Text>
            {serviceMessage && serviceMessage !== shopTemplateCopy.ready ? <Text accessibilityLiveRegion="polite" style={styles.guideStatus}>{serviceMessage}</Text> : null}
            {visibleQuickStarts.length > 0 ? (
              <View style={styles.quickStartSection}>
                <View style={styles.quickStartBlock}>
                  {visibleQuickStarts.map(line => (
                    <Pressable key={line} accessibilityRole="button" disabled={localPreview && generating}
                      onPress={() => onRequestLogin ? onRequestLogin() : localPreview ? onSubmit(line) : onPromptChange(line)}
                      style={({ pressed }) => [styles.quickStart, pressed && styles.pressed]}>
                      <Text style={styles.quickStartText}>{line}</Text>
                    </Pressable>
                  ))}
                </View>
                {quickStarts.length > 2 ? (
                  <View style={styles.quickStartFooter}>
                    <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setSuggestionOffset(offset => (offset + 1) % quickStarts.length)}
                      style={({ pressed }) => [styles.shuffleButton, pressed && styles.pressed]}>
                      <Text style={styles.shuffleText}>{shopTemplateCopy.shuffle}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.messageList} onLayout={event => { listY.current = event.nativeEvent.layout.y; }}>
            {items.map((item) => item.role === "user" ? (
              <View key={item.id} style={styles.userBubble}>
                {item.quote ? <Text style={styles.quoteText}>引用：{item.quote}</Text> : null}
                <Text style={styles.userText}>{item.content}</Text>
                {item.delivery ? <Text accessibilityLiveRegion="polite" style={styles.deliveryText}>{item.delivery === "sending" ? designerSessionCopy.sending : item.delivery === "unknown" ? designerSessionCopy.sendUnknown : designerSessionCopy.sendFailed}</Text> : null}
              </View>
            ) : (
              <View key={item.id} style={styles.assistantTurn} onLayout={event => { rowY.current.set(item.id, event.nativeEvent.layout.y); revealReply(item.id); }}>
                <Text style={styles.assistantText}>{item.content}</Text>

                {renderVersions(item.versions)}

                {item.kind === "concepts" ? (
                  <View style={styles.conceptBlock}>
                    {item.concepts.map((concept, index) => {
                      const selected = selectedConceptId === concept.id;
                      return (
                        <Pressable key={concept.id} accessibilityRole="button" disabled={generating} accessibilityState={{ disabled: generating, selected }} onPress={() => onSelectConcept(concept)} style={[styles.conceptCard, selected && styles.conceptCardSelected]}>
                          <View style={styles.conceptCardTop}><View style={styles.conceptNameRow}><View style={[styles.conceptIndex, selected && styles.conceptIndexSelected]}><Text style={[styles.conceptIndexText, selected && styles.conceptIndexTextSelected]}>{String.fromCharCode(65 + index)}</Text></View><Text numberOfLines={1} style={[styles.conceptName, selected && styles.conceptTextSelected]}>{concept.title}</Text></View><Text style={[styles.conceptAction, selected && styles.conceptActionSelected]}>{selected ? generating ? "生成中" : "已选" : "选择"}</Text></View>
                          <Text style={[styles.conceptSummary, selected && styles.conceptSummarySelected]}>{concept.summary}</Text>
                          <View style={styles.keywordRow}>{concept.keywords.map((keyword) => <Text key={keyword} style={[styles.keyword, selected && styles.keywordSelected]}>{keyword}</Text>)}</View>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {item.kind === "candidate" ? <Image source={item.image} style={styles.candidateImage} /> : null}
                {item.kind === "candidate" ? (
                  <View style={styles.messageActions}>
                    <Pressable accessibilityRole="button" accessibilityState={{ disabled: appliedItemId === item.id }} disabled={appliedItemId === item.id} onPress={() => onApply(item)} style={[styles.applyButton, appliedItemId === item.id && styles.applyButtonDone]}><Text style={[styles.applyButtonText, appliedItemId === item.id && styles.applyButtonTextDone]}>{appliedItemId === item.id ? "已应用" : "应用"}</Text></Pressable>
                  </View>
                ) : null}
              </View>
            ))}
            {renderVersions(extraVersions)}
          </View>
        )}
        {generating && items.length > 0 ? <ThinkingText /> : null}
      </ScrollView>

      {!renderComposerExternally ? (
        <Animated.View
          testID="create-composer-container"
          pointerEvents={effectiveComposerHidden ? "none" : "auto"}
          style={[
            styles.floatingComposer,
            composing && styles.floatingComposerComposing,
            {
              bottom: composerBottomOffset,
              opacity: composerAnim,
              transform: [{ translateY: composerAnim.interpolate({ inputRange: [0, 1], outputRange: [68, 0] }) }],
            },
          ]}
        >
          <CreatePromptComposer toolsExpanded={toolsExpanded} onToolsExpanded={onToolsExpanded} inputLocked={inputLocked} prompt={prompt} referenceName={referenceName} attachments={attachments} generating={generating}
            onLayout={handleComposerLayout} onFocus={onPromptFocus} onRequestLogin={onRequestLogin} onChange={onPromptChange}
            onSubmit={() => onSubmit()} onReference={onReference} voiceHold={voiceHold} onIP={onIP}
            onClearReference={onClearReference} />
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, minHeight: 0, overflow: "visible", backgroundColor: colors.surface, position: "relative" },
  topHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 6,
    zIndex: 20,
  },
  welcomeHeader: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1, minWidth: 0 },
  avatarButton: { borderRadius: 12, overflow: "hidden" },
  messageAvatar: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.softFill },
  inlineIdentity: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1, minWidth: 0 },
  inlineIdentityName: { fontSize: 13.5, lineHeight: 19, color: colors.ink, fontWeight: "700", flexShrink: 1 },
  specMeasureStage: {
    position: "absolute",
    top: -9999,
    left: 0,
    opacity: 0,
    flexDirection: "row",
  },
  specMeasureBox: {
    flexDirection: "row",
    alignItems: "center",
    height: 30,
    paddingHorizontal: 10,
  },
  specPillButton: {
    maxWidth: "66%",
    flexShrink: 1,
  },
  specPill: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    height: 30,
    borderRadius: radii.xs,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  specLayer: {
    flexDirection: "row",
    alignItems: "center",
    height: 30,
    paddingHorizontal: 10,
  },
  specLayerAnchored: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    justifyContent: "flex-end",
  },
  specPillKind: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.ink,
    fontWeight: "800",
    flexShrink: 0,
  },
  specPillKindOpen: {
    color: colors.inverse,
  },
  specPillRule: {
    fontSize: 11.5,
    lineHeight: 16,
    color: colors.muted,
    fontWeight: "500",
    flexShrink: 1,
  },
  specPillRuleOpen: {
    color: colors.inverseMuted,
  },
  specPillChevWrap: {
    marginLeft: 4,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  specPillChev: {
    fontSize: 10,
    lineHeight: 14,
    color: colors.muted,
  },
  specExpandWrap: {
    overflow: "hidden",
  },
  specExpandCard: {
    marginHorizontal: 16,
    marginTop: 2,
    marginBottom: 8,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: colors.raisedSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    gap: 9,
  },
  specRowTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  specTitle: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.ink,
    fontWeight: "700",
    flex: 1,
  },
  specPrice: {
    fontSize: 14,
    lineHeight: 18,
    color: colors.ink,
    fontWeight: "800",
    flexShrink: 0,
  },
  specRowBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  specChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    flex: 1,
  },
  specChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: colors.surface,
  },
  specChipText: {
    fontSize: 11,
    lineHeight: 15,
    color: colors.secondaryInk,
    fontWeight: "500",
  },
  specEditBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.xs,
    backgroundColor: colors.ink,
    flexShrink: 0,
  },
  specEditText: {
    fontSize: 11,
    lineHeight: 15,
    color: colors.inverse,
    fontWeight: "600",
  },
  conversationContent: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 76 },
  conversationScroll: { flex: 1, minHeight: 0, overflow: "hidden" },
  welcomeBlock: { width: "100%" },
  guideStatus: { ...typography.caption, color: colors.muted, marginTop: 4 },
  welcomeTitle: { fontSize: 15, lineHeight: 22, color: colors.secondaryInk, fontWeight: "500", marginTop: 2 },
  quickStartSection: { marginTop: 12 },
  quickStartBlock: { gap: 8 },
  quickStartFooter: { alignItems: "flex-end", marginTop: 6 },
  shuffleButton: { paddingVertical: 2, paddingLeft: spacing.sm },
  shuffleText: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  quickStart: { minHeight: touchTargets.minimum, borderRadius: 14, backgroundColor: colors.raisedSurface, paddingHorizontal: 14, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 7 },
  quickStartText: { fontSize: 13.5, lineHeight: 20, color: colors.secondaryInk, fontWeight: "500", flex: 1 },
  messageList: { gap: 12 },
  userBubble: { maxWidth: "84%", alignSelf: "flex-end", borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: colors.ink, paddingHorizontal: 14, paddingVertical: 10 },
  quoteText: { ...typography.utility, color: colors.inverseQuiet, borderLeftWidth: 2, borderLeftColor: colors.inverseQuiet, paddingLeft: 7, marginBottom: 4 },
  userText: { fontSize: 14, lineHeight: 20, color: colors.inverse },
  deliveryText: { ...typography.caption, color: colors.inverseMuted, marginTop: 4 },
  assistantTurn: { width: "100%", paddingVertical: 2 },
  assistantText: { fontSize: 14, lineHeight: 21, color: colors.ink },
  versionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  conceptBlock: { marginTop: 8 },
  conceptCard: { borderRadius: 16, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 11, marginTop: 8 },
  conceptCardSelected: { backgroundColor: colors.ink, borderColor: colors.ink, borderWidth: 1.5 },
  conceptCardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 7 },
  conceptNameRow: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 },
  conceptIndex: { width: 22, height: 22, borderRadius: 8, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  conceptIndexSelected: { backgroundColor: colors.surface },
  conceptIndexText: { ...typography.caption, color: colors.inverse, fontWeight: "800" },
  conceptIndexTextSelected: { color: colors.ink },
  conceptName: { ...typography.small, color: colors.ink, fontWeight: "800", flex: 1 },
  conceptTextSelected: { color: colors.inverse },
  conceptAction: { ...typography.caption, color: colors.secondaryInk, backgroundColor: colors.surface, borderRadius: radii.xs, paddingHorizontal: 9, paddingVertical: 3, fontWeight: "700" },
  conceptActionSelected: { color: colors.ink, backgroundColor: colors.surface },
  conceptSummary: { ...typography.caption, color: colors.muted, marginTop: 6 },
  conceptSummarySelected: { color: colors.inverseMuted },
  keywordRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 6 },
  keyword: { fontSize: 11, lineHeight: 16, color: colors.muted, backgroundColor: colors.surface, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  keywordSelected: { color: colors.inverseMuted, backgroundColor: "rgba(255,255,255,0.14)" },
  candidateImage: { width: "100%", height: 168, borderRadius: 16, marginTop: 10 },
  messageActions: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
  applyButton: { minHeight: 36, borderRadius: 10, backgroundColor: colors.ink, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", marginLeft: "auto" },
  applyButtonDone: { backgroundColor: colors.successSoft },
  applyButtonText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  applyButtonTextDone: { color: colors.success },
  floatingComposer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    zIndex: 25,
  },
  floatingComposerComposing: {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 8,
  },
  pressed: { opacity: 0.68 },
});
