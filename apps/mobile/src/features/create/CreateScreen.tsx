import { creationTaskCredits } from "./creationTaskCredits.ts";
import { useCreativeMaterials } from "../materials/useCreativeMaterials.ts";
import { MaterialSelection } from "../materials/MaterialSelection.tsx";
import { ProductAttributePanel } from "./ProductAttributePanel.tsx";
import { matchedProductVariant, physicalAttributeSummary } from "./productAttributes.ts";
import { useProductAttributes } from "./useProductAttributes.ts";
import { rememberConfirmedDesignVariant } from "./confirmedDesignVariantMemory.ts";
import { productAttributeCopy } from "../../shared/messages/productAttributes.ts";
import { CreationSaveButton, type CreationSaveState } from "./CreationSaveButton.tsx";
import { designerSessionCopy } from "../../shared/messages/designerSession.zh-CN.ts";
import { creationProgressLabel } from "../agents/generationProgress.ts";
import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { creationUsesLocalPreview, resolveAiTaskSession } from "./aiTaskPresentation.ts";
import { useAgentWorkspace, canvasPending, canvasFailureHeld } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { CanvasGenerationStatus } from "../agents/CanvasGenerationStatus.tsx";
import { aiCanvasCopy as aiCopy } from "../../shared/messages/aiCanvas.ts";
import { useDesignerSession } from "./useDesignerSession.ts";
import { offeredDirections } from "./designerDirections.ts";
import type { ConfirmedDesign } from "../../shared/ai/agentClient/index.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { ScreenFocusContext, useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { CanvasActionButton } from "../../shared/ui/CanvasActionButton";
import { createStudioOverlays as overlayCopy } from "../../shared/messages/createStudioOverlays.zh-CN";
import { useCreateViews } from "./useCreateViews";
import { CreateViewSwipe } from "./CreateViewSwipe";
import { CanvasProgress } from "../../shared/ui/CanvasProgress";
import { canvasExperienceCopy as experience } from "../../shared/messages/canvasExperience";
import { useKeyboardVisible } from "../../shared/layout/useKeyboardVisible";
import { useAndroidKeyboardGap } from "../../shared/layout/useKeyboardHeight.ts";
import { CreateCanvasPreview } from "./CreateCanvasPreview";
import { useCreationKeyboardDismiss } from "./useCreationKeyboardDismiss";
import { RoundButton } from "../../shared/ui/Primitives";
import { CanvasImage } from "../../shared/ui/CanvasImage.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useShopTemplates } from "./useShopTemplates.ts";
import { ShopTemplatePicker } from "./ShopTemplatePicker.tsx";
import { emptyShopTemplate } from "./shopTemplates.ts";
import { shopTemplateCopy } from "../../shared/messages/shopTemplates.ts";
import {
  createConcepts,
  CreateConversation,
  type CreateConcept,
  type CreateConversationItem,
} from "./CreateConversation";
import {
  AttributePanel,
  type AttributeState,
  createTemplates,
  DesignerAvatarPanel,
  DesignerPanel,
  ReferencePanel,
  TemplatePicker,
  type TemplateCategory,
  type CreateTemplate,
} from "./CreatePanels";
import { useHoldToTalk } from "./useHoldToTalk.ts";
import { VoiceHoldOverlay } from "./VoiceHoldOverlay.tsx";

import { createCreationWorkspaceRegistry, type CreationWorkspaceRegistry } from "./creationWorkspaceRegistry.ts";
import { CreationDraftPicker } from "./CreationDraftPicker.tsx";
import { useCreationCredits } from "./useCreationCredits.ts";
import type { DesignerDraftItem } from "../../shared/ai/designerWorkspaceClient.ts";
import { creationDraftCopy } from "../../shared/messages/creationDrafts.ts";

const copy = zhCN.entries.create;
const canvasCopy = zhCN.createCanvas;
const candidateImages = [
  require("../../../assets/ski-lava-ridge.webp"),
  require("../../../assets/ski-polar-glacier.webp"),
  require("../../../assets/technical-shell-black.webp"),
] as const;

type UtilityPanel = "attributes" | "reference" | "designer" | null;

type ScreenProps = { onComplete: () => void; onOpenAccount: () => void; onOpenRealName?: () => void; onConfirmedProduct?: (design: ConfirmedDesign) => void; onDisplay?: (design: ConfirmedDesign) => void; initialTemplate?: CreateTemplate; openDraftsToken?: number; onActivityChange?: (busy: boolean) => void };
export function CreateScreen(props: ScreenProps) {
  const session = useMobileSession();
  return <CreationWorkspace key={session.sessionBinding ?? "signed-out"} {...props} binding={session.sessionBinding ?? ""} />;
}
function CreationWorkspace({ binding, ...props }: ScreenProps & { binding: string }) {
  const focused = useContext(ScreenFocusContext);
  const [registry] = useState(() => createCreationWorkspaceRegistry(binding));
  const [selection, setSelection] = useState({ key: 0, template: props.initialTemplate, draftId: undefined as string | undefined, notice: "" });
  const templateKey = `${props.initialTemplate?.id ?? ""}:${props.initialTemplate?.productId ?? ""}`;
  const [incoming, setIncoming] = useState({ focused, templateKey });
  const [designerName, setDesignerName] = useState("AI 设计师");
  const [designerAvatarUri, setDesignerAvatarUri] = useState<string | null>(null);
  if (incoming.focused !== focused || incoming.templateKey !== templateKey) {
    setIncoming({ focused, templateKey });
    if (!focused || incoming.templateKey !== templateKey) setSelection(prior => ({ key: prior.key + 1, template: props.initialTemplate, draftId: undefined, notice: "" }));
  }
  return <CreationCanvas key={selection.key} {...props} initialTemplate={selection.template} registry={registry} workspaceKey={String(selection.key)} resumeId={selection.draftId} initialNotice={selection.notice} designerName={designerName} onDesignerName={setDesignerName}
    designerAvatarUri={designerAvatarUri} onDesignerAvatarUri={setDesignerAvatarUri}
    onChoose={(template, draftId, notice = "") => setSelection(prior => ({ key: prior.key + 1, template, draftId, notice }))}
    localPreview={creationUsesLocalPreview(mobileApiConfiguration)} />;
}
function CreationCanvas({ onComplete, onOpenAccount, onOpenRealName, onConfirmedProduct, onActivityChange, localPreview, initialTemplate, openDraftsToken, registry, workspaceKey, resumeId, onChoose, initialNotice, designerName, onDesignerName, designerAvatarUri, onDesignerAvatarUri }: ScreenProps & {
  localPreview: boolean; registry: CreationWorkspaceRegistry; workspaceKey: string; resumeId?: string; initialNotice: string; designerName: string; onDesignerName: (value: string) => void; designerAvatarUri: string | null; onDesignerAvatarUri: (uri: string | null) => void; onChoose: (template: CreateTemplate, draftId?: string, notice?: string) => void;
}) {
  const screenActive = useScreenActivity();
  const session = useMobileSession();
  const boundary = resolveAiTaskSession(session);
  const shopTemplates = useShopTemplates(!localPreview, session.status === "authenticated" ? session.sessionBinding ?? undefined : undefined);
  const [chosenTemplate, setSelectedTemplate] = useState<CreateTemplate | undefined>(initialTemplate);
  const selectedTemplate = chosenTemplate ?? (localPreview ? createTemplates.find(template => template.id === "lava") ?? createTemplates[0]! : shopTemplates.items[0] ?? emptyShopTemplate);
  if (!localPreview && !chosenTemplate && selectedTemplate.productId) setSelectedTemplate(selectedTemplate);
  const templateReady = localPreview || !!selectedTemplate.productId;
  const workspace = registry.get(selectedTemplate, `${workspaceKey}:${selectedTemplate.id}`, resumeId);
  const materials = useCreativeMaterials(3);
  const designer = useDesignerSession(workspace, !localPreview && templateReady && boundary.status === "ready");
  const live = useAgentWorkspace(session.sessionBinding ?? "", "creative", undefined, { canvas: true, enabled: !localPreview && boundary.status === "ready",
    projectScoped: true, projectId: designer.workspaceProjectId, taskId: designer.workspaceTaskId,
    taskRevision: designer.workspaceRevision });
  const remainingCredits = useCreationCredits(registry.storage, screenActive && !localPreview && boundary.status === "ready", `${live.task?.id}:${live.task?.state}:${designer.session?.updatedAt}`);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const lastDraftsTokenRef = useRef(0);
  useEffect(() => {
    if (!screenActive || !openDraftsToken || openDraftsToken <= lastDraftsTokenRef.current) return;
    lastDraftsTokenRef.current = openDraftsToken;
    setDraftsOpen(true);
  }, [openDraftsToken, screenActive]);
  const [panel, setPanel] = useState<UtilityPanel>(null);
  const [attributesRequested, setAttributesRequested] = useState(false);
  const [localAttributes, setLocalAttributes] = useState<AttributeState>({});
  const attributes = localPreview ? localAttributes : designer.attributes;
  const setAttributes = localPreview ? setLocalAttributes : designer.setAttributes;
  const shouldLoadAttributes = !localPreview && Boolean(selectedTemplate.productId)
    && (panel === "attributes" || attributesRequested || Object.keys(attributes).length > 0);
  const productAttributesState = useProductAttributes(selectedTemplate.productId, shouldLoadAttributes);
  const selectedVariant = matchedProductVariant(productAttributesState.model, attributes);
  const lockedSpecLabel = selectedVariant?.name || physicalAttributeSummary(productAttributesState.model, attributes);
  const templateCoverUri = typeof selectedTemplate.image === "object" && selectedTemplate.image !== null && "uri" in selectedTemplate.image
    ? selectedTemplate.image.uri ?? null
    : null;
  const [lastCompletedTask, setLastCompletedTask] = useState<typeof live.task>(null);
  const views = useCreateViews(selectedTemplate, live.task?.state === "completed" ? live.task : lastCompletedTask, !localPreview, selectedVariant?.imageUrl);
  const result = useCanvasImage(live.client, live.task, views.assetId ?? live.task?.assets.find(asset => asset.kind === "design")?.id);
  if (result.preview && live.task?.state === "completed" && lastCompletedTask?.id !== live.task.id) setLastCompletedTask(live.task);
  // Keep the last authorized design visible during a revision. This second
  // private-image reader renews its own grant and drops pixels at expiry.
  const retained = useCanvasImage(live.client, lastCompletedTask, lastCompletedTask?.assets.find(asset => asset.id === views.assetId)?.id ?? lastCompletedTask?.assets.find(asset => asset.kind === "design")?.id);
  const visiblePreview = result.preview ?? retained.preview;
  const liveBusy = live.loading || live.busy || canvasPending(live.task) || designer.loading || designer.busy || !designer.error && (designer.session?.status === "queued" || designer.session?.status === "running" || designer.session?.generationIntent?.state === "pending");
  const keyboardVisible = useKeyboardVisible();
  // Android (build 24): the root avoidance left the prompt partly under the keyboard; this lifts it clear.
  const { ref: keyboardGapRef, onLayout: onKeyboardGapLayout, gap: keyboardGap } = useAndroidKeyboardGap();
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const reducedMotion = useReducedMotion();
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory>("recommended");
  const [avatarPanelOpen, setAvatarPanelOpen] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [localPrompt, setLocalPrompt] = useState("");
  const prompt = localPreview ? localPrompt : designer.draft;
  const setPrompt = localPreview ? setLocalPrompt : designer.setDraft;
  const [items, setItems] = useState<CreateConversationItem[]>([]);
  const [selectedConceptId, setSelectedConceptId] = useState("");
  const [livePick, setLivePick] = useState("");  // `${messageId}:${conceptId}` of the direction picked from a live offer.
  const [appliedItemId, setAppliedItemId] = useState("");
  const [appliedImage, setAppliedImage] = useState<number>();
  const referenceSelected = true;
  const [generating, setGenerating] = useState(false);
  useEffect(() => {
    onActivityChange?.(Boolean(liveBusy || generating));
    return () => { onActivityChange?.(false); };
  }, [generating, liveBusy, onActivityChange]);
  const [stageLabel, setStageLabel] = useState("交互演示：正在整理你的创作描述…");
  const [draftNotice, setDraftNotice] = useState(initialNotice);
  useEffect(() => { if (initialNotice) scheduleTimeout("notice", () => setDraftNotice(""), 1900); }, [initialNotice, scheduleTimeout]);
  const [referenceName, setReferenceName] = useState("");
  const [referenceError, setReferenceError] = useState(false);
  // Hold to talk appends to the draft (never submits), within the field's 240 characters.
  const voiceHold = useHoldToTalk(text => setPrompt((prompt.trim() ? `${prompt.trim()} ${text}` : text).slice(0, 240)));
  const defaultDesignerAvatar = require("../../../assets/ido-creation-logo.png");
  const designerAvatar = designerAvatarUri ? { uri: designerAvatarUri } : defaultDesignerAvatar;
  const [saveState, setSaveState] = useState<CreationSaveState>("idle");
  const saveOwner = useRef<object | null>(null);
  const savedAction = useRef<(() => void) | null>(null);
  if (!screenActive && saveState !== "idle") setSaveState("idle");
  useEffect(() => {
    if (!screenActive) { saveOwner.current = null; savedAction.current = null; }
    return () => { saveOwner.current = null; savedAction.current = null; };
  }, [screenActive]);
  const finishSaveAnimation = () => {
    const action = savedAction.current;
    savedAction.current = null; saveOwner.current = null; setSaveState("idle");
    if (screenActive) action?.();
  };
  // User, 2026-11-10: while the designer is only thinking or offering directions, progress shows in the conversation
  // alone; the canvas shows progress once a generation is actually sent (a picked direction or a confirmed change).
  const waitingForGeneration = !localPreview && boundary.status === "ready" && !designer.error && !live.error
    && (canvasPending(live.task) || designer.startingGeneration);
  const [readyImage, setReadyImage] = useState<string>();
  const imagePending = !result.error && (result.loading || !!result.preview && readyImage !== result.preview.dataUri);
  const canvasBusy = screenActive && (localPreview ? generating : waitingForGeneration || saveState === "saving" || imagePending);
  const saveReady = localPreview
    ? Boolean(appliedImage)
    : session.status === "authenticated"
      && boundary.status === "ready"
      && !canvasFailureHeld(live.task)
      && !liveBusy
      && live.task?.state === "completed"
      && Boolean(result.preview);
  const progressLabel = saveState === "saving" ? aiCopy.savingDesign : imagePending && !waitingForGeneration ? experience.imagePreparing : creationProgressLabel(designer, live.task, live.error, live.progress);
  const heroHeight = layoutPolicy.createHeroHeight;
  const [restCanvas, setRestCanvas] = useState({ width: viewport.width - 16, height: heroHeight });
  const [availableHeight, setAvailableHeight] = useState(viewport.height);
  const [composerHeight, setComposerHeight] = useState(112);
  const previewSize = keyboardVisible ? restCanvas : { width: viewport.width - 16, height: heroHeight };
  const quickStarts = useMemo(() => copy.quickPrompts, []);
  const canDismissComposer = keyboardVisible && panel === null && !avatarPanelOpen && !templatePickerOpen;
  const keyboardDismiss = useCreationKeyboardDismiss(canDismissComposer);

  const showNotice = (message: string) => {
    setDraftNotice(message);
    scheduleTimeout("notice", () => setDraftNotice(""), 1900);
  };

  const pickDesignerAvatar = async () => {
    try {
      const { pickAlbumFile } = await import("../../platform/media/materials/albumPicker.ts");
      const file = await pickAlbumFile(true);
      if (!file) return;
      onDesignerAvatarUri(file.uri);
      showNotice(overlayCopy.designer.avatarUpdated);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : overlayCopy.designer.avatarPickFailed);
    }
  };

  const handleEditDesignerAvatar = () => {
    if (designerAvatarUri) { setAvatarPanelOpen(true); return; }
    void pickDesignerAvatar();
  };

  const selectTemplate = (template: CreateTemplate) => {
    cancelTimeout("generation");
    void workspace.flush();
    onChoose(template);
  };

  const submitPrompt = (override?: string) => {
    const text = (override ?? prompt).trim();
    if (!text || generating) return;
    if (saveOwner.current) { showNotice(aiCopy.savingDesign); return; }
    if (!localPreview) {
        if (session.status !== "authenticated") { onOpenAccount(); return; }
        if (boundary.status !== "ready") { showNotice(boundary.body); return; }
        if (!templateReady) { setTemplatePickerOpen(true); return; }
        if (canvasFailureHeld(live.task)) { showNotice(aiCopy.failureHeld); live.refresh(); return; }
        live.dismissError();
        if (materials.busy) { showNotice("素材正在上传，请稍候"); return; }
        // Attached images go with this message only: cleared once the server admits the turn, kept for a retry otherwise.
        void designer.submit(live.terms?.creative.priceVersion, text, materials.items.map(item=>item.id), materials.clear);
      return;
    }
    const userItem: CreateConversationItem = { id: `user-${Date.now()}`, role: "user", content: text };
    setItems((current) => [...current, userItem]);
    setPrompt("");
    setGenerating(true);
    setStageLabel("交互演示：正在整理你提供的文字…");
    scheduleTimeout("generation", () => {
      const stamp = Date.now();
      setItems((current) => [
        ...current,
        { id: `brief-${stamp}`, role: "assistant", kind: "understanding", content: "演示结果：根据你提供的文字，我整理出真实场景、结构、配色和个人标识等设计线索。" },
        { id: `concepts-${stamp}`, role: "assistant", kind: "concepts", content: "基于你提供的描述，我先给出三个视觉概念方向。选一个最接近你的，我们再做视觉草案。", concepts: createConcepts },
      ]);
      setGenerating(false);
    }, 760);
  };

  const offered = localPreview ? null : offeredDirections(designer.session);
  const selectConcept = (concept: CreateConcept) => {
    if (!localPreview) {
      // A live offer: generate the picked direction (the server held generation for this pick).
      if (session.status !== "authenticated") { onOpenAccount(); return; }
      if (boundary.status !== "ready") { showNotice(boundary.body); return; }
      if (canvasFailureHeld(live.task)) { showNotice(aiCopy.failureHeld); live.refresh(); return; }
      if (!offered || !offered.concepts.some(item => item.id === concept.id)) return;
      setLivePick(`${offered.messageId}:${concept.id}`);
      live.dismissError();
      void designer.chooseConcept(live.terms?.creative.priceVersion, concept.id);
      return;
    }
    if (generating) return;
    const conceptIndex = Math.max(0, createConcepts.findIndex((item) => item.id === concept.id));
    setSelectedConceptId(concept.id);
    setItems((current) => [...current, { id: `choice-${Date.now()}`, role: "user", content: `我选择「${concept.title}」方向，请先做一版视觉草案。` }]);
    setGenerating(true);
    setStageLabel("交互演示：正在展示本地视觉样例…");
    scheduleTimeout("generation", () => {
      setItems((current) => [...current, {
        id: `candidate-${Date.now()}`,
        role: "assistant",
        kind: "candidate",
        content: "这是本地视觉样例，不是 Agent 生成结果，也不会写入真实任务。你仍可以体验引用、选择和应用流程。",
        image: candidateImages[conceptIndex] ?? candidateImages[0],
      }]);
      setGenerating(false);
    }, 900);
  };

  const applyCandidate = (item: Extract<CreateConversationItem, { kind: "candidate" }>) => {
    if (!localPreview) return;
    setAppliedItemId(item.id);
    setAppliedImage(item.image);
    showNotice("视觉草案已应用到产品");
  };

  const completeCreation = () => {
    if (!localPreview && session.status !== "authenticated") { onOpenAccount(); return; }
    if (!localPreview && canvasFailureHeld(live.task)) { showNotice(aiCopy.failureHeld); live.refresh(); return; }
    if (!localPreview) {
      if (boundary.status !== "ready") { showNotice(boundary.body); return; }
      if (saveOwner.current) return;
      if (liveBusy) { showNotice(aiCopy.saveAfterGeneration); return; }
      if (live.task?.state !== "completed") { showNotice(aiCopy.noGeneratedDesign); return; }
      if (!result.preview) { showNotice(aiCopy.imageError); result.retry(); return; }
      const owner = {}; saveOwner.current = owner; setSaveState("saving");
      void (async () => {
        let confirmed = false;
        try {
          const saved = await workspace.flush();
          if (saveOwner.current !== owner) return;
          if (!saved && workspace.hasContent()) { showNotice(aiCopy.draftSaveFailed); return; }
          await live.confirm(design => {
            if (saveOwner.current !== owner) return;
            confirmed = true;
            const confirmedVariant = matchedProductVariant(productAttributesState.model, workspace.controller.snapshot().session?.attributes ?? {});
            rememberConfirmedDesignVariant(session.sessionBinding, design.source.id, confirmedVariant?.id);
            savedAction.current = () => {
              const latest = workspace.controller.snapshot();
              const unsent = latest.draft.trim() || Object.keys({ ...latest.attributes, ...latest.session?.attributes }).some(key => latest.attributes[key] !== latest.session?.attributes[key]);
              if (!unsent) registry.confirm(workspace.id);
              if (onConfirmedProduct) { onConfirmedProduct(design); return; }
              if (unsent) { showNotice(aiCopy.designSaved); return; }
              onChoose(selectedTemplate, undefined, aiCopy.designSaved);
            };
            setSaveState("saved");
          });
          if (!confirmed && saveOwner.current === owner) showNotice(aiCopy.saveUnconfirmed);
        } catch { if (saveOwner.current === owner) showNotice(aiCopy.saveUnconfirmed); }
        finally { if (!confirmed && saveOwner.current === owner) { saveOwner.current = null; setSaveState("idle"); } }
      })(); return;
    }
    showNotice("演示完成，未保存作品");
    scheduleTimeout("complete", onComplete, 160);
  };

  const openDrafts = () => {
    if (localPreview) { showNotice(creationDraftCopy.login); return; }
    if (boundary.status !== "ready") { onOpenAccount(); return; }
    setDraftsOpen(true);
  };
  const stepView = (direction: number) => {
    if (views.count > 1 && !appliedImage) views.select(direction);
    else if (views.error) { views.retry(); showNotice(experience.viewsLoading); }
    else showNotice(views.loading ? experience.viewsLoading : experience.singleView);
  };
  const openDraft = (item: DesignerDraftItem) => {
    void workspace.flush();
    const template = registry.template(item.sessionId) ?? { ...item.template, category: "recommended" as const, source: item.storeName ?? "", sourceType: "", image: item.coverUrl ? { uri: item.coverUrl } : undefined };
    onChoose(template, item.sessionId);
  };

  return (
    <View {...keyboardDismiss.panHandlers} onAccessibilityEscape={keyboardDismiss.dismiss} ref={keyboardGapRef} collapsable={false} onLayout={onKeyboardGapLayout}
      style={[styles.screen, keyboardGap > 0 && { paddingBottom: keyboardGap }]}>
      {draftNotice ? <View accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.notice}>{draftNotice === aiCopy.designSaved ? <AppIcon color={colors.inverse} name="check" size={13} /> : null}<Text style={styles.noticeText}>{draftNotice}</Text></View> : null}
      <View onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)} style={styles.content}>
        <CreateCanvasPreview label={canvasCopy.canvasOnly} width={previewSize.width} height={previewSize.height} availableHeight={availableHeight}
          composerHeight={composerHeight} editing={keyboardVisible} style={styles.hero}>
          {visiblePreview ? <CanvasImage busy={canvasBusy} onReady={() => setReadyImage(visiblePreview.dataUri)} onError={result.preview ? result.onImageError : retained.onImageError} accessibilityLabel={aiCopy.design} source={{ uri: visiblePreview.dataUri }} />
            : localPreview ? <CanvasImage busy={canvasBusy} accessibilityLabel={selectedTemplate.title} source={appliedImage ?? views.source} />
            : views.source && typeof views.source === "object" && "uri" in views.source && views.source.uri
              ? <RemoteImage busy={canvasBusy} canvas usage="display" uri={views.source.uri} label={selectedTemplate.title} style={StyleSheet.absoluteFill} />
              : <Pressable accessibilityRole="button" onPress={() => setTemplatePickerOpen(true)} style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", padding: spacing.lg }]}><Text style={{ ...typography.body, color: colors.muted }}>{selectedTemplate.productId ? selectedTemplate.title : shopTemplates.loading ? shopTemplateCopy.loading : shopTemplates.error ?? shopTemplateCopy.selectFirst}</Text></Pressable>}
          {templateReady ? <CreateViewSwipe width={viewport.width} disabled={canvasBusy || keyboardVisible || toolsExpanded} count={appliedImage ? 1 : views.count} index={views.index} onStep={stepView} /> : null}
          <CanvasProgress active={canvasBusy} label={localPreview ? stageLabel : progressLabel} />

          <View style={[styles.heroTop, keyboardVisible && styles.controlsHidden]}>
            <CanvasActionButton label="切换模板" onPress={() => setTemplatePickerOpen(true)} icon="layers" />
            <CreationSaveButton label={localPreview ? "完成创作" : aiCopy.confirmDesign} ready={saveReady} state={saveState} onPress={completeCreation} onAnimationComplete={finishSaveAnimation} />
          </View>
          <View style={[styles.heroBottom, keyboardVisible && styles.controlsHidden]}>
            <View style={styles.heroBottomLeft}>
              <CanvasActionButton label="产品属性" onPress={() => { setAttributesRequested(true); setPanel("attributes"); }} icon="sliders" />
              {lockedSpecLabel ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`当前已选规格：${lockedSpecLabel}`} onPress={() => { setAttributesRequested(true); setPanel("attributes"); }}
                  style={({ pressed }) => [styles.specPill, pressed && styles.accountPressed]}>
                  <Text numberOfLines={1} style={styles.specPillText}>{lockedSpecLabel}</Text>
                </Pressable>
              ) : null}
              {appliedImage ? <RoundButton label="回到上一版" onPress={() => { setAppliedImage(undefined); setAppliedItemId(""); showNotice("已回到上一版"); }}>↶</RoundButton> : null}
            </View>
            {views.count > 1 && !appliedImage ? (
              <View style={styles.viewSwitcher} testID="create-view-switcher">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={experience.previousView}
                  disabled={canvasBusy}
                  hitSlop={8}
                  onPress={() => stepView(-1)}
                  style={({ pressed }) => [styles.viewStepButton, pressed && styles.accountPressed]}
                >
                  <AppIcon name="back" size={14} color={colors.ink} />
                </Pressable>
                <Text style={styles.viewCounterText}>{`${views.index + 1} / ${views.count}`}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={experience.nextView}
                  disabled={canvasBusy}
                  hitSlop={8}
                  onPress={() => stepView(1)}
                  style={({ pressed }) => [styles.viewStepButton, pressed && styles.accountPressed]}
                >
                  <AppIcon name="chevron-right" size={14} color={colors.ink} />
                </Pressable>
              </View>
            ) : null}
            <CanvasActionButton label={creationDraftCopy.open} onPress={openDrafts} icon="draft" />
          </View>
          {!keyboardVisible && !localPreview && boundary.status === "ready" ? <CanvasGenerationStatus loading={live.loading || designer.loading} busy={live.busy || designer.busy}
            awaitingNewTask={designer.busy || !designer.error && (designer.session?.status === "queued" || designer.session?.status === "running" || designer.session?.generationIntent?.state === "pending")}
            primaryErrorCanReload={!!designer.draftError || designer.error !== designerSessionCopy.inputReviewRequired}
            primaryError={designer.draftError ?? designer.error ?? live.error} error={result.error ?? null} task={live.task} uncertain={designer.uncertain} onTaskReload={live.refresh}
            onOpenRealName={onOpenRealName ?? onOpenAccount}
            onReload={designer.draftError || designer.error ? () => { void designer.refresh(); } : live.error ? live.refresh : result.error ? result.retry : () => { void designer.refresh(); live.refresh(); }} /> : null}
        </CreateCanvasPreview>

        <CreateConversation toolsExpanded={toolsExpanded} onToolsExpanded={setToolsExpanded}
          inputLocked={!!resumeId && designer.loading}
          composing={keyboardVisible}
          onComposerLayout={setComposerHeight}
          onPromptFocus={() => { setRestCanvas({width:viewport.width - 16,height:heroHeight}); setToolsExpanded(false); }}
          onRequestLogin={!localPreview && session.status !== "authenticated" ? onOpenAccount : undefined}
          localPreview={localPreview}
          serviceMessage={!templateReady ? shopTemplateCopy.selectFirst : boundary.status !== "ready" ? shopTemplateCopy.login : live.loading || designer.loading ? shopTemplateCopy.connecting : designer.error ?? live.error ?? shopTemplateCopy.ready}
          designerName={designerName}
          designerAvatar={designerAvatar}
          designerRole={selectedTemplate.productType.includes("服装") || selectedTemplate.productType.includes("滑雪") ? "服装设计师" : "产品设计师"}
          prompt={prompt}
          items={localPreview ? items : [
            ...(designer.session?.messages ?? []).map((item): CreateConversationItem => item.role === "user" ? { id: item.id, role: "user", content: item.content }
              : offered?.messageId === item.id ? { id: item.id, role: "assistant", kind: "concepts", content: item.content, concepts: offered.concepts }
              : { id: item.id, role: "assistant", kind: "text", content: item.content }),
            ...(designer.outgoingMessage ? [{ ...designer.outgoingMessage, role: "user" as const }] : []),
          ]}
          quickStarts={quickStarts}
          selectedConceptId={localPreview ? selectedConceptId : offered && livePick.startsWith(`${offered.messageId}:`) ? livePick.slice(offered.messageId.length + 1) : ""}
          appliedItemId={appliedItemId}
          referenceName={referenceName}
          attachments={<MaterialSelection controller={materials} composer/>}
          generating={localPreview ? generating : boundary.status === "ready" && !designer.error && !live.error && (designer.busy || designer.session?.status === "queued" || designer.session?.status === "running" || waitingForGeneration)}
          stageLabel={localPreview ? stageLabel : creationProgressLabel(designer, live.task, live.error, live.progress)}
          generationCredits={localPreview ? undefined : creationTaskCredits(live.task)}
          remainingCredits={remainingCredits}
          onEditDesigner={() => setPanel("designer")}
          onEditDesignerAvatar={handleEditDesignerAvatar}
          onDesignerAvatarError={() => { if (designerAvatarUri) onDesignerAvatarUri(null); }}
          onPromptChange={setPrompt}
          onSubmit={submitPrompt}
          onSelectConcept={selectConcept}
          onApply={applyCandidate}
          onReference={() => { if (session.status !== "authenticated") { onOpenAccount(); return; } void materials.album(true); }}
          onClearReference={() => setReferenceName("")}
          voiceHold={voiceHold}
          onIP={() => { if (session.status !== "authenticated") { onOpenAccount(); return; } void materials.open("ip"); }}
        />
        {toolsExpanded ? <Pressable accessibilityRole="button" accessibilityLabel={zhCN.createComposer.collapse} testID="create-dismiss-tools"
          onPress={() => setToolsExpanded(false)} style={[StyleSheet.absoluteFill, { bottom: composerHeight + spacing.xxs }]} /> : null}
        {canDismissComposer ? <Pressable accessibilityRole="button" accessibilityLabel={overlayCopy.dismissKeyboard}
          testID="create-dismiss-keyboard" onPress={keyboardDismiss.dismiss}
          style={[StyleSheet.absoluteFill, { bottom: composerHeight + spacing.xxs }]} /> : null}
      </View>

      <VoiceHoldOverlay hold={voiceHold} />

      <Modal animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setTemplatePickerOpen(false)} visible={screenActive && templatePickerOpen}>
        {localPreview ? <TemplatePicker activeCategory={templateCategory} selectedId={referenceSelected ? selectedTemplate.id : ""} onCategory={setTemplateCategory} onSelect={selectTemplate} onClose={() => setTemplatePickerOpen(false)} />
          : <ShopTemplatePicker onLogin={onOpenAccount} catalog={shopTemplates} selectedId={selectedTemplate.id} onSelect={selectTemplate} onClose={() => setTemplatePickerOpen(false)} />}
      </Modal>

      <Modal animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setDraftsOpen(false)} visible={screenActive && draftsOpen}>
        <CreationDraftPicker registry={registry} onSelect={openDraft} onClose={() => setDraftsOpen(false)} />
      </Modal>

      <Modal animationType={reducedMotion ? "none" : panel === "designer" ? "fade" : "slide"} onRequestClose={() => setPanel(null)} transparent visible={screenActive && panel !== null}>
        <KeyboardAvoidingView accessibilityViewIsModal behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.modalRoot, panel === "designer" && styles.centeredModalRoot]}>
          <Pressable accessibilityLabel="关闭创作面板" accessibilityRole="button" onPress={() => setPanel(null)} style={styles.scrim} />
          {panel === "attributes" ? selectedTemplate.productId && !localPreview
            ? <ProductAttributePanel
                key={selectedTemplate.productId}
                productId={selectedTemplate.productId}
                value={attributes}
                title={selectedTemplate.title}
                fallbackCoverUrl={templateCoverUri}
                preloaded={productAttributesState}
                onChange={next => {
                  setAttributes(next);
                  const nextVariant = matchedProductVariant(productAttributesState.model, next);
                  if (nextVariant && nextVariant.id !== selectedVariant?.id) {
                    showNotice(productAttributeCopy.variantSwitched(nextVariant.name));
                  }
                }}
                onClose={() => setPanel(null)}
              />
            : <AttributePanel value={attributes} title={selectedTemplate.title} onChange={(key, value) => setAttributes({ ...attributes, [key]: value })} onClose={() => setPanel(null)} /> : null}
          {panel === "reference" ? <ReferencePanel error={referenceError} onError={() => setReferenceError(true)} onRetry={() => setReferenceError(false)} onUse={(name) => { setReferenceName(name); setPanel(null); }} /> : null}
          {panel === "designer" ? <DesignerPanel name={designerName} onSave={onDesignerName} onClose={() => setPanel(null)} /> : null}
        </KeyboardAvoidingView>
      </Modal>

      <Modal animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setAvatarPanelOpen(false)} transparent visible={screenActive && avatarPanelOpen}>
        <View style={[styles.modalRoot, styles.centeredModalRoot]}>
          <Pressable accessibilityLabel="关闭创作面板" accessibilityRole="button" onPress={() => setAvatarPanelOpen(false)} style={styles.scrim} />
          <DesignerAvatarPanel
            avatar={designerAvatar}
            onPick={() => { setAvatarPanelOpen(false); void pickDesignerAvatar(); }}
            onReset={() => { onDesignerAvatarUri(null); setAvatarPanelOpen(false); showNotice(overlayCopy.designer.avatarRestored); }}
            onClose={() => setAvatarPanelOpen(false)}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flex: 1, paddingHorizontal: 8, paddingTop: spacing.xxs, paddingBottom: spacing.xxs },
  hero: { flexShrink: 0, overflow: "hidden", borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, backgroundColor: colors.softFill, padding: spacing.xs, justifyContent: "space-between" },
  controlsHidden: { display: "none" },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accountButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, justifyContent: "center", backgroundColor: colors.surface, borderRadius: radii.pill },
  accountText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  accountPressed: { opacity: 0.68 },
  heroBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  heroBottomLeft: { flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 1 },
  specPill: { maxWidth: 132, minHeight: 34, paddingHorizontal: 11, borderRadius: radii.pill, backgroundColor: colors.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, justifyContent: "center" },
  specPillText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  heroBottomLeftHidden: { display: "none" },
  heroBottomExpanded: { justifyContent: "flex-end" },
  viewSwitcher: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 6, borderRadius: radii.pill, backgroundColor: colors.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine },
  viewStepButton: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  viewCounterText: { ...typography.caption, color: colors.ink, fontWeight: "700", minWidth: 32, textAlign: "center" },
  centeredModalRoot: { justifyContent: "center", paddingHorizontal: 24 },
  generatingOverlay: { ...StyleSheet.absoluteFill, zIndex: 10, backgroundColor: "rgba(15,23,42,0.58)", alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  generatingOrb: { width: 68, height: 68, borderRadius: 34, borderWidth: 10, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" },
  generatingOrbText: { color: colors.inverse, fontSize: 24 },
  generatingTitle: { ...typography.heading, color: colors.inverse, textAlign: "center", marginTop: 13 },
  generatingBody: { ...typography.utility, color: colors.inverseMuted, textAlign: "center", marginTop: 5 },
  notice: { position: "absolute", top: 6, left: spacing.xl, right: spacing.xl, zIndex: 90, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.darkGlass, flexDirection: "row", gap: spacing.xs, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  noticeText: { ...typography.utility, color: colors.inverse, fontWeight: "900", textAlign: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
});
