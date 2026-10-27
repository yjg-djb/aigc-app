import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { useCreativeMaterials } from "../materials/useCreativeMaterials.ts";

/** Avatars stay small enough to show in every list: larger photos are refused after upload, never resized silently. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Picks a photo through the same album picker and material upload as creation. The uploaded image's public
 * address (served only while it is this account's avatar or a published cover) becomes the draft avatar;
 * "保存公开资料" saves it like any other profile field.
 */
export function AvatarField({ value, disabled, error, onChange }: {
  readonly value: string; readonly disabled: boolean; readonly error?: string; readonly onChange: (url: string) => void;
}) {
  const materials = useCreativeMaterials(1);
  const [local, setLocal] = useState("");
  const uploaded = materials.items[0];
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!uploaded) return;
    // The upload is reported before its operation settles; act on each material once, clear it when allowed.
    if (handled.current === uploaded.id) { materials.clear(); return; }
    handled.current = uploaded.id;
    if (!uploaded.contentType.startsWith("image/")) setLocal("请选择 JPG、PNG 或 WebP 图片");
    else if (uploaded.byteLength > AVATAR_MAX_BYTES) setLocal("头像图片不能超过 2 MB，请选择较小的图片");
    else { setLocal(""); onChange(uploaded.publicUrl); }
    materials.clear();
  }, [uploaded, onChange, materials]);
  const message = local || materials.error || error || "";
  const busy = materials.busy;
  return <View style={styles.field}>
    <Text style={styles.label}>头像</Text>
    <View style={styles.row}>
      {value ? <Image accessibilityLabel="当前头像" source={{ uri: value }} style={styles.avatar} /> : <View style={[styles.avatar, styles.placeholder]}><Text style={styles.placeholderText}>无</Text></View>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy}
        onPress={() => { setLocal(""); void materials.album(true); }} style={({ pressed }) => [styles.action, (disabled || busy) && styles.disabled, pressed && styles.pressed]}>
        {busy ? <ActivityIndicator accessibilityLabel="正在上传头像" color={colors.ink} /> : <Text style={styles.actionText}>从相册选择</Text>}
      </Pressable>
      {value ? <Pressable accessibilityRole="button" accessibilityLabel="移除头像" disabled={disabled || busy} onPress={() => onChange("")}
        style={({ pressed }) => [styles.remove, pressed && styles.pressed]}><Text style={styles.removeText}>移除</Text></Pressable> : null}
    </View>
    {message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text> : <Text style={styles.hint}>选好后点“保存公开资料”生效</Text>}
  </View>;
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  label: { ...typography.label, color: colors.secondaryInk },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.softFill },
  placeholder: { alignItems: "center", justifyContent: "center" }, placeholderText: { ...typography.small, color: colors.muted },
  action: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  actionText: { ...typography.label, color: colors.ink },
  remove: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: "center" }, removeText: { ...typography.small, color: colors.muted },
  disabled: { opacity: 0.45 }, pressed: { opacity: 0.65 },
  error: { ...typography.utility, color: colors.rose, fontWeight: "700" }, hint: { ...typography.small, color: colors.muted },
});
