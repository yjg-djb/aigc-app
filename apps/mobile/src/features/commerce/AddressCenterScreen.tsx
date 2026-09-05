import { useRef, useState, type ComponentProps, type Ref, type RefObject } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { assertAddressDeletionAuthority, assertAddressMutationAuthority } from "../../shared/commerce/commerceMutationAuthority.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceAddress, CommerceAddressInput } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceAddresses } from "./useCommerceReads.ts";
import { useCommerceMutationController, type CommerceMutationFeedback } from "./useCommerceMutationController.ts";

const emptyDraft: CommerceAddressInput = {
  recipient: "",
  phone: "",
  province: "",
  city: "",
  district: "",
  detail: "",
  isDefault: false,
};

type Editor = { readonly base: CommerceAddress | null; readonly draft: CommerceAddressInput };
type AddressField = Exclude<keyof CommerceAddressInput, "isDefault">;

function draftFrom(address: CommerceAddress): CommerceAddressInput {
  return {
    recipient: address.recipient,
    phone: address.phone,
    province: address.province,
    city: address.city,
    district: address.district,
    detail: address.detail,
    isDefault: address.isDefault,
  };
}

function addressLine(address: CommerceAddress): string {
  return [address.province, address.city, address.district, address.detail].filter(Boolean).join(" ");
}

function validate(draft: CommerceAddressInput): Readonly<Partial<Record<AddressField, string>>> {
  const errors: Partial<Record<AddressField, string>> = {};
  if (!draft.recipient.trim()) errors.recipient = "请填写收货人。";
  if (!draft.phone.trim()) errors.phone = "请填写手机号或联系电话。";
  if (!draft.detail.trim()) errors.detail = "请填写详细地址。";
  return errors;
}

function normalizedDraft(draft: CommerceAddressInput): CommerceAddressInput {
  return {
    recipient: draft.recipient.trim(),
    phone: draft.phone.trim(),
    province: draft.province.trim(),
    city: draft.city.trim(),
    district: draft.district.trim(),
    detail: draft.detail.trim(),
    isDefault: draft.isDefault,
  };
}

export function AddressCenterScreen({ onBack }: { readonly onBack: () => void }) {
  const session = useMobileSession();
  const addresses = useCommerceAddresses();
  const mutation = useCommerceMutationController(resolveCommerceReadSession(session).binding);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [errors, setErrors] = useState<Readonly<Partial<Record<AddressField, string>>>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editorBinding, setEditorBinding] = useState(session.sessionBinding);
  if (editorBinding !== session.sessionBinding) {
    setEditorBinding(session.sessionBinding); setEditor(null); setErrors({}); setConfirmDeleteId(null);
  }
  const firstInput = useRef<TextInput>(null);
  const phoneInput = useRef<TextInput>(null);
  const detailInput = useRef<TextInput>(null);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const controlsLocked = mutation.busy || mutation.canRetrySameKey;

  const openCreate = () => {
    mutation.reset();
    setErrors({});
    setConfirmDeleteId(null);
    setEditor({ base: null, draft: emptyDraft });
  };

  const openEdit = (address: CommerceAddress) => {
    mutation.reset();
    setErrors({});
    setConfirmDeleteId(null);
    setEditor({ base: address, draft: draftFrom(address) });
  };

  const change = (field: AddressField, value: string) => {
    if (!editor) return;
    setEditor({ ...editor, draft: { ...editor.draft, [field]: value } });
    setErrors((current) => ({ ...current, [field]: undefined }));
    if (mutation.feedback.status !== "submitting") mutation.reset();
  };

  const submit = async () => {
    if (!editor) return;
    const nextErrors = validate(editor.draft);
    setErrors(nextErrors);
    const firstError = (["recipient", "phone", "detail"] as const).find((field) => nextErrors[field]);
    if (firstError) {
      ({ recipient: firstInput, phone: phoneInput, detail: detailInput })[firstError].current?.focus();
      return;
    }
    const base = editor.base;
    const input = normalizedDraft(editor.draft);
    let written: CommerceAddress | null = null;
    const fingerprint = commerceMutationFingerprint({ baseId: base?.id ?? null, expectedUpdatedAt: base?.updatedAt ?? null, input });
    const outcome = await mutation.execute({
      fingerprint,
      operation: base ? "commerce-address-update" : "commerce-address-create",
      targetId: base?.id ?? null,
      successMessage: base ? "收货地址已保存，并完成服务端权威重读。" : "收货地址已创建，并完成服务端权威重读。",
      mutate: async (key, commerceRepository) => {
        written = base
          ? await commerceRepository.updateAddress(base.id, input, base.updatedAt, key)
          : await commerceRepository.createAddress(input, key);
      },
      readAuthority: (commerceRepository) => commerceRepository.listAddresses(),
      acceptAuthority: addresses.acceptAuthoritative,
      verifyAuthority: (items) => assertAddressMutationAuthority(input, written, items, base ? "update" : "create"),
    });
    if (outcome === "success" || outcome === "conflict-refreshed") setEditor(null);
  };

  const remove = async (address: CommerceAddress) => {
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: address.id, expectedUpdatedAt: address.updatedAt }),
      operation: "commerce-address-delete",
      targetId: address.id,
      successMessage: "收货地址已删除，并完成服务端权威重读。",
      mutate: (key, commerceRepository) => commerceRepository.deleteAddress(address.id, address.updatedAt, key),
      readAuthority: (commerceRepository) => commerceRepository.listAddresses(),
      acceptAuthority: addresses.acceptAuthoritative,
      verifyAuthority: (items) => assertAddressDeletionAuthority(address.id, items),
    });
    if (outcome !== "failure") setConfirmDeleteId(null);
  };

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="收货地址" subtitle="真实服务端写入 · 幂等回执 · 版本冲突保护" onBack={onBack} />
      {addresses.state.status === "loading"
        ? <CommerceReadStateView busy title="正在读取收货地址" body="正在从交易服务核对当前账号的权威地址列表。" />
        : addresses.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要安全登录" body={addresses.state.message} failure={addresses.state} actionLabel={session.status === "unverified" ? "重新验号" : "安全登录"} onAction={() => void authenticate()} />
          : addresses.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={`${addresses.state.message} 地址不会被本地示例替代。`} failure={addresses.state} actionLabel="重新读取" onAction={addresses.retry} />
            : addresses.state.status === "error"
              ? <CommerceReadStateView title="地址读取失败" body={addresses.state.message} failure={addresses.state} actionLabel={addresses.state.retryable ? "重新读取" : "返回"} onAction={addresses.state.retryable ? addresses.retry : onBack} />
              : (
                <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                  <View accessibilityLiveRegion="polite" style={styles.authorityCard}>
                    <Text style={styles.authorityTitle}>服务端权威地址</Text>
                    <Text style={styles.authorityBody}>每次创建、修改或删除都校验幂等回执，再重新读取服务端。若其他设备已修改，会显示冲突并采用最新服务端状态。</Text>
                  </View>
                  <MutationFeedbackView feedback={mutation.feedback} onAuthenticate={() => void authenticate()} onRetry={() => void mutation.retry()} />
                  {editor ? (
                    <AddressEditor
                      busy={mutation.busy}
                      locked={controlsLocked}
                      editor={editor}
                      errors={errors}
                      inputRefs={{ recipient: firstInput, phone: phoneInput, detail: detailInput }}
                      onCancel={() => { setEditor(null); setErrors({}); mutation.reset(); }}
                      onChange={change}
                      onDefaultChange={() => { setEditor({ ...editor, draft: { ...editor.draft, isDefault: !editor.draft.isDefault } }); mutation.reset(); }}
                      onSubmit={() => void submit()}
                    />
                  ) : (
                    <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={openCreate} style={({ pressed }) => [styles.addButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}>
                      <Text style={styles.addButtonText}>新增收货地址</Text>
                    </Pressable>
                  )}
                  {addresses.state.status === "empty" ? (
                    <View style={styles.emptyCard}><Text style={styles.emptyTitle}>还没有收货地址</Text><Text style={styles.emptyBody}>创建后才会写入真实账号；当前不会自动填充演示地址。</Text></View>
                  ) : addresses.state.data.map((address) => (
                    <View key={address.id} style={styles.addressCard}>
                      <View style={styles.addressHeader}><Text style={styles.addressName}>{address.recipient}</Text>{address.isDefault ? <Text style={styles.defaultBadge}>默认</Text> : null}</View>
                      <Text style={styles.addressPhone}>{address.phone}</Text>
                      <Text style={styles.addressLine}>{addressLine(address)}</Text>
                      <View style={styles.rowActions}>
                        <Pressable accessibilityLabel={`编辑${address.recipient}的收货地址`} accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={() => openEdit(address)} style={({ pressed }) => [styles.secondaryButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}><Text style={styles.secondaryText}>编辑</Text></Pressable>
                        {confirmDeleteId === address.id ? (
                          <>
                            <Pressable accessibilityLabel={`确认删除${address.recipient}的收货地址`} accessibilityRole="button" accessibilityState={{ busy: mutation.busy, disabled: controlsLocked }} disabled={controlsLocked} onPress={() => void remove(address)} style={({ pressed }) => [styles.dangerButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}>{mutation.busy && mutation.feedback.status === "submitting" && mutation.feedback.targetId === address.id ? <ActivityIndicator accessibilityLabel="正在删除地址" color={colors.inverse} /> : <Text style={styles.dangerText}>确认删除</Text>}</Pressable>
                            <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={() => setConfirmDeleteId(null)} style={[styles.cancelButton, controlsLocked && styles.disabled]}><Text style={styles.secondaryText}>取消</Text></Pressable>
                          </>
                        ) : <Pressable accessibilityLabel={`删除${address.recipient}的收货地址`} accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={() => setConfirmDeleteId(address.id)} style={({ pressed }) => [styles.deleteLink, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}><Text style={styles.deleteLinkText}>删除</Text></Pressable>}
                      </View>
                    </View>
                  ))}
                  <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={addresses.retry} style={({ pressed }) => [styles.refreshButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}><Text style={styles.refreshText}>重新读取服务端</Text></Pressable>
                </ScrollView>
              )}
    </View>
  );
}

function AddressEditor({ editor, errors, busy, locked, inputRefs, onChange, onDefaultChange, onSubmit, onCancel }: {
  readonly editor: Editor;
  readonly errors: Readonly<Partial<Record<AddressField, string>>>;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly inputRefs: Readonly<Record<"recipient" | "phone" | "detail", RefObject<TextInput | null>>>;
  readonly onChange: (field: AddressField, value: string) => void;
  readonly onDefaultChange: () => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <View style={styles.editor}>
      <Text accessibilityRole="header" style={styles.editorTitle}>{editor.base ? "编辑收货地址" : "新增收货地址"}</Text>
      <AddressInput inputRef={inputRefs.recipient} label="收货人（必填）" maxLength={80} value={editor.draft.recipient} error={errors.recipient} onChangeText={(value) => onChange("recipient", value)} editable={!locked} />
      <AddressInput inputRef={inputRefs.phone} keyboardType="phone-pad" label="联系电话（必填）" maxLength={40} value={editor.draft.phone} error={errors.phone} onChangeText={(value) => onChange("phone", value)} editable={!locked} />
      <View style={styles.regionRow}>
        <AddressInput compact label="省/州" maxLength={80} value={editor.draft.province} onChangeText={(value) => onChange("province", value)} editable={!locked} />
        <AddressInput compact label="城市" maxLength={80} value={editor.draft.city} onChangeText={(value) => onChange("city", value)} editable={!locked} />
      </View>
      <AddressInput label="区县" maxLength={80} value={editor.draft.district} onChangeText={(value) => onChange("district", value)} editable={!locked} />
      <AddressInput inputRef={inputRefs.detail} label="详细地址（必填）" maxLength={300} multiline value={editor.draft.detail} error={errors.detail} onChangeText={(value) => onChange("detail", value)} editable={!locked} />
      <Pressable accessibilityHint="保存成功后，服务端会将其他地址取消默认" accessibilityLabel="设为默认收货地址" accessibilityRole="switch" accessibilityState={{ checked: editor.draft.isDefault, disabled: locked }} disabled={locked} onPress={onDefaultChange} style={({ pressed }) => [styles.defaultRow, locked && styles.disabled, pressed && !locked && styles.pressed]}>
        <View><Text style={styles.defaultTitle}>设为默认地址</Text><Text style={styles.defaultBody}>最终默认状态以服务端重读为准</Text></View><View style={[styles.switchTrack, editor.draft.isDefault && styles.switchTrackActive]}><View style={[styles.switchThumb, editor.draft.isDefault && styles.switchThumbActive]} /></View>
      </Pressable>
      <View style={styles.editorActions}>
        <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: locked }} disabled={locked} onPress={onSubmit} style={({ pressed }) => [styles.submitButton, locked && styles.disabled, pressed && !locked && styles.pressed]}>{busy ? <ActivityIndicator accessibilityLabel="正在保存地址" color={colors.inverse} /> : null}<Text style={styles.submitText}>{busy ? "保存并重读中…" : "保存地址"}</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={onCancel} style={({ pressed }) => [styles.cancelButton, locked && styles.disabled, pressed && !locked && styles.pressed]}><Text style={styles.secondaryText}>取消</Text></Pressable>
      </View>
    </View>
  );
}

function AddressInput({ label, error, compact = false, inputRef, multiline = false, ...props }: ComponentProps<typeof TextInput> & { readonly label: string; readonly error?: string; readonly compact?: boolean; readonly inputRef?: Ref<TextInput>; readonly multiline?: boolean }) {
  return (
    <View style={[styles.field, compact && styles.compactField]}><Text style={styles.fieldLabel}>{label}</Text><TextInput {...props} ref={inputRef} accessibilityHint={error ?? props.accessibilityHint} accessibilityLabel={label} multiline={multiline} placeholderTextColor={colors.quiet} style={[styles.input, multiline && styles.textarea, error && styles.inputError]} />{error ? <Text accessibilityLiveRegion="polite" style={styles.fieldError}>{error}</Text> : null}</View>
  );
}

function MutationFeedbackView({ feedback, onAuthenticate, onRetry }: { readonly feedback: CommerceMutationFeedback; readonly onAuthenticate: () => void; readonly onRetry: () => void }) {
  if (feedback.status === "idle" || feedback.status === "submitting") return null;
  if (feedback.status === "success") return <View accessibilityLiveRegion="polite" style={[styles.feedback, styles.feedbackSuccess]}><Text style={styles.feedbackTitle}>{feedback.message}</Text></View>;
  const refreshFailure = feedback.authorityRefreshFailure;
  const recovery = feedback.retryPolicy === "same-key" ? "结果尚未确认；保持内容不变再次提交会复用同一幂等键。" : feedback.retryPolicy === "refresh" ? (feedback.authorityRefreshed ? "已自动读取最新服务端状态，请重新发起操作。" : refreshFailure?.status === "authentication-required" ? "自动重读需要重新完成安全登录。" : "自动重读失败，请先手动重新读取服务端。") : feedback.retryPolicy === "sign-in" ? "请重新完成安全登录。" : "请修正问题后再试。";
  const requiresAuthentication = feedback.retryPolicy === "sign-in" || refreshFailure?.status === "authentication-required";
  return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.feedback, styles.feedbackError]}><Text style={styles.feedbackTitle}>{feedback.message}</Text><Text style={styles.feedbackBody}>{recovery}</Text><Text selectable style={styles.feedbackMeta}>错误代码：{feedback.code}{feedback.traceId ? ` · Trace ID：${feedback.traceId}` : ""}</Text>{refreshFailure ? <Text selectable style={styles.feedbackMeta}>重读失败：{refreshFailure.message}{` · 错误代码：${refreshFailure.code}`}{refreshFailure.traceId ? ` · Trace ID：${refreshFailure.traceId}` : ""}</Text> : null}{feedback.retryPolicy === "same-key" ? <Pressable accessibilityHint="复用上次幂等键并重新核对服务端状态" accessibilityRole="button" onPress={onRetry} style={styles.feedbackAction}><Text style={styles.feedbackActionText}>使用同一请求重试并核对</Text></Pressable> : requiresAuthentication ? <Pressable accessibilityRole="button" onPress={onAuthenticate} style={styles.feedbackAction}><Text style={styles.feedbackActionText}>安全登录</Text></Pressable> : null}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.sm },
  authorityCard: { padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info },
  authorityTitle: { ...typography.heading, color: colors.info }, authorityBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  addButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" }, addButtonText: { ...typography.label, color: colors.inverse },
  emptyCard: { minHeight: 120, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: spacing.lg }, emptyTitle: { ...typography.heading, color: colors.ink }, emptyBody: { ...typography.small, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  addressCard: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, ...shadows.card }, addressHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm }, addressName: { ...typography.heading, color: colors.ink }, defaultBadge: { ...typography.utility, color: colors.teal, backgroundColor: colors.infoSoft, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radii.pill }, addressPhone: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xs }, addressLine: { ...typography.body, color: colors.muted, marginTop: spacing.xs },
  rowActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.md }, secondaryButton: { minHeight: touchTargets.minimum, minWidth: 76, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md }, secondaryText: { ...typography.label, color: colors.secondaryInk }, deleteLink: { minHeight: touchTargets.minimum, minWidth: 64, alignItems: "center", justifyContent: "center" }, deleteLinkText: { ...typography.label, color: colors.rose }, dangerButton: { minHeight: touchTargets.minimum, minWidth: 94, borderRadius: radii.md, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md }, dangerText: { ...typography.label, color: colors.inverse }, cancelButton: { minHeight: touchTargets.minimum, minWidth: 68, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  refreshButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }, refreshText: { ...typography.label, color: colors.ink },
  editor: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card }, editorTitle: { ...typography.heading, color: colors.ink }, field: { gap: spacing.xs }, compactField: { flex: 1 }, fieldLabel: { ...typography.label, color: colors.secondaryInk }, fieldError: { ...typography.utility, color: colors.rose, fontWeight: "700" }, input: { minHeight: 48, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.softFill, paddingHorizontal: 13, ...typography.body, color: colors.ink }, textarea: { minHeight: 86, paddingTop: 12, textAlignVertical: "top" }, inputError: { borderWidth: 1, borderColor: colors.rose, backgroundColor: colors.roseSoft }, regionRow: { flexDirection: "row", gap: spacing.sm },
  defaultRow: { minHeight: 60, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md }, defaultTitle: { ...typography.small, color: colors.ink, fontWeight: "900" }, defaultBody: { ...typography.utility, color: colors.muted, marginTop: 2 }, switchTrack: { width: 42, height: 24, borderRadius: 12, backgroundColor: colors.subduedFill, padding: 3 }, switchTrackActive: { backgroundColor: colors.teal }, switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surface }, switchThumbActive: { transform: [{ translateX: 18 }] },
  editorActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, submitButton: { minHeight: touchTargets.minimum, flexGrow: 1, minWidth: 180, borderRadius: radii.md, backgroundColor: colors.ink, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md }, submitText: { ...typography.label, color: colors.inverse },
  feedback: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm }, feedbackSuccess: { borderColor: colors.teal, backgroundColor: colors.infoSoft }, feedbackError: { borderColor: colors.rose, backgroundColor: colors.roseSoft }, feedbackTitle: { ...typography.small, color: colors.ink, fontWeight: "800" }, feedbackBody: { ...typography.utility, color: colors.secondaryInk, marginTop: spacing.xxs }, feedbackMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs }, feedbackAction: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" }, feedbackActionText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.7 }, disabled: { opacity: 0.4 },
});
