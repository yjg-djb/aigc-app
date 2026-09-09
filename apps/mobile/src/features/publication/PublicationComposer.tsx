import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type { OwnedContentKind, OwnedContentPublication } from "../../shared/content/ownedContentTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

import { publicOwnedCover } from "../../shared/content/publicOwnedCover";

type PublishKind = Exclude<OwnedContentKind, "design">;

function titleError(value: string): string | null {
  const length = value.trim().length;
  return length < 1 || length > 120 ? "标题必须为 1 到 120 个字符。" : null;
}

function bodyError(value: string): string | null {
  const length = value.trim().length;
  return length < 1 || length > 2_000 ? "作品说明必须为 1 到 2000 个字符。" : null;
}

export function PublicationComposer({ selected, busy, payloadLocked, onClearSelection, onCreateDraft, onPublish }: {
  readonly selected: OwnedContentPublication | null;
  readonly busy: boolean;
  readonly payloadLocked: boolean;
  readonly onClearSelection: () => void;
  readonly onCreateDraft: (input: { readonly title: string; readonly body: string }) => void;
  readonly onPublish: (input: { readonly creationId: string; readonly expectedVersion: number; readonly kind: PublishKind; readonly title: string; readonly body: string }) => void;
}) {
  const [title, setTitle] = useState(() => selected?.title ?? "");
  const [body, setBody] = useState(() => selected?.body ?? "");
  const [kind, setKind] = useState<PublishKind>(() => selected?.kind === "scene" || selected?.kind === "video" ? selected.kind : "product");
  const [titleTouched, setTitleTouched] = useState(false);
  const [bodyTouched, setBodyTouched] = useState(false);

  const cover = selected ? publicOwnedCover(selected) : null;
  const invalidTitle = titleError(title);
  const invalidBody = bodyError(body);
  const disabled = busy || payloadLocked || Boolean(invalidTitle || invalidBody) || selected?.moderationStatus === "hidden";
  const submit = () => {
    setTitleTouched(true);
    setBodyTouched(true);
    if (invalidTitle || invalidBody || disabled) return;
    if (selected) onPublish({ creationId: selected.id, expectedVersion: selected.publicationVersion, kind, title, body });
    else onCreateDraft({ title, body });
  };

  return (
    <View style={styles.section}>
      {cover ? <Image source={{ uri: cover }} accessibilityLabel={selected?.title} style={styles.cover} resizeMode="cover" /> : null}
      <View style={styles.headingRow}>
        <View style={styles.headingCopy}>
          <Text accessibilityRole="header" style={styles.heading}>{selected ? "编辑公开内容" : "新建文字草稿"}</Text>
          <Text style={styles.subtitle}>{selected ? "编辑作品介绍后发布" : "草稿仅自己可见"}</Text>
        </View>
        {selected ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: payloadLocked }} disabled={payloadLocked} onPress={onClearSelection} style={({ pressed }) => [styles.minorButton, payloadLocked && styles.buttonDisabled, pressed && !payloadLocked && styles.pressed]}><Text style={styles.minorButtonText}>新建草稿</Text></Pressable> : null}
      </View>

      {selected ? (
        <View>
          <Text style={styles.fieldLabel}>公开内容类型</Text>
          <View accessibilityRole="tablist" style={styles.kindRow}>
            {(["product", "scene"] as const).map((value) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ disabled: payloadLocked, selected: kind === value }} disabled={payloadLocked} onPress={() => setKind(value)} style={({ pressed }) => [styles.kindButton, kind === value && styles.kindButtonActive, payloadLocked && styles.buttonDisabled, pressed && !payloadLocked && styles.pressed]}><Text style={[styles.kindText, kind === value && styles.kindTextActive]}>{value === "product" ? "作品" : "场景"}</Text></Pressable>)}
            <Pressable accessibilityHint="视频素材链路尚未完成上线验收" accessibilityRole="tab" accessibilityState={{ disabled: true, selected: kind === "video" }} disabled style={[styles.kindButton, styles.kindButtonDisabled]}><Text style={styles.kindText}>视频未开放</Text></Pressable>
          </View>
        </View>
      ) : null}

      <View>
        <View style={styles.labelRow}><Text style={styles.fieldLabel}>作品标题</Text><Text style={styles.counter}>{title.length}/120</Text></View>
        <TextInput accessibilityLabel="作品标题" accessibilityState={{ disabled: payloadLocked }} editable={!payloadLocked} maxLength={120} onBlur={() => setTitleTouched(true)} onChangeText={setTitle} placeholder="例如：雪场落日穿搭" placeholderTextColor={colors.quiet} style={[styles.input, titleTouched && invalidTitle && styles.inputError]} value={title} />
        {titleTouched && invalidTitle ? <Text accessibilityLiveRegion="polite" style={styles.errorText}>{invalidTitle}</Text> : null}
      </View>
      <View>
        <View style={styles.labelRow}><Text style={styles.fieldLabel}>作品说明</Text><Text style={styles.counter}>{body.length}/2000</Text></View>
        <TextInput accessibilityLabel="作品说明" accessibilityState={{ disabled: payloadLocked }} editable={!payloadLocked} maxLength={2000} multiline onBlur={() => setBodyTouched(true)} onChangeText={setBody} placeholder="介绍创作灵感、材质或使用场景" placeholderTextColor={colors.quiet} style={[styles.input, styles.textarea, bodyTouched && invalidBody && styles.inputError]} textAlignVertical="top" value={body} />
        {bodyTouched && invalidBody ? <Text accessibilityLiveRegion="polite" style={styles.errorText}>{invalidBody}</Text> : null}
      </View>
      <Text style={styles.subtitle}>图片与视频上传暂未开放</Text>
      <Pressable accessibilityHint={selected ? "使用当前版本提交，并重新读取服务端发布状态" : "保存为仅自己可见的服务端草稿"} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={submit} style={({ pressed }) => [styles.primaryButton, disabled && styles.buttonDisabled, pressed && !disabled && styles.pressed]}><Text style={styles.primaryButtonText}>{busy ? "正在保存…" : selected ? selected.publicationStatus === "published" ? "更新公开内容" : "提交发布" : "保存草稿"}</Text></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: "100%", height: 220, borderRadius: radii.md, backgroundColor: colors.softFill },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.md },
  headingRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  headingCopy: { flex: 1, minWidth: 210 },
  heading: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  minorButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  minorButtonText: { ...typography.label, color: colors.secondaryInk },
  fieldLabel: { ...typography.label, color: colors.secondaryInk },
  kindRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  kindButton: { minHeight: touchTargets.minimum, minWidth: 82, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  kindButtonActive: { backgroundColor: colors.ink },
  kindButtonDisabled: { opacity: 0.48 },
  kindText: { ...typography.label, color: colors.muted },
  kindTextActive: { color: colors.inverse },
  labelRow: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm, marginBottom: spacing.xs },
  counter: { ...typography.utility, color: colors.muted },
  input: { minHeight: 50, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.raisedSurface, color: colors.ink, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, ...typography.body },
  textarea: { minHeight: 132 },
  inputError: { borderColor: colors.rose },
  errorText: { ...typography.small, color: colors.rose, marginTop: spacing.xxs },
  boundary: { borderRadius: radii.md, backgroundColor: colors.infoSoft, padding: spacing.sm },
  boundaryTitle: { ...typography.label, color: colors.ink },
  boundaryBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  primaryButton: { minHeight: 50, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  primaryButtonText: { ...typography.label, color: colors.inverse },
  buttonDisabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
});
