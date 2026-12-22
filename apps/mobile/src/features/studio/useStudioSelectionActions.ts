import { useLayoutEffect, useRef } from "react";
import { Alert } from "react-native";
import type { AgentTask, SystemModel, TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { assessTryOnSelection, conflictingTryOnItems } from "./tryOnSelection.ts";
import { slotDisplayLabel, type StudioSelectionSnapshot } from "./studioSelectionUndo.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { useStudioScene } from "./useStudioScene.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import { useDisplayRecommendation } from "./useDisplayRecommendation.ts";

/** Coordinates the first item, 1-step Rhythm A replacements/switches with undo; never dispatches generation. */
export function useStudioSelectionActions(options: {
  client: AgentWorkspaceClient | null;
  active: boolean;
  locked: boolean;
  tryOn: ReturnType<typeof useStudioTryOn>;
  sceneState: ReturnType<typeof useStudioScene>;
  sceneOnly: boolean;
  modelId: string | null;
  models: readonly SystemModel[];
  flash: (message: string) => void;
  flashUndo?: (message: string, snapshot: StudioSelectionSnapshot) => void;
  captureSnapshot?: () => StudioSelectionSnapshot;
  onItemSelected?: () => void;
  onStageSwitched?: () => void;
  onWorkApplied?: () => void;
  dismiss: () => void;
  openSelected: () => void;
  openPicker: () => void;
}) {
  const { tryOn, sceneState, sceneOnly, modelId, models, flash, dismiss, openPicker } = options;
  const recommendation = useDisplayRecommendation(options.client, options.active);
  const pendingSelectionAttempt = useRef(false);
  const manualModelChoice = useRef(false);
  const locked = useRef(options.locked);
  const selectedWork = useRef(tryOn.workId);
  const currentModel = useRef(modelId);
  const currentModels = useRef(models);
  const latestCallbacks = useRef(options);
  useLayoutEffect(() => {
    locked.current = options.locked;
    selectedWork.current = tryOn.workId;
    currentModel.current = modelId;
    currentModels.current = models;
    latestCallbacks.current = options;
  });

  const notifyUndo = (message: string, snapshot?: StudioSelectionSnapshot) => {
    if (snapshot && latestCallbacks.current.flashUndo) latestCallbacks.current.flashUndo(message, snapshot);
    else flash(message);
  };

  const selectItem = (item: TryOnSourceItem, switchSnapshot?: StudioSelectionSnapshot) => {
    if (recommendation.busy()) { pendingSelectionAttempt.current = true; flash(copy.profileLoading); return; }
    const result = assessTryOnSelection(tryOn.catalog.getSelectedItems(), item);
    if (result === "unavailable") {
      flash(item.unavailableReason === "AI_TRY_ON_VARIANT_REQUIRED" ? copy.variantRequired
        : item.unavailableReason === "AI_TRY_ON_IMAGE_UNAVAILABLE" ? copy.catalogImageUnavailable
          : item.unavailableReason === "AI_TRY_ON_SOURCE_UNAVAILABLE" ? copy.sourceUnavailable : copy.displayUnavailable);
      return;
    }
    if (result === "limit") { flash(copy.displayLimit); return; }

    // Switching from a single work to a try-on garment in 1 step with undo.
    if ((tryOn.singleWork || selectedWork.current) && result !== "remove") {
      const previous = selectedWork.current;
      const version = tryOn.catalog.selectionVersion();
      if (!previous) { flash(copy.replaceStale); return; }
      if (currentModel.current === null && !currentModels.current[0]) { flash(copy.noModels); openPicker(); return; }
      const snapshot = switchSnapshot ?? latestCallbacks.current.captureSnapshot?.();
      if (!tryOn.replaceWorkWithItem(item, previous, version)) { flash(copy.replaceStale); return; }
      selectedWork.current = null;
      sceneState.clear();
      if (currentModel.current === null) tryOn.selectModel(currentModels.current[0]!.id);
      latestCallbacks.current.onItemSelected?.();
      notifyUndo(copy.switchedToWearable, snapshot);
      return;
    }

    // Same-slot garment replacement: silent 1-step swap with undo.
    if (result === "conflict") {
      const conflicts = conflictingTryOnItems(tryOn.catalog.getSelectedItems(), item);
      if (!conflicts.length) { flash(copy.replaceStale); return; }
      const version = tryOn.catalog.selectionVersion();
      const snapshot = switchSnapshot ?? latestCallbacks.current.captureSnapshot?.();
      const outcome = tryOn.replace(item, version);
      if (outcome === "stale") { flash(copy.replaceStale); return; }
      if (outcome === "inactive") return;
      sceneState.edited();
      latestCallbacks.current.onItemSelected?.();
      notifyUndo(copy.replacedSlot(slotDisplayLabel(item.slot)), snapshot);
      return;
    }

    if (sceneOnly && result === "add") {
      if (!models[0]) { flash(copy.noModels); openPicker(); return; }
      tryOn.selectModel(models[0].id);
    }
    const outcome = tryOn.select(item);
    if (outcome === "limit") { flash(copy.displayLimit); return; }
    if (outcome === "unavailable") { flash(copy.displayUnavailable); return; }
    if (outcome === "inactive") return;
    if (outcome === "conflict") { flash(copy.replaceStale); return; }
    sceneState.edited();
    if (outcome === "add") latestCallbacks.current.onItemSelected?.();
    if (result === "add" && switchSnapshot) {
      notifyUndo(copy.switchedToWearable, switchSnapshot);
      return;
    }
    dismiss();
  };

  const selectWork = async (task: AgentTask, preCapturedSnapshot?: StudioSelectionSnapshot) => {
    if (recommendation.busy()) { pendingSelectionAttempt.current = true; flash(copy.profileLoading); return; }
    if (!preCapturedSnapshot && selectedWork.current === task.id) {
      selectedWork.current = null;
      dismiss();
      sceneState.clear();
      tryOn.clearWork();
      return;
    }
    const hadLocalPrevious = Boolean(tryOn.catalog.getSelectedItems().length || selectedWork.current);
    const isReplacing = Boolean(preCapturedSnapshot || hadLocalPrevious);
    const snapshot = preCapturedSnapshot ?? (hadLocalPrevious ? latestCallbacks.current.captureSnapshot?.() : undefined);
    const version = tryOn.catalog.selectionVersion();
    const expectedWork = selectedWork.current;
    pendingSelectionAttempt.current = false;
    flash(copy.profileLoading);
    const outcome = await recommendation.read("work", task.id);
    if (outcome.status === "cancelled") return;
    if (outcome.status === "failed") { flash(copy.profileFailed); return; }
    const apply = (subject: "person" | "scene", revision = outcome.revision, explicit = false, profileSubject: "person" | "vehicle" | "object" | "unknown" = outcome.profile.subject) => {
      if (!recommendation.isCurrent(revision)) { if (recommendation.isActive()) flash(copy.replaceStale); return; }
      if (locked.current || version !== tryOn.catalog.selectionVersion() || selectedWork.current !== expectedWork
        || (!isReplacing && tryOn.catalog.getSelectedItems().length)) { flash(copy.replaceStale); return; }
      const chosenModel = currentModel.current;
      const availableModels = currentModels.current;
      if (explicit && subject === "person" && chosenModel === null && !availableModels[0]) { flash(copy.noModels); openPicker(); return; }
      const noModel = subject === "person" && chosenModel === null && !availableModels[0] && !manualModelChoice.current;
      if (isReplacing && !tryOn.replaceWithWork(task.id, expectedWork, version, profileSubject)) { flash(copy.replaceStale); return; }
      if (subject === "person" && chosenModel === null && availableModels[0] && (explicit || !manualModelChoice.current)) tryOn.selectModel(availableModels[0].id);
      if (subject === "scene" && chosenModel !== null) tryOn.selectModel(null);
      selectedWork.current = task.id;
      latestCallbacks.current.onWorkApplied?.();
      sceneState.select(task);
      if (!isReplacing) tryOn.selectWork(task.id, profileSubject);
      latestCallbacks.current.onStageSwitched?.();
      if (pendingSelectionAttempt.current) { pendingSelectionAttempt.current = false; flash(copy.profileRetry); }
      else if (noModel) flash(copy.noModels);
      else if (isReplacing && snapshot) notifyUndo(profileSubject === "vehicle" ? copy.switchedToVehicle : copy.switchedToObject, snapshot);
      else dismiss();
    };
    if (outcome.profile.selectionRoute === "unavailable") { flash(copy.displayUnavailable); return; }
    if (outcome.profile.subject === "person") { apply("person"); return; }
    if (outcome.profile.subject === "vehicle" || outcome.profile.subject === "object") { apply("scene"); return; }
    const confirmUnknown = async (subject: "person" | "scene") => {
      if (!recommendation.isCurrent(outcome.revision)) { if (recommendation.isActive()) flash(copy.replaceStale); return; }
      if (version !== tryOn.catalog.selectionVersion()) { flash(copy.replaceStale); return; }
      flash(copy.profileLoading);
      const checked = await recommendation.read("work", task.id);
      if (checked.status === "cancelled") return;
      if (checked.status === "failed" || checked.profile.subject !== "unknown" || checked.profile.selectionRoute !== outcome.profile.selectionRoute) { flash(copy.profileFailed); return; }
      apply(subject, checked.revision, true, "unknown");
    };
    dismiss();
    Alert.alert(copy.profileUnknownTitle, copy.profileUnknown, [
      { text: copy.replaceCancel, style: "cancel" },
      { text: copy.profilePerson, onPress: () => { void confirmUnknown("person"); } },
      { text: copy.profileScene, onPress: () => { void confirmUnknown("scene"); } },
    ]);
  };

  return { selectItem, selectWork, recommendation, markManualModelChoice: () => { manualModelChoice.current = true; } };
}
