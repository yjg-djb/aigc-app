import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { colors, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";

export type ChatVersionEntry = {
  readonly id: string;
  readonly label: string;
  readonly viewCount: number;
  readonly active: boolean;
  readonly task: AgentTask;
};

export function ChatVersionChip({ client, version, disabled = false, onSelect }: {
  client: AgentWorkspaceClient | null;
  version: ChatVersionEntry;
  disabled?: boolean;
  onSelect: (task: AgentTask) => void;
}) {
  const designAssetId = version.task.assets.find(asset => asset.kind === "design")?.id;
  const preview = useCanvasImage(client, version.task, designAssetId);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${version.label}${version.active ? "，当前预览" : ""}`}
      accessibilityState={{ selected: version.active, disabled }}
      disabled={disabled}
      onPress={() => onSelect(version.task)}
      style={({ pressed }) => [
        styles.chip,
        version.active && styles.chipActive,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.thumbWrap}>
        {preview.preview?.dataUri ? (
          <Image source={{ uri: preview.preview.dataUri }} resizeMode="cover" style={styles.thumb} />
        ) : (
          <OutlineIcon name="image" size={16} color={colors.muted} />
        )}
      </View>
      <View style={styles.meta}>
        <View style={styles.titleRow}>
          <Text style={styles.label}>{version.label}</Text>
          {version.active ? <View style={styles.activeDot} /> : null}
        </View>
        {version.viewCount > 1 ? <Text style={styles.sub}>{`${version.viewCount} 视角`}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 5,
    paddingLeft: 5,
    paddingRight: 11,
    borderRadius: 14,
    backgroundColor: colors.raisedSurface,
    borderWidth: 1.5,
    borderColor: "transparent",
    marginTop: 8,
  },
  chipActive: {
    backgroundColor: colors.surface,
    borderColor: colors.ink,
  },
  thumbWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.softFill,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  thumb: { width: "100%", height: "100%" },
  meta: { justifyContent: "center", gap: 1 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  label: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  activeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.ink },
  sub: { fontSize: 11, lineHeight: 14, color: colors.muted },
  pressed: { opacity: 0.72 },
});
