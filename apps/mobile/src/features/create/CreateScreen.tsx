import { useCreativeMaterials } from "../materials/useCreativeMaterials.ts";
import { MaterialSelection } from "../materials/MaterialSelection.tsx";
import { ProductAttributePanel } from "./ProductAttributePanel.tsx";
import { CUSTOM_ATTRIBUTE_PREFIX, formatEffectiveUnitPrice, matchedProductVariant, physicalAttributeSummary, visibleBasicAttributes } from "./productAttributes.ts";
import { useProductAttributes } from "./useProductAttributes.ts";
import { rememberConfirmedDesignVariant } from "./confirmedDesignVariantMemory.ts";
import { CreationSaveButton, type CreationSaveState } from "./CreationSaveButton.tsx";
import { designerSessionCopy } from "../../shared/messages/designerSession.zh-CN.ts";
import { creationProgressLabel } from "../agents/generationProgress.ts";
import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { creationUsesLocalPreview, resolveAiTaskSession } from "./aiTaskPresentation.ts";
import { useAgentWorkspace, canvasPending, canvasFailureHeld } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { CanvasGenerationStatus } from "../agents/CanvasGenerationStatus.tsx";
import { aiCanvasCopy as aiCopy } from "../../shared/messages/aiCanvas.ts";
import { useDesignerSession } from "./useDesignerSession.ts";
import { offeredDirections } from "./designerDirections.ts";
import type { AgentTask, ConfirmedDesign } from "../../shared/ai/agentClient/index.ts";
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
import { useAndroidKeyboardGap, useKeyboardLift } from "../../shared/layout/useKeyboardHeight.ts";
import { KeyboardSyncView } from "../../shared/layout/KeyboardSyncView.tsx";
import { CreateCanvasPreview } from "./CreateCanvasPreview";
import { useCreationKeyboardDismiss } from "./useCreationKeyboardDismiss";
import { CanvasImage } from "../../shared/ui/CanvasImage.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useShopTemplates } from "./useShopTemplates.ts";
import { ShopTemplatePicker } from "./ShopTemplatePicker.tsx";
import { emptyShopTemplate, extractProductShortKind } from "./shopTemplates.ts";
import { shopTemplateCopy } from "../../shared/messages/shopTemplates.ts";
import {
  createConcepts,
  CreateConversation,
  type CreateConcept,
  type CreateConversationItem,
  type CreateSpecVault,
} from "./CreateConversation";
import { CreateFloatingComposer } from "./CreateFloatingComposer";
import type { ChatVersionEntry } from "./ChatVersionChip.tsx";
import { CreateConfirmSheet } from "./CreateConfirmSheet.tsx";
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
type ConfirmDestination = "order" | "display";

const COMPACT_PRODUCT_PATTERN = /戒指|耳饰|项链|手链|首饰|珠宝|耳机|手机壳|配件|挂件|钥匙扣|摆件|杯/u;

function resolveAdaptiveCreateHeroHeight(baseHeight: number, productType: string, isShortOrLarge = false): number {
  if (isShortOrLarge) return baseHeight;
  if (COMPACT_PRODUCT_PATTERN.test(productType)) {
    return Math.max(228, Math.round(baseHeight * 0.84));
  }
  return baseHeight;
}

type ScreenProps = { onComplete: () => void; onOpenAccount: () => void; onOpenRealName?: () => void; onConfirmedProduct?: (design: ConfirmedDesign) => void; onDisplay?: (design: ConfirmedDesign) => void; initialTemplate?: CreateTemplate; openDraftsToken?: number; onActivityChange?: (busy: boolean) => void };
export function CreateScreen(props: ScreenProps) {
  const session = useMobileSession();
  return <CreationWorkspace key={session.sessionBinding ?? "signed-out"} {...props} binding={session.sessionBinding ?? ""} />;
}
function CreationWorkspace({ binding, ...props }: ScreenProps & { binding: string }) {
  const focused = useContext(ScreenFocusContext);
  // The request belongs to the workspace, not the canvas remounted by picking a draft.
  const lastDraftsTokenRef = useRef(0);
  const [registry] = useState(() => createCreationWorkspaceRegistry(binding));
  const [selection, setSelection] = useState({ key: 0, template: props.initialTemplate, draftId: undefined as string | undefined, notice: "", promptSpecs: false, fromHeight: undefined as number | undefined });
  const templateKey = `${props.initialTemplate?.id ?? ""}:${props.initialTemplate?.productId ?? ""}`;
  const [incoming, setIncoming] = useState({ focused, templateKey });
  const [designerName, setDesignerName] = useState("AI 设计师");
  const [designerAvatarUri, setDesignerAvatarUri] = useState<string | null>(null);
  if (incoming.focused !== focused || incoming.templateKey !== templateKey) {
    setIncoming({ focused, templateKey });
    if (!focused || incoming.templateKey !== templateKey) setSelection(prior => ({ key: prior.key + 1, template: props.initialTemplate, draftId: undefined, notice: "", promptSpecs: false, fromHeight: undefined }));
  }
  return <CreationCanvas key={selection.key} {...props} lastDraftsTokenRef={lastDraftsTokenRef} initialTemplate={selection.template} initialHeroHeight={selection.fromHeight} promptSpecsOnLoad={selection.promptSpecs} registry={registry} workspaceKey={String(selection.key)} resumeId={selection.draftId} initialNotice={selection.notice} designerName={designerName} onDesignerName={setDesignerName}
    designerAvatarUri={designerAvatarUri} onDesignerAvatarUri={setDesignerAvatarUri}
    onChoose={(template, draftId, notice = "", promptSpecs = false, fromHeight?: number) => setSelection(prior => ({ key: prior.key + 1, template, draftId, notice, promptSpecs, fromHeight }))}
    localPreview={creationUsesLocalPreview(mobileApiConfiguration)} />;
}
function CreationCanvas({ onComplete, onOpenAccount, onOpenRealName, onConfirmedProduct, onDisplay, onActivityChange, localPreview, initialTemplate, initialHeroHeight, promptSpecsOnLoad, openDraftsToken, lastDraftsTokenRef, registry, workspaceKey, resumeId, onChoose, initialNotice, designerName, onDesignerName, designerAvatarUri, onDesignerAvatarUri }: ScreenProps & {
  lastDraftsTokenRef: { current: number }; localPreview: boolean; initialHeroHeight?: number; promptSpecsOnLoad: boolean; registry: CreationWorkspaceRegistry; workspaceKey: string; resumeId?: string; initialNotice: string; designerName: string; onDesignerName: (value: string) => void; designerAvatarUri: string | null; onDesignerAvatarUri: (uri: string | null) => void; onChoose: (template: CreateTemplate, draftId?: string, notice?: string, promptSpecs?: boolean, fromHeight?: number) => void;
}) {
  const screenFocused = useContext(ScreenFocusContext);
  const screenActive = useScreenActivity();
  const session = useMobileSession();
  const boundary = resolveAiTaskSession(session);
  const shopTemplates = useShopTemplates(!localPreview, session.status === "authenticated" ? session.sessionBinding ?? undefined : undefined);
  const [chosenTemplate, setSelectedTemplate] = useState<CreateTemplate | undefined>(
    () => initialTemplate ?? (!localPreview && shopTemplates.items[0]?.productId ? shopTemplates.items[0] : undefined),
  );
  const selectedTemplate = chosenTemplate ?? (localPreview ? createTemplates.find(template => template.id === "lava") ?? createTemplates[0]! : shopTemplates.items[0] ?? emptyShopTemplate);
  if (!localPreview && !chosenTemplate && selectedTemplate.productId) setSelectedTemplate(selectedTemplate);
  const templateReady = localPreview || !!selectedTemplate.productId;
  const workspace = registry.get(selectedTemplate, `${workspaceKey}:${selectedTemplate.id}`, resumeId);
  const materials = useCreativeMaterials(3);
  const designer = useDesignerSession(workspace, !localPreview && templateReady && boundary.status === "ready");
  const live = useAgentWorkspace(session.sessionBinding ?? "", "creative", undefined, { canvas: true, enabled: !localPreview && boundary.status === "ready",
    projectScoped: true, projectId: designer.workspaceProjectId, taskId: designer.workspaceTaskId,
    taskRevision: designer.workspaceRevision });
  const [draftsOpen, setDraftsOpen] = useState(false);
  useEffect(() => {
    if (!screenActive || !openDraftsToken || openDraftsToken <= lastDraftsTokenRef.current) return;
    lastDraftsTokenRef.current = openDraftsToken;
    setDraftsOpen(true);
  }, [lastDraftsTokenRef, openDraftsToken, screenActive]);
  const [panel, setPanel] = useState<UtilityPanel>(null);
  const [attributesRequested, setAttributesRequested] = useState(false);
  const [confirmSheetOpen, setConfirmSheetOpen] = useState(false);
  const [localAttributes, setLocalAttributes] = useState<AttributeState>({});
  const attributes = localPreview ? localAttributes : designer.attributes;
  const setAttributes = localPreview ? setLocalAttributes : designer.setAttributes;
  const shouldLoadAttributes = !localPreview && Boolean(selectedTemplate.productId)
    && (panel === "attributes" || attributesRequested || promptSpecsOnLoad || Object.keys(attributes).length > 0 || session.status === "authenticated");
  const productAttributesState = useProductAttributes(selectedTemplate.productId, shouldLoadAttributes);
  const selectedVariant = matchedProductVariant(productAttributesState.model, attributes);
  const defaultVariant = useMemo(() => {
    const records = productAttributesState.model?.variantRecords;
    if (!records?.length) return null;
    return records.find(item => item.salePaused !== true && item.stock > 0) ?? records[0]!;
  }, [productAttributesState.model]);
  const displayVariant = selectedVariant ?? defaultVariant;
  const specSummary = useMemo(() => {
    const model = productAttributesState.model;
    if (!model) return "";
    const visible = visibleBasicAttributes(model, attributes);
    const physical = physicalAttributeSummary(model, attributes) || displayVariant?.name || "";
    const customValues = (model.customGroups ?? [])
      .map(group => visible[group.key] || (group.options.length === 1 ? group.options[0] : ""))
      .filter(Boolean);
    return [...new Set([physical, ...customValues].filter(Boolean))].join(" · ");
  }, [attributes, displayVariant, productAttributesState.model]);
  const specPriceText = useMemo(() => {
    const model = productAttributesState.model;
    const basePrice = displayVariant && Number.isFinite(displayVariant.price) && displayVariant.price > 0
      ? displayVariant.price
      : model?.basePrice && Number.isFinite(model.basePrice) && model.basePrice > 0 ? model.basePrice : undefined;
    return basePrice !== undefined ? formatEffectiveUnitPrice(basePrice, model?.currency ?? "CNY", model?.customizationRules) : selectedTemplate.priceText;
  }, [displayVariant, productAttributesState.model, selectedTemplate.priceText]);
  const hasSelectableSpecs = Boolean(
    localPreview
    || (productAttributesState.model
      ? (productAttributesState.model.groups.length > 0 || (productAttributesState.model.customGroups?.length ?? 0) > 0)
      : Boolean(selectedTemplate.productId)),
  );
  // When user actively picks a template from the gallery, open the slide-up spec sheet once its rules finish loading.
  const [specPromptDone, setSpecPromptDone] = useState(false);
  if (promptSpecsOnLoad && !specPromptDone && screenActive && !localPreview && productAttributesState.model) {
    setSpecPromptDone(true);
    const hasChoices = productAttributesState.model.groups.length > 0
      || (productAttributesState.model.customGroups ?? []).some(group => group.options.length > 1);
    if (hasChoices) setPanel("attributes");
  }

  const templateCoverUri = typeof selectedTemplate.image === "object" && selectedTemplate.image !== null && "uri" in selectedTemplate.image
    ? selectedTemplate.image.uri ?? null
    : null;
  const [lastCompletedTask, setLastCompletedTask] = useState<typeof live.task>(null);
  const activeTask = live.task?.state === "completed" ? live.task : lastCompletedTask;
  const views = useCreateViews(selectedTemplate, activeTask, !localPreview, selectedVariant?.imageUrl);
  const result = useCanvasImage(live.client, live.task, views.assetId ?? live.task?.assets.find(asset => asset.kind === "design")?.id);
  if (result.preview && live.task?.state === "completed" && lastCompletedTask?.id !== live.task.id) setLastCompletedTask(live.task);
  // Keep the last authorized design visible during a revision. This second
  // private-image reader renews its own grant and drops pixels at expiry.
  const retained = useCanvasImage(live.client, lastCompletedTask, lastCompletedTask?.assets.find(asset => asset.id === views.assetId)?.id ?? lastCompletedTask?.assets.find(asset => asset.kind === "design")?.id);
  const visiblePreview = result.preview ?? retained.preview;
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const liveBusy = live.loading || live.busy || canvasPending(live.task) || designer.loading || designer.busy || !designer.error && (designer.session?.status === "queued" || designer.session?.status === "running" || designer.session?.generationIntent?.state === "pending");
  const keyboardVisible = useKeyboardVisible();
  // Android (build 24): the root avoidance left the prompt partly under the keyboard; this lifts it clear.
  const { ref: keyboardGapRef, onLayout: onKeyboardGapLayout, gap: keyboardGap } = useAndroidKeyboardGap();
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const heroHeight = resolveAdaptiveCreateHeroHeight(layoutPolicy.createHeroHeight, selectedTemplate.productType, layoutPolicy.isShortScreen || layoutPolicy.isLargeText);
  const reducedMotion = useReducedMotion();
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory>("recommended");
  const [avatarPanelOpen, setAvatarPanelOpen] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  // iOS: drive the floating composer on the native GPU thread in lockstep with UIKit's keyboard animation,
  // avoiding root KeyboardAvoidingView paddingBottom + Fabric LayoutAnimation lag.
  const useIosNativeLift = Platform.OS === "ios" && screenFocused && panel === null && !templatePickerOpen && !draftsOpen && !confirmSheetOpen;
  const { lift: iosKeyboardLift, inset: iosKeyboardInset, rootRef: iosLiftRootRef, onRootLayout: onIosLiftRootLayout, nativeSyncId: iosKeyboardSyncId } = useKeyboardLift(0, useIosNativeLift, 0);
  const { lift: designerKeyboardLift, rootRef: designerKeyboardRootRef, onRootLayout: onDesignerKeyboardRootLayout, nativeSyncId: designerKeyboardSyncId } = useKeyboardLift(Math.round(viewport.height * 0.22), screenActive && panel === "designer", 24);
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
  const [stageLabel, setStageLabel] = useState("正在整理你的创作描述…");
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
  if (!screenActive && confirmSheetOpen) setConfirmSheetOpen(false);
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
  const [restCanvas, setRestCanvas] = useState({ width: viewport.width, height: heroHeight });
  const [availableHeight, setAvailableHeight] = useState(viewport.height);
  const [composerHeight, setComposerHeight] = useState(64);
  const [composerHidden, setComposerHidden] = useState(false);
  const [composerAnim] = useState(() => new Animated.Value(1));
  const [specDismissSignal, setSpecDismissSignal] = useState(0);
  const previewSize = keyboardVisible ? restCanvas : { width: viewport.width, height: heroHeight };
  const quickStarts = useMemo(() => copy.quickPrompts, []);
  const canDismissComposer = keyboardVisible && panel === null && !avatarPanelOpen && !templatePickerOpen && !confirmSheetOpen;
  const keyboardDismiss = useCreationKeyboardDismiss(canDismissComposer);

  useEffect(() => {
    const visible = !composerHidden || keyboardVisible || toolsExpanded;
    if (reducedMotion) {
      composerAnim.setValue(visible ? 1 : 0);
      return;
    }
    Animated.timing(composerAnim, {
      toValue: visible ? 1 : 0,
      duration: visible ? 220 : 180,
      useNativeDriver: true,
    }).start();
  }, [composerAnim, composerHidden, keyboardVisible, reducedMotion, toolsExpanded]);

  // Scheme 1: Collect completed creative versions in chronological order (v1, v2...) for inline chat thumbnails.
  const versionEntries = useMemo((): readonly ChatVersionEntry[] => {
    if (localPreview) return [];
    const byId = new Map<string, AgentTask>();
    for (const item of live.history) {
      if (item.projectId === designer.workspaceProjectId && item.agent === "creative" && item.state === "completed" && item.assets.some(asset => asset.kind === "design")) {
        byId.set(item.id, item);
      }
    }
    for (const candidate of [lastCompletedTask, live.task]) {
      if (candidate && candidate.agent === "creative" && candidate.state === "completed" && candidate.assets.some(asset => asset.kind === "design")) {
        byId.set(candidate.id, candidate);
      }
    }
    const ordered = [...byId.values()].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
    const currentId = activeTask?.id ?? "";
    return ordered.map((task, idx) => ({
      id: task.id,
      label: `v${idx + 1}`,
      viewCount: Math.max(1, task.assets.filter(asset => asset.kind === "design").length),
      active: task.id === currentId,
      task,
    }));
  }, [activeTask?.id, designer.workspaceProjectId, lastCompletedTask, live.history, live.task, localPreview]);

  const activeVersionLabel = useMemo(() => {
    if (versionEntries.length <= 1) return undefined;
    return versionEntries.find(entry => entry.active)?.label;
  }, [versionEntries]);

  const showNotice = (message: string) => {
    if (!message) return;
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
    setTemplatePickerOpen(false);
    onChoose(template, undefined, "", true, heroHeight);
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
      void designer.submit(live.terms?.creative.priceVersion, text, materials.items.map(item => item.id), materials.clear);
      return;
    }
    const userItem: CreateConversationItem = { id: `user-${Date.now()}`, role: "user", content: text };
    setItems((current) => [...current, userItem]);
    setPrompt("");
    setGenerating(true);
    setStageLabel("正在整理你的创作描述…");
    scheduleTimeout("generation", () => {
      const stamp = Date.now();
      setItems((current) => [
        ...current,
        { id: `concepts-${stamp}`, role: "assistant", kind: "concepts", content: "先为你整理三个设计方向，选一个开始生成。", concepts: createConcepts },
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
    setItems((current) => [...current, { id: `choice-${Date.now()}`, role: "user", content: `选择「${concept.title}」` }]);
    setGenerating(true);
    setStageLabel("正在呈现效果…");
    scheduleTimeout("generation", () => {
      setItems((current) => [...current, {
        id: `candidate-${Date.now()}`,
        role: "assistant",
        kind: "candidate",
        content: "已生成本地样例。",
        image: candidateImages[conceptIndex] ?? candidateImages[0],
      }]);
      setGenerating(false);
    }, 900);
  };

  const applyCandidate = (item: Extract<CreateConversationItem, { kind: "candidate" }>) => {
    if (!localPreview) return;
    setAppliedItemId(item.id);
    setAppliedImage(item.image);
  };

  const completeCreation = (destination: ConfirmDestination = "order") => {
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
            // Older generations do not carry the current draft's SKU. Never preselect a newer SKU for them.
            const confirmedVariant = design.source.id === designer.workspaceTaskId
              ? matchedProductVariant(productAttributesState.model, workspace.controller.snapshot().session?.attributes ?? {})
              : undefined;
            rememberConfirmedDesignVariant(session.sessionBinding, design.source.id, confirmedVariant?.id);
            savedAction.current = () => {
              setConfirmSheetOpen(false);
              const latest = workspace.controller.snapshot();
              const unsent = latest.draft.trim() || Object.keys({ ...latest.attributes, ...latest.session?.attributes }).some(key => latest.attributes[key] !== latest.session?.attributes[key]);
              if (!unsent) registry.confirm(workspace.id);
              if (destination === "display" && onDisplay) { onDisplay(design); return; }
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
    scheduleTimeout("complete", onComplete, 160);
  };

  const handleConfirmPress = () => {
    if (!localPreview && onConfirmedProduct && onDisplay && saveReady) {
      setConfirmSheetOpen(true);
      return;
    }
    completeCreation("order");
  };

  const templateSlideRef = useRef<FlatList<string>>(null);
  const openDrafts = () => {
    if (localPreview) { showNotice(creationDraftCopy.login); return; }
    if (boundary.status !== "ready") { onOpenAccount(); return; }
    setDraftsOpen(true);
  };
  const compareBaseUri = selectedVariant?.imageUrl ?? templateCoverUri;
  const showComparedBase = comparingOriginal && Boolean(visiblePreview) && Boolean(compareBaseUri);
  const templateViewUrls = views.urls ?? [];
  const useNativeTemplatePager = !showComparedBase && !visiblePreview && !localPreview && templateViewUrls.length > 1;
  const slideWidth = Math.max(1, previewSize.width);
  const stepView = (direction: number) => {
    if (views.count > 1 && !appliedImage) {
      const next = (views.index + direction + views.count) % views.count;
      if (views.selectIndex) views.selectIndex(next);
      else views.select(direction);
      if (useNativeTemplatePager) {
        try { templateSlideRef.current?.scrollToIndex({ index: next, animated: !reducedMotion }); } catch { /* noop */ }
      }
    } else if (views.error) { views.retry(); showNotice(experience.viewsLoading); }
  };
  const openDraft = (item: DesignerDraftItem) => {
    void workspace.flush();
    const template = registry.template(item.sessionId) ?? { ...item.template, category: "recommended" as const, source: item.storeName ?? "", sourceType: "", image: item.coverUrl ? { uri: item.coverUrl } : undefined };
    onChoose(template, item.sessionId, "", false, heroHeight);
  };

  const handleSelectVersion = (task: AgentTask) => {
    if (liveBusy || saveOwner.current || task.id === live.task?.id || task.projectId !== designer.workspaceProjectId) return;
    setComparingOriginal(false);
    live.openTask(task);
  };

  // Map completed versions cleanly to assistant turns (Scheme 1); any unmapped versions sit cleanly at the tail.
  const { conversationItems, extraVersions } = useMemo(() => {
    if (localPreview) return { conversationItems: items, extraVersions: [] as readonly ChatVersionEntry[] };
    const rawMessages = designer.session?.messages ?? [];
    const baseItems: CreateConversationItem[] = [
      ...rawMessages.map((item): CreateConversationItem => item.role === "user"
        ? { id: item.id, role: "user", content: item.content }
        : offered?.messageId === item.id
          ? { id: item.id, role: "assistant", kind: "concepts", content: item.content, concepts: offered.concepts }
          : { id: item.id, role: "assistant", kind: "text", content: item.content }),
      ...(designer.outgoingMessage ? [{ ...designer.outgoingMessage, role: "user" as const }] : []),
    ];
    if (versionEntries.length === 0) return { conversationItems: baseItems, extraVersions: [] as readonly ChatVersionEntry[] };

    const assistantIndices = baseItems.reduce<number[]>((acc, item, index) => {
      if (item.role === "assistant") acc.push(index);
      return acc;
    }, []);
    if (assistantIndices.length === 0) return { conversationItems: baseItems, extraVersions: versionEntries };

    const attached = new Map<number, ChatVersionEntry[]>();
    const pushAt = (idx: number, entry: ChatVersionEntry) => {
      const list = attached.get(idx) ?? [];
      list.push(entry);
      attached.set(idx, list);
    };
    const startOffset = Math.max(0, assistantIndices.length - versionEntries.length);
    versionEntries.forEach((entry, vIdx) => {
      const targetSlot = assistantIndices[Math.min(startOffset + vIdx, assistantIndices.length - 1)]!;
      pushAt(targetSlot, entry);
    });

    const enriched = baseItems.map((item, idx) => {
      const attachedList = attached.get(idx);
      if (!attachedList || item.role !== "assistant") return item;
      return { ...item, versions: attachedList };
    });
    return { conversationItems: enriched, extraVersions: [] as readonly ChatVersionEntry[] };
  }, [designer.outgoingMessage, designer.session?.messages, items, localPreview, offered, versionEntries]);

  const specVault: CreateSpecVault = useMemo(() => {
    const resolvedSummary = specSummary || Object.entries(attributes)
      .filter(([key, val]) => Boolean(val) && !key.startsWith(CUSTOM_ATTRIBUTE_PREFIX))
      .map(([, val]) => val)
      .join(" · ");
    const chips = [...new Set(
      resolvedSummary
        .split(/\s*[·/｜]\s*/u)
        .map(part => part.trim())
        .filter(Boolean),
    )].slice(0, 4);
    return {
      productKind: extractProductShortKind(selectedTemplate.title, selectedTemplate.productType),
      title: selectedTemplate.title,
      summary: resolvedSummary,
      chips,
      priceText: specPriceText,
      hasSpecs: hasSelectableSpecs,
      onOpenSheet: () => { setAttributesRequested(true); setPanel("attributes"); },
    };
  }, [attributes, hasSelectableSpecs, selectedTemplate.productType, selectedTemplate.title, specPriceText, specSummary]);

  return (
    <View {...keyboardDismiss.panHandlers} onAccessibilityEscape={keyboardDismiss.dismiss} ref={keyboardGapRef} collapsable={false} onLayout={onKeyboardGapLayout}
      style={[styles.screen, keyboardGap > 0 && { paddingBottom: keyboardGap }]}>
      {draftNotice ? <View accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.notice}>{draftNotice === aiCopy.designSaved ? <AppIcon color={colors.inverse} name="check" size={13} /> : null}<Text style={styles.noticeText}>{draftNotice}</Text></View> : null}
      <View
        ref={iosLiftRootRef}
        collapsable={false}
        onLayout={event => { setAvailableHeight(event.nativeEvent.layout.height); onIosLiftRootLayout(event); }}
        style={styles.content}
      >
        <CreateCanvasPreview label={canvasCopy.canvasOnly} width={previewSize.width} height={previewSize.height} initialHeight={initialHeroHeight} availableHeight={availableHeight}
          composerHeight={composerHeight} editing={keyboardVisible} onTouchStart={() => setSpecDismissSignal(n => n + 1)} style={styles.hero}>
          {useNativeTemplatePager ? (
            <FlatList<string>
              ref={templateSlideRef}
              testID="create-view-pager"
              key={`${selectedTemplate.id}:${templateViewUrls.join("|")}`}
              data={templateViewUrls}
              horizontal
              pagingEnabled
              bounces={false}
              scrollEnabled={!canvasBusy && !keyboardVisible && !toolsExpanded}
              showsHorizontalScrollIndicator={false}
              keyExtractor={(uri, idx) => `${uri}:${idx}`}
              getItemLayout={(_, idx) => ({ length: slideWidth, offset: slideWidth * idx, index: idx })}
              onMomentumScrollEnd={event => {
                const next = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
                views.selectIndex?.(next);
              }}
              style={StyleSheet.absoluteFill}
              renderItem={({ item, index: idx }) => (
                <View style={{ width: slideWidth, height: previewSize.height }}>
                  <RemoteImage
                    busy={canvasBusy}
                    canvas
                    usage="display"
                    uri={item}
                    label={idx === 0 ? selectedTemplate.title : `${selectedTemplate.title} 视角 ${idx + 1}`}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
              )}
            />
          ) : (
            <View style={[StyleSheet.absoluteFill, dragOffset !== 0 && { transform: [{ translateX: dragOffset }] }]}>
              {showComparedBase && compareBaseUri ? (
                <RemoteImage busy={false} canvas usage="display" uri={compareBaseUri} label={selectedTemplate.title} style={StyleSheet.absoluteFill} />
              ) : visiblePreview ? (
                <CanvasImage busy={canvasBusy} onReady={() => setReadyImage(visiblePreview.dataUri)} onError={result.preview ? result.onImageError : retained.onImageError} accessibilityLabel={aiCopy.design} source={{ uri: visiblePreview.dataUri }} />
              ) : localPreview ? (
                <CanvasImage busy={canvasBusy} accessibilityLabel={selectedTemplate.title} source={appliedImage ?? views.source} />
              ) : views.source && typeof views.source === "object" && "uri" in views.source && views.source.uri ? (
                <RemoteImage busy={canvasBusy} canvas usage="display" uri={views.source.uri} label={selectedTemplate.title} style={StyleSheet.absoluteFill} />
              ) : (
                <Pressable accessibilityRole="button" onPress={() => setTemplatePickerOpen(true)} style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", padding: spacing.lg }]}>
                  <Text style={{ ...typography.body, color: colors.muted }}>{selectedTemplate.productId ? selectedTemplate.title : shopTemplates.loading ? shopTemplateCopy.loading : shopTemplates.error ?? shopTemplateCopy.selectFirst}</Text>
                </Pressable>
              )}
            </View>
          )}

          {templateReady && !useNativeTemplatePager ? (
            <CreateViewSwipe
              width={viewport.width}
              disabled={canvasBusy || keyboardVisible || toolsExpanded}
              count={appliedImage ? 1 : views.count}
              index={views.index}
              onStep={stepView}
              onDragOffset={setDragOffset}
              compareEnabled={Boolean(visiblePreview && compareBaseUri && !canvasBusy)}
              onCompareChange={setComparingOriginal}
            />
          ) : null}

          {showComparedBase ? (
            <View pointerEvents="none" style={styles.compareBadge}>
              <Text style={styles.compareBadgeText}>原底胚</Text>
            </View>
          ) : null}

          <CanvasProgress active={canvasBusy} label={localPreview ? stageLabel : progressLabel} />

          {/* Clean top corners: left bare template icon ONLY; right confirm pill ONLY when generated! */}
          <View pointerEvents="box-none" style={styles.heroTop}>
            <CanvasActionButton label="切换模板" onPress={() => setTemplatePickerOpen(true)} icon="layers" />
            <CreationSaveButton hideWhenIdle pillLabel="确认" label={localPreview ? "完成创作" : aiCopy.confirmDesign} ready={saveReady} state={saveState} onPress={handleConfirmPress} onAnimationComplete={finishSaveAnimation} />
          </View>

          {/* Clean bottom row: left empty, center multi-angle dots ONLY when >1 view, right bare draft icon */}
          <View pointerEvents="box-none" style={styles.heroBottom}>
            <View pointerEvents="none" style={styles.cornerSpacer} />
            {views.count > 1 && !appliedImage ? (
              <Pressable
                testID="create-view-switcher"
                accessibilityRole="button"
                accessibilityLabel={experience.viewPosition(views.index, views.count)}
                accessibilityHint={experience.viewHint}
                disabled={canvasBusy}
                hitSlop={10}
                onPress={() => stepView(1)}
                style={({ pressed }) => [styles.dotsHit, pressed && styles.accountPressed]}
              >
                {Array.from({ length: views.count }).map((_, dotIdx) => (
                  <View key={dotIdx} style={[styles.dot, dotIdx === views.index && styles.dotActive]} />
                ))}
              </Pressable>
            ) : <View pointerEvents="none" style={styles.cornerSpacer} />}
            <CanvasActionButton label={creationDraftCopy.open} onPress={openDrafts} icon="draft" />
          </View>

          {!keyboardVisible && !localPreview && boundary.status === "ready" ? <CanvasGenerationStatus loading={live.loading || designer.loading} busy={live.busy || designer.busy}
            awaitingNewTask={designer.busy || !designer.error && (designer.session?.status === "queued" || designer.session?.status === "running" || designer.session?.generationIntent?.state === "pending")}
            primaryErrorCanReload={!!designer.draftError || designer.error !== designerSessionCopy.inputReviewRequired}
            primaryError={designer.draftError ?? designer.error ?? live.error} error={result.error ?? live.historyError ?? null} task={live.task} uncertain={designer.uncertain} onTaskReload={live.refresh}
            onOpenRealName={onOpenRealName ?? onOpenAccount}
            onReload={designer.draftError || designer.error ? () => { void designer.refresh(); } : live.error ? live.refresh : result.error ? result.retry : live.historyError ? live.refresh : () => { void designer.refresh(); live.refresh(); }} /> : null}
        </CreateCanvasPreview>

        <CreateConversation toolsExpanded={toolsExpanded} onToolsExpanded={setToolsExpanded}
          inputLocked={!!resumeId && designer.loading}
          composing={keyboardVisible}
          renderComposerExternally
          onComposerHiddenChange={setComposerHidden}
          specDismissSignal={specDismissSignal}
          onComposerLayout={setComposerHeight}
          onPromptFocus={() => { setRestCanvas(current => (current.width === viewport.width && current.height === heroHeight ? current : { width: viewport.width, height: heroHeight })); setToolsExpanded(false); }}
          onRequestLogin={!localPreview && session.status !== "authenticated" ? onOpenAccount : undefined}
          localPreview={localPreview}
          serviceMessage={!templateReady ? shopTemplateCopy.selectFirst : boundary.status !== "ready" ? shopTemplateCopy.login : live.loading || designer.loading ? shopTemplateCopy.connecting : designer.error ?? live.error ?? shopTemplateCopy.ready}
          designerName={designerName}
          designerAvatar={designerAvatar}
          designerRole={selectedTemplate.productType.includes("服装") || selectedTemplate.productType.includes("滑雪") ? "服装设计师" : "产品设计师"}
          prompt={prompt}
          items={conversationItems}
          quickStarts={quickStarts}
          selectedConceptId={localPreview ? selectedConceptId : offered && livePick.startsWith(`${offered.messageId}:`) ? livePick.slice(offered.messageId.length + 1) : ""}
          appliedItemId={appliedItemId}
          referenceName={referenceName}
          attachments={<MaterialSelection controller={materials} composer />}
          generating={localPreview ? generating : boundary.status === "ready" && !designer.error && !live.error && (designer.busy || designer.session?.status === "queued" || designer.session?.status === "running" || waitingForGeneration)}
          stageLabel={localPreview ? stageLabel : creationProgressLabel(designer, live.task, live.error, live.progress)}
          specVault={specVault}
          versionClient={live.client}
          extraVersions={extraVersions}
          onSelectVersion={handleSelectVersion}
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
          style={[StyleSheet.absoluteFill, { bottom: composerHeight + (useIosNativeLift ? iosKeyboardInset : 0) + spacing.xxs }]} /> : null}
        <CreateFloatingComposer
          composerAnim={composerAnim}
          hidden={composerHidden && !keyboardVisible && !toolsExpanded}
          composing={keyboardVisible}
          iosKeyboardLift={useIosNativeLift ? iosKeyboardLift : undefined}
          iosKeyboardSyncId={useIosNativeLift ? iosKeyboardSyncId : null}
          toolsExpanded={toolsExpanded}
          onToolsExpanded={setToolsExpanded}
          inputLocked={!!resumeId && designer.loading}
          prompt={prompt}
          referenceName={referenceName}
          attachments={<MaterialSelection controller={materials} composer />}
          generating={localPreview ? generating : boundary.status === "ready" && !designer.error && !live.error && (designer.busy || designer.session?.status === "queued" || designer.session?.status === "running" || waitingForGeneration)}
          onLayout={setComposerHeight}
          onFocus={() => { setRestCanvas(current => (current.width === viewport.width && current.height === heroHeight ? current : { width: viewport.width, height: heroHeight })); setToolsExpanded(false); }}
          onRequestLogin={!localPreview && session.status !== "authenticated" ? onOpenAccount : undefined}
          onChange={setPrompt}
          onSubmit={() => submitPrompt()}
          onReference={() => { if (session.status !== "authenticated") { onOpenAccount(); return; } void materials.album(true); }}
          voiceHold={voiceHold}
          onIP={() => { if (session.status !== "authenticated") { onOpenAccount(); return; } void materials.open("ip"); }}
          onClearReference={() => setReferenceName("")}
        />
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
        <KeyboardAvoidingView accessibilityViewIsModal enabled={false} behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalRoot}>
          <View ref={designerKeyboardRootRef} collapsable={false} onLayout={onDesignerKeyboardRootLayout} style={[styles.modalRoot, panel === "designer" && styles.centeredModalRoot]}>
          <Pressable accessibilityLabel="关闭创作面板" accessibilityRole="button" onPress={() => setPanel(null)} style={styles.scrim} />
          {panel === "attributes" ? selectedTemplate.productId && !localPreview
            ? <ProductAttributePanel
                key={selectedTemplate.productId}
                productId={selectedTemplate.productId}
                value={attributes}
                title={selectedTemplate.title}
                fallbackCoverUrl={templateCoverUri}
                preloaded={productAttributesState}
                onChange={next => { setAttributes(next); }}
                onClose={() => setPanel(null)}
              />
            : <AttributePanel value={attributes} title={selectedTemplate.title} onChange={(key, value) => setAttributes({ ...attributes, [key]: value })} onClose={() => setPanel(null)} /> : null}
          {panel === "reference" ? <ReferencePanel error={referenceError} onError={() => setReferenceError(true)} onRetry={() => setReferenceError(false)} onUse={(name) => { setReferenceName(name); setPanel(null); }} /> : null}
          {panel === "designer" ? <KeyboardSyncView nativeSyncId={designerKeyboardSyncId} lift={designerKeyboardLift} style={styles.designerLiftWrap}><DesignerPanel name={designerName} onSave={onDesignerName} onClose={() => setPanel(null)} /></KeyboardSyncView> : null}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => { if (saveState === "idle") setConfirmSheetOpen(false); }} transparent visible={screenActive && confirmSheetOpen}>
        <View accessibilityViewIsModal style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭确认方案" accessibilityRole="button" onPress={() => { if (saveState === "idle") setConfirmSheetOpen(false); }} style={styles.scrim} />
          <CreateConfirmSheet
            title={selectedTemplate.title}
            specSummary={live.task?.id === designer.workspaceTaskId ? specSummary : undefined}
            priceText={live.task?.id === designer.workspaceTaskId ? specPriceText : selectedTemplate.priceText}
            versionLabel={activeVersionLabel}
            previewUri={visiblePreview?.dataUri}
            saving={saveState === "saving"}
            canDisplay={Boolean(onDisplay)}
            onDisplay={() => completeCreation("display")}
            onOrder={() => completeCreation("order")}
            onClose={() => { if (saveState === "idle") setConfirmSheetOpen(false); }}
          />
        </View>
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
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { flex: 1, overflow: "hidden" },
  hero: { flexShrink: 0, overflow: "hidden", backgroundColor: "#F2F2F4", paddingHorizontal: 10, paddingTop: 6, paddingBottom: 4, justifyContent: "space-between" },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", zIndex: 5 },
  heroBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", zIndex: 5 },
  cornerSpacer: { width: touchTargets.minimum, height: touchTargets.minimum },
  dotsHit: { minHeight: 34, minWidth: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(17,17,17,0.22)" },
  dotActive: { width: 16, backgroundColor: colors.ink },
  compareBadge: {
    position: "absolute",
    top: 14,
    alignSelf: "center",
    zIndex: 8,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: colors.darkGlass,
  },
  compareBadgeText: { fontSize: 11, lineHeight: 15, color: colors.inverse, fontWeight: "600" },
  accountPressed: { opacity: 0.68 },
  centeredModalRoot: { justifyContent: "center", paddingHorizontal: 24 },
  designerLiftWrap: { width: "100%" },
  notice: { position: "absolute", top: 6, left: spacing.xl, right: spacing.xl, zIndex: 90, minHeight: touchTargets.minimum, borderRadius: 10, backgroundColor: colors.darkGlass, flexDirection: "row", gap: spacing.xs, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  noticeText: { ...typography.utility, color: colors.inverse, fontWeight: "900", textAlign: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
});
