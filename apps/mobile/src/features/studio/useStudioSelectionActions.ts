import { useLayoutEffect, useRef } from "react";
import { Alert } from "react-native";
import type { AgentTask, SystemModel, TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { assessTryOnSelection, conflictingTryOnItems } from "./tryOnSelection.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { useStudioScene } from "./useStudioScene.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import { useDisplayRecommendation } from "./useDisplayRecommendation.ts";

/** Coordinates the first item, conflicts and explicit changes; it never dispatches a generation. */
export function useStudioSelectionActions(options: {
  client: AgentWorkspaceClient | null; active: boolean; locked: boolean;
  tryOn: ReturnType<typeof useStudioTryOn>; sceneState: ReturnType<typeof useStudioScene>;
  sceneOnly: boolean; modelId: string | null; models: readonly SystemModel[];
  flash: (message: string) => void; dismiss: () => void; openSelected: () => void; openPicker: () => void;
}) {
  const { tryOn, sceneState, sceneOnly, modelId, models, flash, dismiss, openSelected, openPicker } = options;
  const recommendation = useDisplayRecommendation(options.client, options.active);
  const pendingSelectionAttempt = useRef(false), manualModelChoice = useRef(false), locked = useRef(options.locked), selectedWork = useRef(tryOn.workId);
  const currentModel=useRef(modelId),currentModels=useRef(models);
  useLayoutEffect(() => { locked.current = options.locked; }, [options.locked]);
  useLayoutEffect(() => { selectedWork.current = tryOn.workId; }, [tryOn.workId]);
  useLayoutEffect(()=>{currentModel.current=modelId;currentModels.current=models;},[modelId,models]);
  const offerReplacement = (item: TryOnSourceItem) => {
    const conflicts = conflictingTryOnItems(tryOn.catalog.getSelectedItems(), item);
    if (!conflicts.length) { flash(copy.replaceStale); return; }
    const version = tryOn.catalog.selectionVersion();
    flash(copy.displayConflict);
    Alert.alert(copy.replaceTitle, copy.replaceDetail(conflicts.map(value => `「${value.title}」`).join("、"), `「${item.title}」`), [
      { text: copy.replaceCancel, style: "cancel", onPress: dismiss },
      { text: copy.viewSelected, onPress: () => { dismiss(); openSelected(); } },
      { text: copy.replaceConfirm, onPress: () => {
        if (selectedWork.current) { flash(copy.replaceStale); return; }
        const outcome = tryOn.replace(item, version);
        if (outcome === "stale") { flash(copy.replaceStale); return; }
        if (outcome === "inactive") return;
        dismiss(); sceneState.edited();
      } },
    ]);
  };
  const offerWorkToItem=(item:TryOnSourceItem)=>{
    const previous=selectedWork.current,version=tryOn.catalog.selectionVersion();
    if(!previous){flash(copy.replaceStale);return;}
    flash(copy.displayConflict);
    Alert.alert(copy.replaceTitle,copy.replaceDetail(`「${copy.design}」`,`「${item.title}」`),[
      {text:copy.replaceCancel,style:"cancel",onPress:dismiss},
      {text:copy.viewSelected,onPress:()=>{dismiss();openSelected();}},
      {text:copy.replaceConfirm,onPress:()=>{
        if(!recommendation.isActive()||locked.current||selectedWork.current!==previous||tryOn.catalog.selectionVersion()!==version){flash(copy.replaceStale);return;}
        if(currentModel.current===null&&!currentModels.current[0]){flash(copy.noModels);return;}
        if(!tryOn.replaceWorkWithItem(item,previous,version)){flash(copy.replaceStale);return;}
        selectedWork.current=null;sceneState.clear();
        if(currentModel.current===null)tryOn.selectModel(currentModels.current[0]!.id);
        dismiss();
      }},
    ]);
  };
  const selectItem = (item: TryOnSourceItem) => {
    if (recommendation.busy()) { pendingSelectionAttempt.current = true; flash(copy.profileLoading); return; }
    const result = assessTryOnSelection(tryOn.catalog.getSelectedItems(), item);
    if (result === "unavailable") { flash(item.unavailableReason === "AI_TRY_ON_VARIANT_REQUIRED" ? copy.variantRequired : item.unavailableReason === "AI_TRY_ON_IMAGE_UNAVAILABLE" ? copy.catalogImageUnavailable : item.unavailableReason === "AI_TRY_ON_SOURCE_UNAVAILABLE" ? copy.sourceUnavailable : copy.displayUnavailable); return; }
    if ((tryOn.singleWork || selectedWork.current) && result !== "remove") { offerWorkToItem(item); return; }
    if (result === "conflict") { offerReplacement(item); return; }
    if (result === "limit") { flash(copy.displayLimit); return; }
    if (sceneOnly && result === "add") {
      if (!models[0]) { flash(copy.noModels); openPicker(); return; }
      tryOn.selectModel(models[0].id);
    }
    const outcome = tryOn.select(item);
    if (outcome === "conflict") { offerReplacement(item); return; }
    if (outcome === "limit") { flash(copy.displayLimit); return; }
    if (outcome === "unavailable") { flash(copy.displayUnavailable); return; }
    if (outcome === "inactive") return;
    dismiss(); sceneState.edited();
  };
  const selectWork = async (task: AgentTask, replacement?:{version:number;workId:string|null}) => {
    if (recommendation.busy()) { pendingSelectionAttempt.current = true; flash(copy.profileLoading); return; }
    if (!replacement && selectedWork.current === task.id) { selectedWork.current = null; dismiss(); sceneState.clear(); tryOn.clearWork(); return; }
    if (!replacement && (tryOn.catalog.getSelectedItems().length || selectedWork.current)) {
      const workId=selectedWork.current,version=tryOn.catalog.selectionVersion();
      const names=tryOn.catalog.getSelectedItems().map(item=>`「${item.title}」`).join("、")||`「${copy.design}」`;
      flash(copy.displayConflict);
      Alert.alert(copy.replaceTitle,copy.replaceDetail(names,`「${copy.design}」`),[
        {text:copy.replaceCancel,style:"cancel",onPress:dismiss},
        {text:copy.viewSelected,onPress:()=>{dismiss();openSelected();}},
        {text:copy.replaceConfirm,onPress:()=>{
          if(!recommendation.isActive()||locked.current||selectedWork.current!==workId||tryOn.catalog.selectionVersion()!==version){flash(copy.replaceStale);return;}
          void selectWork(task,{version,workId});
        }},
      ]);return;
    }
    const version = replacement?.version ?? tryOn.catalog.selectionVersion(),expectedWork=replacement?.workId??null;
    pendingSelectionAttempt.current = false; flash(copy.profileLoading);
    const outcome = await recommendation.read("work", task.id);
    if (outcome.status === "cancelled") return;
    if (outcome.status === "failed") { flash(copy.profileFailed); return; }
    const apply = (subject: "person" | "scene", revision = outcome.revision, explicit = false) => {
      if (!recommendation.isCurrent(revision)) { if (recommendation.isActive()) flash(copy.replaceStale); return; }
      if (locked.current || version !== tryOn.catalog.selectionVersion() || selectedWork.current!==expectedWork
        || !replacement&&tryOn.catalog.getSelectedItems().length) { flash(copy.replaceStale); return; }
      const chosenModel=currentModel.current,availableModels=currentModels.current;
      if (explicit && subject === "person" && chosenModel === null && !availableModels[0]) { flash(copy.noModels); openPicker(); return; }
      const noModel = subject === "person" && chosenModel === null && !availableModels[0] && !manualModelChoice.current;
      if(replacement&&!tryOn.replaceWithWork(task.id,expectedWork,version)){flash(copy.replaceStale);return;}
      if (subject === "person" && chosenModel === null && availableModels[0] && (explicit || !manualModelChoice.current)) tryOn.selectModel(availableModels[0].id);
      if (subject === "scene" && chosenModel !== null) tryOn.selectModel(null);
      selectedWork.current = task.id; dismiss(); sceneState.select(task); if(!replacement)tryOn.selectWork(task.id);
      if (pendingSelectionAttempt.current) { pendingSelectionAttempt.current = false; flash(copy.profileRetry); }
      else if (noModel) flash(copy.noModels);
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
      apply(subject, checked.revision, true);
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
