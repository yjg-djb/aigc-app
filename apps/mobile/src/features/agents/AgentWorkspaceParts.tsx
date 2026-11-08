import { useLayoutEffect, useMemo, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import type { AgentDraft, AgentImagePreview, AgentTask, AgentTerms, SystemModel } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";
import { styles } from "./agentWorkspaceStyles.ts";
import type { AgentWorkspaceClient } from "./useAgentWorkspace.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";

export function AgentWorkspaceHeader({ title, onBack }: { readonly title: string; readonly onBack?: () => void }) {
  return <View style={styles.header}>
    {onBack ? <Pressable accessibilityRole="button" accessibilityLabel={copy.back} onPress={onBack} style={styles.back}>
      <OutlineIcon name="back" />
    </Pressable> : null}
    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
  </View>;
}

export function AgentAction({ label, onPress, disabled = false, secondary = false, selected = false }: {
  readonly label: string; readonly onPress: () => void; readonly disabled?: boolean; readonly secondary?: boolean; readonly selected?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, secondary && styles.secondary, disabled && styles.disabled, pressed && styles.pressed]}>
    <Text style={[styles.actionText, secondary && styles.secondaryText]}>{label}{selected ? ` · ${copy.selected}` : ""}</Text>
  </Pressable>;
}
// User decision 2026-11-08: generation can still charge points (no allowance active; beyond it purchased packs, then
// points), so the quoted cost stays visible. Revisit the wording when the shared daily allowance is activated.
export function AgentTermsSummary({ terms }: { readonly terms: AgentTerms }) {
  return <View style={styles.group}>
    <Text style={styles.heading}>{copy.terms} · {terms.credits} {copy.credits}</Text>
    <Text style={styles.body}>{terms.undeliveredPolicy === "hold_for_review_v1" ? copy.hold : copy.release}</Text>
    <Text style={styles.small}>{copy.priceVersion} · {terms.priceVersion}</Text>
    <Text style={styles.small}>{copy.dispatch} · {terms.dispatchTtlSeconds}</Text>
  </View>;
}
export function AgentDraftSummary({ draft, models }: { readonly draft: AgentDraft; readonly models: readonly SystemModel[] }) {
  const command = draft.command;
  return <View style={styles.group}>
    <Text style={styles.heading}>{copy.title[command.agent]} · {copy.draftTitle}</Text>
    <Text style={styles.body}>{command.agent === "creative" ? command.body.input.requestText : "mode" in command.body.input ? command.body.input.scene : command.body.input.selection.scene}</Text>
    {command.agent === "creative" && command.body.input.productType ? <Text style={styles.body}>{command.body.input.productType}</Text> : null}
    {command.agent === "creative" && command.body.input.constraints?.length ? <Text style={styles.body}>{command.body.input.constraints.join("\n")}</Text> : null}
    {command.agent === "display" ? <Text style={styles.body}>{"mode" in command.body.input ? copy.asset.model_display : command.body.input.selection.outputs.map(kind => copy.asset[kind]).join(" / ")}</Text> : null}
    {command.agent === "display" && !("mode" in command.body.input) ? <Text style={styles.body}>{copy.designVersion} · {command.body.input.selection.sourceTaskVersion}</Text> : null}
    {command.agent === "display" && command.body.input.modelId ? <Text style={styles.body}>{models.find(model => model.id === command.body.input.modelId)?.title ?? `${copy.modelReference} · ${command.body.input.modelId}`}</Text> : null}
    <Text selectable style={styles.small}>{copy.requestId} · {command.body.idempotencyKey}</Text>
    <Text style={styles.small}>{copy.expires} · {new Date(draft.expiresAt).toLocaleString("zh-CN")}</Text>
    <AgentTermsSummary terms={command.terms} />
  </View>;
}
/** Only the mounted, visible view holds image bytes; expiration removes the rendered source. */
export function AgentPrivateImage({ client, task, assetId, model, label }: {
  readonly client: AgentWorkspaceClient; readonly task?: AgentTask; readonly assetId?: string; readonly model?: SystemModel; readonly label: string;
}) {
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<AgentImagePreview | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "expired" | "error">("idle");
  const id = task?.id, projectId = task?.projectId, agent = task?.agent;
  const reference = useMemo(() => id && projectId && agent ? { version: 1 as const, accountId: client.accountId, id, projectId, agent } : null,
    [client.accountId, id, projectId, agent]);
  useLayoutEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    let current = true, timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const image = model ? await client.modelImage(model, controller.signal)
          : reference && assetId ? await client.taskImage(reference, assetId, controller.signal) : null;
        if (!current || !image) return;
        const remaining = Date.parse(image.expiresAt) - Date.now();
        if (remaining <= 0) { setStatus("expired"); return; }
        setPreview(image); setStatus("idle");
        timer = setTimeout(() => { setPreview(null); setStatus("expired"); }, remaining);
      } catch { if (current) { setPreview(null); setStatus("error"); } }
    })();
    return () => { current = false; controller.abort(); clearTimeout(timer); };
  }, [client, reference, assetId, model, revision]);
  return <View style={styles.group}>
    {preview ? <Image accessibilityLabel={label} source={{ uri: preview.dataUri }} resizeMode="contain" style={styles.image} /> : null}
    {status !== "idle" ? <Text accessibilityLiveRegion="polite" style={styles.body}>{status === "loading" ? copy.previewLoading : status === "expired" ? copy.previewExpired : copy.previewError}</Text> : null}
    <AgentAction label={preview ? copy.previewClose : `${copy.preview} · ${label}`} secondary disabled={status === "loading"}
      onPress={() => { if (preview) { setPreview(null); setRevision(0); setStatus("idle"); } else { setStatus("loading"); setRevision(value => value + 1); } }} />
  </View>;
}
