import { useEffect, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { AgentKind, TaskReference } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";
import { colors } from "../../shared/theme/tokens.ts";
import { resolveAiTaskSession } from "../create/aiTaskPresentation.ts";
import { AgentAction, AgentDraftSummary, AgentPrivateImage, AgentTermsSummary, AgentWorkspaceHeader } from "./AgentWorkspaceParts.tsx";
import { styles } from "./agentWorkspaceStyles.ts";
import { useAgentWorkspace } from "./useAgentWorkspace.ts";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";

export interface AgentWorkspaceProps {
  readonly agent: AgentKind; readonly onOpenAccount: () => void; readonly onBack?: () => void;
  readonly onCreate?: () => void; readonly onDisplay?: (source: TaskReference) => void;
  readonly source?: TaskReference; readonly canvasDraft?: { readonly prompt: string; readonly productType: string; readonly constraints?: readonly string[] };
}
export function AgentWorkspaceScreen(props: AgentWorkspaceProps) {
  const session = useMobileSession(), boundary = resolveAiTaskSession(session);
  const active = useScreenActivity();
  const onBack = props.onBack;
  useEffect(() => {
    if (!active || !onBack) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { onBack(); return true; });
    return () => subscription.remove();
  }, [active, onBack]);
  if (mobileApiConfiguration.status !== "configured" || !boundary.binding || session.account?.profile.accountStatus !== "active") {
    return <ScrollView contentContainerStyle={styles.content}>
      <AgentWorkspaceHeader title={copy.title[props.agent]} onBack={props.onBack} />
      <Text style={styles.body}>{mobileApiConfiguration.status !== "configured" ? copy.configuration : boundary.binding ? copy.inactiveAccount : boundary.body}</Text>
      <AgentAction label={copy.account} onPress={props.onOpenAccount} />
    </ScrollView>;
  }
  return <AgentWorkspace key={`${boundary.binding}:${props.agent}:${props.source?.id ?? ""}`} {...props} binding={boundary.binding} />;
}
export function AgentWorkspace({ binding, ...props }: AgentWorkspaceProps & { readonly binding: string }) {
  const work = useAgentWorkspace(binding, props.agent, props.source);
  const [prompt, setPrompt] = useState(props.canvasDraft?.prompt ?? "");
  const [product, setProduct] = useState(props.canvasDraft?.productType ?? "");
  const [scene, setScene] = useState("");
  const [modelId, setModelId] = useState<string | null>(null);
  const disabled = work.busy || work.loading || !work.active || !work.client;
  const model = work.models.find(item => item.id === modelId), task = work.task;
  const history = props.agent === "creative" ? work.history.filter(item => item.agent === "creative") : work.history;
  const drafts = work.drafts.filter(item => item.command.agent === props.agent);
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.screen}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <AgentWorkspaceHeader title={copy.title[props.agent]} onBack={props.onBack} />
      <Text style={styles.body}>{copy.intro[props.agent]}</Text>
      {!work.active ? <Text style={styles.body}>{copy.paused}</Text> : work.loading ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.loading}</Text> : null}
      {work.error ? <View accessibilityRole="alert" style={styles.card}>
        <Text style={styles.error}>{work.error}</Text>
        {work.error === copy.error.authentication ? <AgentAction label={copy.account} secondary onPress={props.onOpenAccount} /> : null}
        {/实名认证|免费 AI 次数|AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED/u.test(work.error) ? <AgentAction label="前往实名认证 · 提升每月免费 AI 额度" onPress={props.onOpenAccount} /> : null}
      </View> : null}
      <AgentAction label={work.busy ? copy.saving : copy.refresh} secondary disabled={work.busy || work.loading || !work.active} onPress={work.refresh} />
      {!work.loading && work.client ? <>
        {task ? <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>{copy.title[task.agent]} · {copy.state[task.state]}</Text>
          <Text style={styles.body}>{copy.stateBody[task.state]}</Text>
          <Text selectable style={styles.small}>{copy.requestId} · {task.id}</Text>
          {task.billing.failurePolicy !== "delivered" ? <Text style={styles.body}>{copy.billing[task.billing.state]} · {task.billing.credits} {copy.credits}</Text> : null}
          {task.state === "completed" ? <Text style={styles.small}>{copy.generated}</Text> : null}
          {task.assets.map(asset => <AgentPrivateImage key={`${task.id}:${asset.id}`} client={work.client!} task={task} assetId={asset.id} label={copy.asset[asset.kind]} />)}
          <AgentAction label={copy.refreshTask} disabled={disabled} onPress={() => void work.readTask()} secondary />
          {task.canCancel ? <AgentAction label={copy.cancel} disabled={disabled} onPress={() => void work.cancel()} secondary /> : null}
          {task.agent === "creative" && task.state === "completed" && task.design ? <>
            <AgentAction label={copy.confirm} disabled={disabled || work.confirmed !== null} onPress={() => void work.confirm()} />
            {work.confirmed ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.confirmed}</Text> : null}
            {work.confirmed && props.agent === "creative" && props.onDisplay ? <AgentAction label={copy.display} disabled={disabled} onPress={() => props.onDisplay?.(work.confirmed!.source)} /> : null}
          </> : null}
          <AgentAction label={copy.newRequest} disabled={disabled} secondary onPress={work.newRequest} />
        </View> : null}
        {work.draft ? <View style={styles.card}>
          <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.draftReady}</Text>
          <AgentDraftSummary draft={work.draft} models={work.models} />
          <AgentAction label={copy.submit} disabled={disabled} onPress={() => void work.submit()} />
          <AgentAction label={copy.newRequest} disabled={disabled || work.submissionUnconfirmed} onPress={work.newRequest} secondary />
        </View> : !task && props.agent === "creative" ? <View style={styles.card}>
          <Text style={styles.heading}>{copy.prompt}</Text>
          <TextInput accessibilityLabel={copy.prompt} multiline value={prompt} onChangeText={setPrompt} maxLength={5000}
            editable={!disabled} placeholder={copy.promptPlaceholder} placeholderTextColor={colors.quiet} style={[styles.input, styles.multiline]} />
          <Text style={styles.body}>{copy.product}</Text>
          <TextInput accessibilityLabel={copy.product} value={product} onChangeText={setProduct} maxLength={120} editable={!disabled} style={styles.input} />
          {props.canvasDraft?.constraints?.length ? <Text style={styles.body}>{props.canvasDraft.constraints.join("\n")}</Text> : null}
          <Text style={styles.small}>{copy.draftHint}</Text>
          {work.terms ? <AgentTermsSummary terms={work.terms.creative} /> : null}
          <AgentAction label={copy.save} disabled={disabled || !prompt.trim()} onPress={() => void work.saveCreative(prompt, product, props.canvasDraft?.constraints)} />
        </View> : null}
        {props.agent === "display" && !work.draft ? work.confirmed ? <View style={styles.card}>
          <Text style={styles.heading}>{copy.source}</Text><Text style={styles.small}>{work.confirmed.source.id}</Text>
          <Text style={styles.heading}>{copy.model}</Text><Text style={styles.body}>{copy.modelHint}</Text>
          <AgentAction label={copy.sceneOnly} selected={modelId === null} secondary disabled={disabled} onPress={() => setModelId(null)} />
          {!work.models.length ? <Text style={styles.body}>{copy.noModels}</Text> : null}
          {work.models.map(item => <AgentAction key={item.id} label={`${copy.selectModel} · ${item.title}`} selected={modelId === item.id} secondary disabled={disabled} onPress={() => setModelId(item.id)} />)}
          {work.modelsAfter ? <AgentAction label={copy.moreModels} disabled={disabled} secondary onPress={() => void work.more("models")} /> : null}
          {model ? <AgentPrivateImage key={model.id} client={work.client} model={model} label={model.title} /> : null}
          <Text style={styles.heading}>{copy.scene}</Text>
          <TextInput accessibilityLabel={copy.scene} multiline value={scene} onChangeText={setScene} maxLength={1000} editable={!disabled}
            placeholder={copy.scenePlaceholder} placeholderTextColor={colors.quiet} style={[styles.input, styles.multiline]} />
          <Text style={styles.small}>{copy.draftHint}</Text>
          {work.terms ? <AgentTermsSummary terms={work.terms.display} /> : null}
          <AgentAction label={copy.save} disabled={disabled || !scene.trim() || modelId !== null && !model} onPress={() => void work.saveDisplay(modelId, scene)} />
        </View> : <View style={styles.card}><Text style={styles.body}>{copy.chooseSource}</Text>
          {props.onCreate ? <AgentAction label={copy.create} onPress={props.onCreate} secondary /> : null}
        </View> : null}
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>{copy.draftTitle}</Text>
          {!drafts.length ? <Text style={styles.body}>{copy.draftEmpty}</Text> : null}
          {drafts.map(draft => <AgentAction key={draft.command.body.idempotencyKey} label={`${copy.openDraft} · ${draft.command.body.idempotencyKey.slice(0, 8)}`} secondary disabled={disabled || work.submissionUnconfirmed} onPress={() => work.openDraft(draft)} />)}
          {work.draftsAfter ? <AgentAction label={copy.moreDrafts} secondary disabled={disabled} onPress={() => void work.more("drafts")} /> : null}
        </View>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>{copy.history}</Text>
          {!history.length ? <Text style={styles.body}>{copy.historyEmpty}</Text> : null}
          {history.map(item => <AgentAction key={item.id}
            label={`${props.agent === "display" && item.agent === "creative" && item.state === "completed" ? copy.selectSource : copy.openTask} · ${copy.title[item.agent]} · ${copy.state[item.state]} · ${item.id.slice(0, 8)}`}
            disabled={disabled || work.submissionUnconfirmed} secondary onPress={() => work.openTask(item)} />)}
          {work.historyAfter ? <AgentAction label={copy.more} disabled={disabled} secondary onPress={() => void work.more("history")} /> : null}
        </View>
      </> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}
