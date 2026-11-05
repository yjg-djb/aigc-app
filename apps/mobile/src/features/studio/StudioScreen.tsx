import { useStudioEntryRetention } from "./useStudioEntryRetention.ts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Image, type ImageSourcePropType, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { AppIcon } from "../../shared/ui/AppIcon";
import { taskProgressLabel } from "../agents/generationProgress";
import { CanvasProgress } from "../../shared/ui/CanvasProgress";
import { canvasExperienceCopy as experience } from "../../shared/messages/canvasExperience";
import { CanvasImage } from "../../shared/ui/CanvasImage.tsx";
import { CanvasActionButton } from "../../shared/ui/CanvasActionButton";
import { MatchedProductsSheet, type MatchedProduct, StudioPreviewPicker, studioSubjects } from "./StudioPanels";
import { StudioSubjectPrivacySheet } from "./StudioSubjectPrivacySheet";
import { StudioProductMiniCard } from "./StudioProductMiniCard";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { creationUsesLocalPreview, resolveAiTaskSession } from "../create/aiTaskPresentation.ts";
import { useAgentWorkspace, canvasFailureHeld, canvasPending } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { CanvasGenerationStatus } from "../agents/CanvasGenerationStatus.tsx";
import { CanvasDisplayControls, CanvasModelSettings } from "./CanvasDisplayControls.tsx";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { AgentTask, ConfirmedDesign, TaskReference, TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { aiCanvasCopy as aiCopy } from "../../shared/messages/aiCanvas.ts";
import { usePersonalPhoto } from "./usePersonalPhoto.ts";
import { useStudioTryOn } from "./useStudioTryOn.ts";
import { useTryOnSourceImage } from "./useTryOnSourceImage.ts";
import { assessTryOnSelection, conflictingTryOnItems, selectedTryOnItems } from "./tryOnSelection.ts";
import { designerPurchaseCopy } from "../../shared/messages/designerPurchase.ts";
import { StudioSceneSources } from "./StudioSceneSources.tsx";
import { useSavedWorkRemoval } from "./useSavedWorkRemoval.ts";
import { SavedWorkActions } from "./SavedWorkActions.tsx";
import { useStudioScene } from "./useStudioScene.ts";
import { useGenerationCostNotice } from "./useGenerationCostNotice";
import { StudioGenerateButton } from "./StudioGenerateButton";
import { StudioDraftSheet } from "./StudioDraftSheet";
import { studioDraftCopy } from "../../shared/messages/studioDrafts";
import { taskReference } from "../../shared/ai/agentClient";

const copy = zhCN.entries.studio;
const angles = ["front", "side", "back"] as const;
type DisplayAngle = (typeof angles)[number];
type WorkCard = MatchedProduct & { tag: string; action: string };

const workCards: readonly WorkCard[] = [
  { id: "lava", title: copy.works[0], type: "滑雪服", tag: "雪山系列", action: "加入试穿", material: "三层防水", price: "¥1,280", source: require("../../../assets/ski-lava-ridge.webp") },
  { id: "polar", title: copy.works[1], type: "滑雪服", tag: "极地系列", action: "加入试穿", material: "防风复合面料", price: "¥1,080", source: require("../../../assets/ski-polar-glacier.webp") },
  { id: "shell", title: copy.works[2], type: "服装", tag: "城市机能", action: "加入试穿", material: "轻量防泼水", price: "¥880", source: require("../../../assets/technical-shell-black.webp") },
] as const;
const favoriteCards: readonly WorkCard[] = [
  { id: "coat", title: "蓝线建筑廓形长外套", type: "服装", tag: "收藏作品", action: "加入试穿", material: "羊毛混纺", price: "¥1,680", source: require("../../../assets/architectural-coat-ivory.webp") },
  { id: "lilac", title: "雾紫轻量内搭", type: "服装", tag: "收藏作品", action: "加入试穿", material: "亲肤针织", price: "¥520", source: require("../../../assets/longsleeve-lilac.webp") },
  { id: "bag", title: "烟雾新月手袋", type: "配饰", tag: "收藏作品", action: "加入搭配", material: "磨砂皮革", price: "¥760", source: require("../../../assets/crescent-bag-smoke.webp") },
] as const;
const cartCards: readonly WorkCard[] = [
  { id: "lava", title: "熔岩雪脊滑雪服", type: "滑雪服", tag: "购物车", action: "加入试穿", material: "黑红 · M", price: "¥1,280", source: require("../../../assets/ski-lava-ridge.webp") },
  { id: "polar", title: "极昼冰川滑雪服", type: "滑雪服", tag: "购物车", action: "加入试穿", material: "冰川白 · S", price: "¥1,080", source: require("../../../assets/ski-polar-glacier.webp") },
  { id: "frost", title: "银线阔腿机能裤", type: "服装", tag: "购物车", action: "加入试穿", material: "雾灰 · M", price: "¥680", source: require("../../../assets/trousers-frost-grey.webp") },
  { id: "bag", title: "烟雾新月手袋", type: "配饰", tag: "购物车", action: "加入搭配", material: "烟灰 · 标准", price: "¥760", source: require("../../../assets/crescent-bag-smoke.webp") },
] as const;

type StudioProps = { cartIds: readonly string[]; onAddToCart: (id: string) => void; onCheckout: (id: string) => void; onMarket: () => void;
  onOpenAccount: () => void; onCreate: () => void; onOpenConfirmedProduct?: (generationId: string) => void; onOpenProduct?: (id: string) => void; onOpenCart?: () => void; source?: TaskReference; confirmedDesign?: ConfirmedDesign };
export function StudioScreen(props: StudioProps) {
  const session = useMobileSession();
  const source = props.confirmedDesign?.source ?? props.source;
  const version = props.confirmedDesign ? `${props.confirmedDesign.confirmationId}:${props.confirmedDesign.design.taskVersion}:${props.confirmedDesign.design.identitySha256}` : "";
  const scope = `${session.sessionBinding ?? "signed-out"}:${source?.id ?? ""}:${version}`;
  const retention = useStudioEntryRetention(scope);
  const [opened, setOpened] = useState<{ scope: string; epoch: number; reference: TaskReference; revision: number } | null>(null);
  const hasOpened = opened?.scope === scope && opened.epoch === retention.epoch;
  const selected = hasOpened ? opened.reference : retention.clearSource ? undefined : source;
  return <StudioCanvas key={`${scope}:${retention.epoch}:${selected?.id ?? ""}:${hasOpened ? opened.revision : 0}`} {...props} source={selected}
    confirmedDesign={hasOpened || retention.clearSource ? undefined : props.confirmedDesign}
    onOpenDisplay={reference => setOpened(previous => ({ scope, epoch: retention.epoch, reference, revision: (previous?.revision ?? 0) + 1 }))} />;
}
function StudioCanvas({ cartIds, onAddToCart, onCheckout, onMarket, onOpenAccount, onCreate, onOpenProduct, onOpenConfirmedProduct, source, confirmedDesign, onOpenDisplay }: StudioProps & { onOpenDisplay: (reference: TaskReference) => void }) {
  const screenActive = useScreenActivity();
  const costNotice = useGenerationCostNotice();
  const localPreview = creationUsesLocalPreview(mobileApiConfiguration);
  const session = useMobileSession();
  const boundary = resolveAiTaskSession(session);
  const live = useAgentWorkspace(session.sessionBinding ?? "", "display", source, { canvas: true, restoreCanvasHistory: false, enabled: !localPreview && boundary.status === "ready" });
  const tryOn = useStudioTryOn(live, session.sessionBinding ?? "", source, { autoSelectFirst: false });
  const personal = usePersonalPhoto();
  const [outputId, setOutputId] = useState<string | null>(null);
  const { modelId, scene: liveScene, busy: liveBusy } = tryOn;
  // An unread model list is not a user choice to switch to scene-only mode.
  const sceneOnly = !live.loading && modelId === null;
  const singleWork = sceneOnly || tryOn.singleWork;
  const sceneState = useStudioScene(live, liveScene, source, modelId, tryOn.workId, tryOn.restoredSource, tryOn.sourceUnresolved, { autoSelectFirst: false });
  const removal = useSavedWorkRemoval(live.client, tryOn.disabled, (id, removed) => {
    tryOn.reconcileWork(id, removed); sceneState.reconcileWork(id, removed); live.refresh();
  });
  const shownTask = singleWork ? sceneState.shownTask : tryOn.shownTask;
  const selectedItems = tryOn.catalog.selectedItems;
  const selectedWorkRef = useRef(tryOn.workId);
  useLayoutEffect(() => { selectedWorkRef.current = tryOn.workId; }, [tryOn.workId]);
  const selectedModel = live.models.find(model => model.id === modelId);
  useEffect(() => {
    if (personal.wantsSelection && personal.usable && personal.photo && !tryOn.disabled && !removal.locked) {
      sceneState.edited(); tryOn.selectModel(personal.photo.id); personal.acknowledgeSelection();
    }
  }, [personal.wantsSelection, personal.usable, personal.photo?.id, tryOn.disabled, removal.locked]);
  useEffect(() => {
    if (!localPreview && live.client && !live.loading && modelId && !selectedModel && personal.photo?.id !== modelId) void personal.inspect(modelId);
  }, [modelId, live.client, live.loading]);
  const personalSelected = !!modelId && !selectedModel;

  const output = shownTask?.assets.find(asset => asset.id === outputId) ?? shownTask?.assets[0];
  const result = useCanvasImage(live.client, shownTask, output?.id);
  const systemPreview = useCanvasImage(live.client, undefined, undefined, selectedModel);
  const modelPreview = personalSelected ? personal.image : systemPreview;
  const scenePreview = useCanvasImage(singleWork ? live.client : null, sceneState.selected, sceneState.selected?.assets.find(asset => asset.kind === "design")?.id);
  const firstImage = useTryOnSourceImage(live.client, selectedItems[0]);
  const secondImage = useTryOnSourceImage(live.client, selectedItems[1]);
  const thirdImage = useTryOnSourceImage(live.client, selectedItems[2]);
  const selectedImages = [firstImage, secondImage, thirdImage];
  const liveImage = result.preview ?? (sceneOnly ? scenePreview.preview : modelPreview.preview);
  // Keep the message and its recovery action together. Selected thumbnail errors
  // belong to the item, not to the generation status or its retry button.
  const displayIssue = live.error ? { message: live.error, retry: live.refresh }
    : singleWork && sceneState.error ? { message: sceneState.error, retry: sceneState.retry }
      : tryOn.restoreError ? { message: tryOn.restoreError, retry: tryOn.retryRestore }
        : result.error ? { message: result.error, retry: result.retry }
          // Once the result is visible, hidden input previews cannot report its failure.
          // Their own errors remain available when a new selection shows them again.
          : !result.preview && sceneOnly && scenePreview.error ? { message: scenePreview.error, retry: scenePreview.retry }
            : !result.preview && !sceneOnly && modelPreview.error ? { message: modelPreview.error, retry: modelPreview.retry } : null;
  const liveProducts = singleWork ? sceneState.selected ? [{ id: `scene:${sceneState.selected.id}`, title: aiCopy.design, price: "",
    source: scenePreview.preview ? { uri: scenePreview.preview.dataUri } : undefined, onImageError: scenePreview.onImageError }] : [] : selectedItems.map((item, index) => ({ id: `${item.source}:${item.id}`, title: item.title, price: "",
    source: selectedImages[index]?.preview ? { uri: selectedImages[index]!.preview!.dataUri } : undefined,
    onImageError: selectedImages[index]?.onImageError }));
  const openWorkProduct = (generationId: string) => {
    if (tryOn.disabled || removal.locked) return;
    if (onOpenConfirmedProduct) void live.confirmWork(generationId, design => onOpenConfirmedProduct(design.source.id));
    else setNotice(aiCopy.productEntryUnavailable);
  };
  const openItem = (item: TryOnSourceItem) => {
    if (tryOn.disabled || removal.locked) return;
    clearNoticeTimer();
    if (item.source === "work") { openWorkProduct(item.id); return; }
    if (item.productId && onOpenProduct) onOpenProduct(item.productId);
    else setNotice(aiCopy.productEntryUnavailable);
  };
  const removeDisplayItem = (id: string) => {
    if (localPreview) { setSelectedIds(current => current.filter(value => value !== id)); resetGeneration(); return; }
    if (tryOn.disabled || removal.locked) return;
    if (singleWork && sceneState.selected && id === "scene:" + sceneState.selected.id) {
      sceneState.clear(); tryOn.clearWork(); return;
    }
    const item = selectedItems.find(value => value.source + ":" + value.id === id);
    if (item) { sceneState.edited(); tryOn.select(item); }
  };
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [activeTab, setActiveTab] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [productsOpen, setProductsOpen] = useState(false);
  const [miniCardOpen, setMiniCardOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [draftsVisible, setDraftsVisible] = useState(false);
  const [subjectId, setSubjectId] = useState(studioSubjects[0]!.id);
  const [scene, setScene] = useState("生活方式");
  const [sourceMode, setSourceMode] = useState<"system" | "self">("system");
  const [uploadError, setUploadError] = useState("");
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [hasSelfPhoto, setHasSelfPhoto] = useState(false);
  const [displayAngle, setDisplayAngle] = useState<DisplayAngle>("front");
  const [generationState, setGenerationState] = useState<"idle" | "generating" | "generated" | "error">("idle");
  const [notice, setNotice] = useState("");
  const [readyImage, setReadyImage] = useState<string>();
  const generatingCanvas = localPreview ? generationState === "generating" : boundary.status === "ready" && !live.error && (live.busy || canvasPending(live.task));
  const imagePending = !result.error && (result.loading || !!result.preview && readyImage !== result.preview.dataUri);
  const canvasBusy = screenActive && (generatingCanvas || imagePending);
  const heroHeight = layoutPolicy.studioHeroHeight;
  const visibleCards = activeTab === 0 ? workCards : activeTab === 1 ? favoriteCards : cartCards.filter((item) => cartIds.includes(item.id));
  const tabCounts = [workCards.length, favoriteCards.length, cartIds.length] as const;
  const primaryWork = visibleCards.find((item) => selectedIds.includes(item.id)) ?? visibleCards[0];
  const previewWorks = useMemo(() => {
    const selected = visibleCards.filter((item) => selectedIds.includes(item.id));
    return selected.slice(0, 4);
  }, [selectedIds, visibleCards]);
  const selectedSubject = studioSubjects.find((item) => item.id === subjectId) ?? studioSubjects[0]!;
  const heroSource: ImageSourcePropType = selectedSubject.source;

  const clearNoticeTimer = () => {
    cancelTimeout("notice");
  };
  const clearGenerationTimer = () => {
    cancelTimeout("generation");
  };
  const clearNoticeAfter = (delay: number) => {
    scheduleTimeout("notice", () => setNotice(""), delay);
  };
  const flash = (message: string) => {
    setNotice(message);
    if (message === aiCopy.displayConflict || message === aiCopy.displayLimit) clearNoticeTimer();
    else clearNoticeAfter(message === aiCopy.displayUnavailable ? 5000 : 1800);
  };
  const offerReplacement = (item: TryOnSourceItem) => {
    const conflicts = conflictingTryOnItems(tryOn.catalog.getSelectedItems(), item);
    if (!conflicts.length) { flash(aiCopy.replaceStale); return; }
    const version = tryOn.catalog.selectionVersion();
    flash(aiCopy.displayConflict);
    Alert.alert(aiCopy.replaceTitle, aiCopy.replaceDetail(conflicts.map(value => `「${value.title}」`).join("、"), `「${item.title}」`), [
      { text: aiCopy.replaceCancel, style: "cancel", onPress: () => { clearNoticeTimer(); setNotice(""); } },
      { text: aiCopy.viewSelected, onPress: () => { clearNoticeTimer(); setNotice(""); setMiniCardOpen(true); } },
      { text: aiCopy.replaceConfirm, onPress: () => {
        if (selectedWorkRef.current) { flash(aiCopy.replaceStale); return; }
        const outcome = tryOn.replace(item, version);
        if (outcome === "stale") { flash(aiCopy.replaceStale); return; }
        if (outcome === "inactive") return;
        clearNoticeTimer(); setNotice(""); sceneState.edited();
      } },
    ]);
  };
  const requestItemSelection = (item: TryOnSourceItem) => {
    const result = assessTryOnSelection(tryOn.catalog.getSelectedItems(), item);
    if (result === "unavailable") { flash(item.unavailableReason === "AI_TRY_ON_VARIANT_REQUIRED" ? aiCopy.variantRequired : item.unavailableReason === "AI_TRY_ON_IMAGE_UNAVAILABLE" ? aiCopy.catalogImageUnavailable : item.unavailableReason === "AI_TRY_ON_SOURCE_UNAVAILABLE" ? aiCopy.sourceUnavailable : aiCopy.displayUnavailable); return; }
    if ((tryOn.singleWork || selectedWorkRef.current) && result !== "remove") { flash(aiCopy.displayConflict); return; }
    if (result === "conflict") { offerReplacement(item); return; }
    if (result === "limit") { flash(aiCopy.displayLimit); return; }
    const outcome = tryOn.select(item);
    if (outcome === "conflict") { offerReplacement(item); return; }
    if (outcome === "limit") { flash(aiCopy.displayLimit); return; }
    if (outcome === "unavailable") { flash(aiCopy.displayUnavailable); return; }
    if (outcome === "inactive") return;
    clearNoticeTimer(); setNotice(""); sceneState.edited();
  };
  const requestWorkSelection = (task: AgentTask) => {
    if (selectedWorkRef.current === task.id) { selectedWorkRef.current = null; clearNoticeTimer(); setNotice(""); sceneState.clear(); tryOn.clearWork(); return; }
    if (tryOn.catalog.getSelectedItems().length || selectedWorkRef.current) { flash(aiCopy.displayConflict); return; }
    selectedWorkRef.current = task.id; clearNoticeTimer(); setNotice(""); sceneState.select(task); tryOn.selectWork(task.id);
  };
  const resetGeneration = () => {
    clearGenerationTimer();
    clearNoticeTimer();
    setNotice("");
    setGenerationState("idle");
  };
  const dismissNotice = () => {
    clearNoticeTimer();
    setNotice("");
  };

  const changeTab = (index: number) => {
    setActiveTab(index);
    setSelectedIds([]);
    setDisplayAngle("front");
    resetGeneration();
  };
  const toggleWork = (work: WorkCard) => {
    resetGeneration();
    setDisplayAngle("front");
    setSelectedIds((current) => {
      if (current.includes(work.id)) return current.filter((id) => id !== work.id);
      if (current.length >= 4) {
        flash("一次最多搭配 4 件作品");
        return current;
      }
      return [...current, work.id];
    });
  };
  const generate = () => {
    if (!localPreview) {
      if (session.status !== "authenticated") { onOpenAccount(); return; }
      if (boundary.status !== "ready") { flash(boundary.body); return; }
      if (liveBusy || removal.locked || personal.busy) return;
      if (personalSelected && !personal.usable) { setPickerOpen(true); return; }
      if (canvasFailureHeld(live.task)) { flash(aiCopy.failureHeld); live.refresh(); return; }
      if (live.submissionUnconfirmed) { void live.resumeGeneration(singleWork ? sceneState.accept : undefined); return; }
      if (tryOn.sourceUnresolved) return;
      if (!liveScene.trim()) { flash(aiCopy.scenePlaceholder); return; }
      if (singleWork) {
        if (!sceneState.selected) { flash(aiCopy.noSceneWork); return; }
        costNotice.show(live.terms?.display.credits);
        void sceneState.generate(); return;
      }
      if (!selectedItems.length) { flash(aiCopy.noDesign); return; }
      if (modelId === null) { setPickerOpen(true); return; }
      costNotice.show(live.terms?.display.credits);
      try { void live.generateTryOn(selectedTryOnItems(selectedItems), modelId, liveScene); }
      catch { flash(aiCopy.unavailable); }
      return;
    }
    if (!primaryWork || generationState === "generating") return;
    if (sourceMode === "self") {
      setGenerationState("error");
      setNotice(privacyAccepted ? "请先上传本人全身照片" : "请先阅读并同意本人照片隐私说明");
      return;
    }
    clearGenerationTimer();
    clearNoticeTimer();
    setGenerationState("generating");
    setNotice("试穿交互演示中，未提交真实 AI 任务");
    scheduleTimeout("generation", () => {
      setGenerationState("generated");
      setNotice("演示视角已展开，未生成真实试穿结果");
      clearNoticeAfter(1900);
    }, 950);
  };
  const rotate = () => {
    if (generationState !== "generated") {
      flash("请先生成试穿效果");
      return;
    }
    setDisplayAngle(angles[(angles.indexOf(displayAngle) + 1) % angles.length] ?? "front");
  };
  const angleLabel = displayAngle === "front" ? "正面" : displayAngle === "side" ? "侧面" : "背面";

  return (
    <View style={styles.screen}>
      {!localPreview && confirmedDesign && boundary.status === "ready" && (singleWork ? sceneState.selected?.id === confirmedDesign.source.id
        : selectedItems.length === 1 && selectedItems[0]?.source === "work" && selectedItems[0].id === confirmedDesign.source.id) ? <Pressable accessibilityRole="button" disabled={live.busy} onPress={() => { openWorkProduct(confirmedDesign.source.id); }}
        style={({ pressed }) => ({ minHeight: touchTargets.minimum, padding: spacing.md, justifyContent: "center", opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ ...typography.body, color: colors.ink }}>{designerPurchaseCopy.open}</Text>
      </Pressable> : null}
      {miniCardOpen ? <Pressable accessibilityRole="button" accessibilityLabel={createStudioOverlays.products.close} onPress={() => setMiniCardOpen(false)} style={[StyleSheet.absoluteFill, styles.cardDismiss]} /> : null}
      <View testID="studio-hero" style={[styles.hero, { height: heroHeight }, miniCardOpen && styles.heroAboveDismiss]}>
        {localPreview ? <CanvasImage backgroundMode={Platform.OS === "android" ? "blurred" : "edges"} busy={canvasBusy} source={heroSource} /> : liveImage ? <CanvasImage backgroundMode={Platform.OS === "android" ? "blurred" : "edges"} busy={canvasBusy} onReady={() => setReadyImage(liveImage.dataUri)} onError={result.preview ? result.onImageError : sceneOnly ? scenePreview.onImageError : modelPreview.onImageError} accessibilityLabel={result.preview ? aiCopy.result : sceneOnly ? aiCopy.scenePreview : aiCopy.model} source={{ uri: liveImage.dataUri }} /> : null}
        {miniCardOpen ? <Pressable accessibilityRole="button" accessibilityLabel={createStudioOverlays.products.close} onPress={() => setMiniCardOpen(false)} style={StyleSheet.absoluteFill} /> : null}
        <CanvasProgress notice={generatingCanvas ? costNotice.label : undefined} cancel={!localPreview && shownTask?.canCancel ? { label: aiCopy.cancelWaiting, disabled: live.busy, onPress: () => { void live.cancel(); } } : undefined} active={canvasBusy} label={imagePending && !generatingCanvas ? experience.imagePreparing : taskProgressLabel(shownTask) ?? experience.generation} />
        <View style={styles.heroTop}>
          <CanvasActionButton label="切换数字人" onPress={() => setPickerOpen(true)} icon="user" />
          <View style={styles.heroTopActions}>
            {generationState === "generated" ? <CanvasActionButton label={`360度旋转，当前${angleLabel}`} onPress={rotate} icon="eye" /> : null}
            <StudioGenerateButton hint={localPreview ? zhCN.boundaries.localStudio : tryOn.sourceUnresolved ? aiCopy.loading : undefined}
              disabled={!localPreview && (tryOn.sourceUnresolved || removal.locked)}
              label={!localPreview ? live.submissionUnconfirmed ? aiCopy.resume : aiCopy.generate : generationState === "generated" ? "重新生成本地试穿预览" : "开始本地试穿预览"}
              completedKey={!localPreview && shownTask?.state === "completed" && shownTask.assets.length ? `${shownTask.id}:${shownTask.taskVersion}` : undefined}
              busy={localPreview ? generationState === "generating" : boundary.status === "ready" && (liveBusy || tryOn.sourceUnresolved && !tryOn.restoreError)} onPress={generate} />
          </View>
        </View>
        {!localPreview && sceneOnly && result.preview ? <Text style={styles.sceneResultLabel}>{aiCopy.latestResult}</Text> : null}
        {generationState === "generated" ? (
          <View accessibilityRole="tablist" style={styles.angleTabs}>
            {angles.map((angle) => (
              <Pressable key={angle} accessibilityRole="tab" accessibilityState={{ selected: angle === displayAngle }} onPress={() => setDisplayAngle(angle)} style={[styles.angleTab, angle === displayAngle && styles.angleTabActive]}>
                <Text style={[styles.angleText, angle === displayAngle && styles.angleTextActive]}>{angle === "front" ? "正面" : angle === "side" ? "侧面" : "背面"}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {notice ? <Pressable accessibilityHint={notice === aiCopy.displayConflict || notice === aiCopy.displayLimit ? aiCopy.viewSelected : "关闭提示"} accessibilityLiveRegion="polite" accessibilityRole="button" onPress={() => { if (notice === aiCopy.displayConflict || notice === aiCopy.displayLimit) setMiniCardOpen(true); dismissNotice(); }} style={[styles.notice, layoutPolicy.isLargeText && styles.heroMessageLargeText]}><Text style={styles.noticeText}>{notice}{notice === aiCopy.displayConflict || notice === aiCopy.displayLimit ? ` ${aiCopy.viewSelected}` : ""}</Text></Pressable> : null}
        {generationState === "error" ? <Pressable accessibilityHint="关闭错误提示" accessibilityLiveRegion="assertive" accessibilityRole="button" onPress={resetGeneration} style={[styles.error, layoutPolicy.isLargeText && styles.heroMessageLargeText]}><Text style={styles.errorText}>真实试穿尚未接入，请先使用系统模特演示</Text></Pressable> : null}
        <View style={styles.heroBottom}>
          <CanvasActionButton expanded={miniCardOpen} label={`查看当前搭配商品，${localPreview ? previewWorks.length : liveProducts.length}件`} onPress={() => setMiniCardOpen(value => !value)} badge={<View style={[styles.matchBadge, generationState === "generated" && styles.matchBadgeDone]}>
              <Text style={styles.matchBadgeText}>{localPreview ? previewWorks.length : liveProducts.length}</Text>
            </View>}>{localPreview ? <Image source={primaryWork?.source} style={styles.matchImage} /> : liveProducts[0]?.source ? <Image onError={liveProducts[0].onImageError} source={liveProducts[0].source} style={styles.matchImage} /> : <OutlineIcon name="package" size={24} />}</CanvasActionButton>
          <CanvasActionButton label={studioDraftCopy.open} expanded={draftsVisible} onPress={() => { setMiniCardOpen(false); setDraftsVisible(true); }} icon="draft" />
        </View>
      <StudioProductMiniCard
        visible={miniCardOpen}
        products={localPreview ? previewWorks : liveProducts}
        onClose={() => setMiniCardOpen(false)}
        onRemoveProduct={removeDisplayItem}
        removalDisabled={!localPreview && (tryOn.disabled || removal.locked)}
        onOpenProduct={id => { setMiniCardOpen(false); if (localPreview) setProductsOpen(true);
          else {
            clearNoticeTimer();
            if (singleWork && sceneState.selected && id === `scene:${sceneState.selected.id}`) { openWorkProduct(sceneState.selected.id); return; }
            const item = selectedItems.find(item => `${item.source}:${item.id}` === id);
            if (item) openItem(item); else setNotice(aiCopy.productEntryUnavailable);
          } }}
      />
      {!localPreview && boundary.status === "ready" ? <CanvasGenerationStatus loading={live.loading} busy={live.busy} showProgress={false} onCancel={() => { void live.cancel(); }}
        error={displayIssue?.message ?? null} task={shownTask} uncertain={live.submissionUnconfirmed}
        onTaskReload={live.refresh} onReload={displayIssue?.retry ?? live.refresh} /> : null}
      </View>


      {!localPreview ? <>
        {sceneOnly ? <StudioSceneSources client={live.client} works={sceneState.works} selectedId={sceneState.selected?.id}
          onManageWork={removal.open} disabled={tryOn.disabled || removal.locked} loading={live.loading} onOpen={task => { openWorkProduct(task.id); }} onSelect={requestWorkSelection} onCreate={onCreate}
          onMore={live.historyAfter ? () => { void live.more("history"); } : undefined} onRetry={boundary.status === "ready" ? live.refresh : onOpenAccount} />
          : <CanvasDisplayControls client={live.client} catalog={tryOn.catalog} onOpenItem={openItem} onSelect={requestItemSelection}
          onManageWork={removal.open} works={sceneState.works} selectedWorkId={tryOn.workId} onSelectWork={requestWorkSelection}
          disabled={removal.locked || boundary.status === "ready" && tryOn.disabled}
          onCreate={onCreate} onMarket={onMarket} onOpenAccount={onOpenAccount} />}
      </> : <><View accessibilityRole="tablist" style={styles.tabs}>
        {copy.tabs.map((tab, index) => (
          <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: index === activeTab }} onPress={() => changeTab(index)} style={[styles.tab, layoutPolicy.isLargeText && styles.tabLargeText, index === activeTab && styles.tabActive]}>
            <Text style={[styles.tabText, index === activeTab && styles.tabTextActive]}>{tab}</Text>
            <Text style={[styles.tabCount, index === activeTab && styles.tabCountActive]}>{tabCounts[index]}</Text>
          </Pressable>
        ))}
      </View>

      <FlatList<WorkCard>
        key={layoutPolicy.isLargeText ? "large-text-list" : "two-column-list"}
        data={visibleCards}
        numColumns={layoutPolicy.isLargeText ? 1 : 2}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        style={styles.workScroller}
        contentContainerStyle={styles.workList}
        ListFooterComponent={<LocalPreviewNotice message={zhCN.boundaries.localStudio} style={styles.previewBoundary} />}
        columnWrapperStyle={layoutPolicy.isLargeText ? undefined : styles.workRow}
        ListEmptyComponent={<View style={styles.emptyCart}><View style={styles.emptyCartIcon}><AppIcon color={colors.muted} name="cart" size={22} /></View><Text style={styles.emptyCartTitle}>购物车还是空的</Text><Text style={styles.emptyCartBody}>先去市场加入商品，再回来生成场景展示。</Text><Pressable accessibilityRole="button" onPress={onMarket} style={styles.emptyCartButton}><Text style={styles.emptyCartButtonText}>去市场看看</Text></Pressable></View>}
        renderItem={({ item }) => {
          const selected = selectedIds.includes(item.id);
          return (
            <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`${selected ? "移出" : "加入"}本地试穿预览：${item.title}`} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => toggleWork(item)} style={[styles.workCard, layoutPolicy.isLargeText && styles.workCardLargeText, selected && styles.workCardActive]}>
              <View style={styles.workImageWrap}>
                <Image source={item.source} resizeMode="cover" style={styles.workImage} />
                <View style={[styles.selectMark, selected && styles.selectMarkActive]}><AppIcon color={selected ? colors.inverse : colors.ink} name={selected ? "check" : "plus"} size={15} /></View>
              </View>
              <View style={styles.workFooter}>
                <Text numberOfLines={layoutPolicy.isLargeText ? undefined : 1} style={styles.workTitle}>{item.title}</Text>
                <View style={styles.workMetaRow}>
                  <Text numberOfLines={1} style={styles.workMeta}>{item.tag}</Text>
                  <Text style={styles.workAction}>{selected ? "本地已选" : item.action}</Text>
                </View>
              </View>
            </Pressable>
          );
        }}
      /></>}

      <SavedWorkActions removal={removal} active={screenActive} />
      <StudioPreviewPicker
        visible={screenActive && pickerOpen}
        liveSettings={!localPreview ? <><CanvasModelSettings client={live.client} personal={personal} models={live.models} modelId={modelId} onSelectModel={id => { if (id === null && selectedItems.length) { setPickerOpen(false); flash(aiCopy.displayConflict); return; } sceneState.edited(); tryOn.selectModel(id); }} scene={liveScene} onScene={value => { sceneState.edited(); tryOn.changeScene(value); }}
          disabled={removal.locked || boundary.status === "ready" && tryOn.disabled} moreModels={live.modelsAfter ? () => { void live.more("models"); } : undefined} />
          {shownTask?.state === "completed" && shownTask.assets.length > 1 ? <View style={styles.liveOutputs}>{shownTask.assets.map(asset => <Pressable key={asset.id} accessibilityRole="tab" accessibilityState={{ selected: output?.id === asset.id }} onPress={() => { setOutputId(asset.id); setPickerOpen(false); }} style={styles.liveOutput}><Text style={styles.liveCaption}>{asset.kind === "model_display" ? aiCopy.modelResult : asset.kind === "poster" ? aiCopy.posterResult : aiCopy.sceneResult}</Text></Pressable>)}</View> : null}</> : undefined}
        subjectId={subjectId}
        scene={scene}
        sourceMode={sourceMode}
        onClose={() => setPickerOpen(false)}
        onSelectSubject={(id) => { setSubjectId(id); setSourceMode("system"); resetGeneration(); }}
        onSelectScene={(value) => { setScene(value); resetGeneration(); }}
        onSelectSource={(value) => {
          setUploadError("");
          if (value === "self") { setPickerOpen(false); setPrivacyOpen(true); return; }
          setSourceMode("system"); resetGeneration();
        }}
      />
      <StudioSubjectPrivacySheet
        visible={screenActive && privacyOpen}
        accepted={privacyAccepted}
        hasPhoto={hasSelfPhoto}
        error={uploadError}
        onClose={() => { setPrivacyOpen(false); setPickerOpen(true); }}
        onToggleConsent={() => { setPrivacyAccepted((value) => !value); setUploadError(""); }}
        onChoosePhoto={() => setUploadError(createStudioOverlays.privacy.unavailable)}
        onDeletePhoto={() => { setHasSelfPhoto(false); setSourceMode("system"); resetGeneration(); setUploadError(""); }}
        onUseSystem={() => { setSourceMode("system"); setPrivacyOpen(false); setPickerOpen(false); setUploadError(""); }}
      />
      <MatchedProductsSheet
        visible={screenActive && productsOpen}
        products={previewWorks}
        cartIds={cartIds}
        onClose={() => setProductsOpen(false)}
        onBuy={(product) => { setProductsOpen(false); onCheckout(product.id); }}
        onAddToCart={(product) => onAddToCart(product.id)}
      />
      <StudioDraftSheet loading={!localPreview && boundary.status === "ready" && live.loading} readError={live.error} onRetry={live.refresh} client={live.client} visible={screenActive && draftsVisible} localPreview={localPreview}
        disabled={tryOn.disabled || removal.locked} onClose={() => setDraftsVisible(false)}
        onOpenAccount={() => { setDraftsVisible(false); onOpenAccount(); }}
        onOpen={task => { if (live.client && !tryOn.disabled && !removal.locked) onOpenDisplay(taskReference(live.client.accountId, task)); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  sceneResultLabel: { ...typography.caption, color: colors.ink, backgroundColor: colors.glass, alignSelf: "center", padding: spacing.xs },
  liveCaption: { ...typography.small, color: colors.ink, flexShrink: 1, backgroundColor: colors.glass, borderRadius: radii.md, padding: spacing.xxs },
  liveOutputs: { flexDirection: "row", flexWrap: "wrap", flex: 1, gap: spacing.xxs },
  liveOutput: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xxs },
  screen: { flex: 1, paddingHorizontal: 8, paddingTop: spacing.xxs, backgroundColor: colors.canvas },
  hero: { flexShrink: 0, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, overflow: "hidden", padding: spacing.xs, justifyContent: "space-between", backgroundColor: colors.surface },
  previewBoundary: { marginTop: 7 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heroTopActions: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  angleTabs: { position: "absolute", left: 54, top: 11, flexDirection: "row", borderRadius: radii.pill, backgroundColor: colors.darkGlass, padding: 3 },
  angleTab: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  angleTabActive: { backgroundColor: colors.surface },
  angleText: { ...typography.utility, color: colors.inverseMuted, fontWeight: "800" },
  angleTextActive: { color: colors.ink },
  notice: { position: "absolute", top: 70, left: 54, right: 54, borderRadius: radii.pill, backgroundColor: colors.darkGlass, paddingHorizontal: 13, paddingVertical: 8 },
  noticeText: { ...typography.label, color: colors.inverse },
  error: { position: "absolute", bottom: 68, left: 16, right: 16, borderRadius: radii.pill, backgroundColor: "rgba(225,29,72,0.92)", padding: 10 },
  errorText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  heroMessageLargeText: { left: 12, right: 12, borderRadius: radii.md },
  cardDismiss: { zIndex: 1 },
  heroAboveDismiss: { zIndex: 2 },
  heroBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  matchImage: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.softFill },
  matchBadge: { position: "absolute", right: -3, bottom: -3, minWidth: 16, minHeight: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, borderWidth: 1, borderColor: colors.surface, alignItems: "center", justifyContent: "center" },
  matchBadgeDone: { backgroundColor: colors.success },
  matchBadgeLoading: { backgroundColor: colors.teal },
  matchBadgeText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  tabs: { minHeight: touchTargets.minimum, padding: 4, backgroundColor: colors.surface, flexDirection: "row" },
  tab: { flex: 1, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 4 },
  tabLargeText: { flexDirection: "column", minWidth: 0, paddingVertical: spacing.xxs, gap: 0 },
  tabActive: { backgroundColor: colors.ink },
  tabText: { ...typography.label, color: colors.muted },
  tabTextActive: { color: colors.inverse },
  tabCount: { ...typography.utility, color: colors.muted },
  tabCountActive: { color: colors.inverseMuted },
  workScroller: { flex: 1 },
  workList: { paddingTop: 8, paddingBottom: 10 },
  workRow: { gap: 8, marginBottom: 8 },
  workCard: { width: "48.8%", borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  workCardLargeText: { width: "100%", marginBottom: spacing.sm },
  workCardActive: { borderWidth: 2, borderColor: colors.ink },
  emptyCart: { minHeight: 230, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  emptyCartIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  emptyCartGlyph: { color: colors.muted, fontSize: 23, lineHeight: 27 },
  emptyCartTitle: { ...typography.heading, color: colors.ink, marginTop: 12 },
  emptyCartBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 4 },
  emptyCartButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 17, alignItems: "center", justifyContent: "center", marginTop: 13 },
  emptyCartButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  workImageWrap: { width: "100%", aspectRatio: 1.14, backgroundColor: colors.softFill },
  workImage: { width: "100%", height: "100%" },
  selectMark: { position: "absolute", right: 8, top: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
  selectMarkActive: { backgroundColor: colors.ink },
  workFooter: { minHeight: 54, padding: 9 },
  workTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  workMetaRow: { marginTop: 4, flexDirection: "row", justifyContent: "space-between", gap: 6 },
  workMeta: { ...typography.utility, color: colors.muted, flex: 1 },
  workAction: { ...typography.utility, color: colors.ink, fontWeight: "900" },
});
