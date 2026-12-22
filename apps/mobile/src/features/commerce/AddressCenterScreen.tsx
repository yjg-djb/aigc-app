import { useEffect, useRef, useState, type ComponentProps, type Ref, type RefObject } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { assertAddressDeletionAuthority, assertAddressMutationAuthority } from "../../shared/commerce/commerceMutationAuthority.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceAddress, CommerceAddressInput } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { useToast } from "../../shared/ui/toastContext.ts";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceAddresses } from "./useCommerceReads.ts";
import { useCommerceMutationController, type CommerceMutationFeedback } from "./useCommerceMutationController.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";
import { isListedRegion } from "../../shared/address/chinaRegions.ts";
import { RegionPickerSheet } from "./RegionPickerSheet.tsx";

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

const MAINLAND_MOBILE_PHONE = /^1[3-9]\d{9}$/u;

function normalizePhoneValue(phone: string): string {
  return phone.normalize("NFKC").trim().replace(/[\s-]/gu, "");
}

function validate(draft: CommerceAddressInput): Readonly<Partial<Record<AddressField, string>>> {
  const errors: Partial<Record<AddressField, string>> = {};
  if (!draft.recipient.trim()) errors.recipient = "请填写收货人。";
  const compactPhone = normalizePhoneValue(draft.phone);
  if (!compactPhone) errors.phone = "请填写手机号或联系电话。";
  else if (!MAINLAND_MOBILE_PHONE.test(compactPhone)) errors.phone = "请输入正确的 11 位大陆手机号。";
  if (!draft.province.trim() || !draft.city.trim() || !draft.district.trim()) errors.province = "请选择或填写完整的省 / 市 / 区县。";
  if (!draft.detail.trim()) errors.detail = "请填写详细地址。";
  return errors;
}

function normalizedDraft(draft: CommerceAddressInput): CommerceAddressInput {
  return {
    recipient: draft.recipient.trim(),
    phone: normalizePhoneValue(draft.phone),
    province: draft.province.trim(),
    city: draft.city.trim(),
    district: draft.district.trim(),
    detail: draft.detail.trim(),
    isDefault: draft.isDefault,
  };
}

const addressActionHitSlop = { top: 8, bottom: 8, left: 8, right: 8 } as const;

export function AddressCenterScreen({
  onBack,
  onDraftStateChange,
  backLabel = "我的",
  returnOnCreate = false,
}: {
  readonly onBack: () => void;
  readonly onDraftStateChange?: (hasUnsavedDraft: boolean) => void;
  readonly backLabel?: string;
  readonly returnOnCreate?: boolean;
}) {
  const session = useMobileSession();
  const toast = useToast();
  const addresses = useCommerceAddresses();
  const mutation = useCommerceMutationController(session.sessionBinding, addresses.authorityReceiver);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [errors, setErrors] = useState<Readonly<Partial<Record<AddressField, string>>>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editorBinding, setEditorBinding] = useState(session.sessionBinding);
  if (editorBinding !== session.sessionBinding) {
    setEditorBinding(session.sessionBinding); setEditor(null); setErrors({}); setConfirmDeleteId(null);
  }
  const onDraftStateChangeRef = useRef(onDraftStateChange);
  useEffect(() => {
    onDraftStateChangeRef.current = onDraftStateChange;
  }, [onDraftStateChange]);
  useEffect(() => {
    onDraftStateChangeRef.current?.(editor !== null);
  }, [editor]);
  useEffect(() => () => {
    onDraftStateChangeRef.current?.(false);
  }, []);
  const firstInput = useRef<TextInput>(null);
  const phoneInput = useRef<TextInput>(null);
  const detailInput = useRef<TextInput>(null);
  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);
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
    setErrors((current) => ({
      ...current,
      [field]: undefined,
      ...(field === "province" || field === "city" || field === "district" ? { province: undefined } : {}),
    }));
    if (mutation.feedback.status !== "submitting") mutation.reset();
  };
  // The picker sets all three region fields in one update.
  const changeRegion = (province: string, city: string, district: string) => {
    if (!editor) return;
    setEditor({ ...editor, draft: { ...editor.draft, province, city, district } });
    setErrors((current) => ({ ...current, province: undefined, city: undefined, district: undefined }));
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
    if (nextErrors.province) return;
    const base = editor.base;
    const input = normalizedDraft(editor.draft);
    let written: CommerceAddress | null = null;
    const fingerprint = commerceMutationFingerprint({ baseId: base?.id ?? null, expectedUpdatedAt: base?.updatedAt ?? null, input });
    const outcome = await mutation.execute({
      fingerprint,
      operation: base ? "commerce-address-update" : "commerce-address-create",
      targetId: base?.id ?? null,
      successMessage: base ? "收货地址已保存。" : "收货地址已创建。",
      mutate: async (key, commerceRepository) => {
        written = base
          ? await commerceRepository.updateAddress(base.id, input, base.updatedAt, key)
          : await commerceRepository.createAddress(input, key);
      },
      readAuthority: (commerceRepository) => commerceRepository.listAddresses(),
      verifyAuthority: (items) => assertAddressMutationAuthority(input, written, items, base ? "update" : "create"),
    });
    if (outcome === "success" || outcome === "conflict-refreshed") {
      setEditor(null);
      if (outcome === "success") {
        toast.show(base ? "收货地址已保存" : "收货地址已添加", "success");
        if (!base && returnOnCreate) onBack();
      }
    }
  };

  const remove = async (address: CommerceAddress) => {
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: address.id, expectedUpdatedAt: address.updatedAt }),
      operation: "commerce-address-delete",
      targetId: address.id,
      successMessage: "收货地址已删除。",
      mutate: (key, commerceRepository) => commerceRepository.deleteAddress(address.id, address.updatedAt, key),
      readAuthority: (commerceRepository) => commerceRepository.listAddresses(),
      verifyAuthority: (items) => assertAddressDeletionAuthority(address.id, items),
    });
    if (outcome !== "failure") {
      setConfirmDeleteId(null);
      if (outcome === "success") toast.show("收货地址已删除", "success");
    }
  };

  const closeEditor = () => {
    setEditor(null);
    setErrors({});
    mutation.reset();
  };

  const showHeaderAdd = !editor && (addresses.state.status === "content" || addresses.state.status === "empty");

  return (
    <View style={styles.screen}>
      <DetailHeader
        backLabel={editor ? "返回" : backLabel}
        title={editor ? (editor.base ? "编辑收货地址" : "新增收货地址") : "收货地址"}
        onBack={editor ? closeEditor : onBack}
        right={showHeaderAdd ? (
          <Pressable
            accessibilityLabel="新增收货地址"
            accessibilityRole="button"
            accessibilityState={{ disabled: controlsLocked }}
            disabled={controlsLocked}
            hitSlop={touchTargets.compactHeaderHitSlop}
            onPress={openCreate}
            style={({ pressed }) => [styles.headerAddButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
          >
            <Text style={styles.headerAddText}>新增地址</Text>
          </Pressable>
        ) : undefined}
      />
      {addresses.state.status === "loading"
        ? <CommerceReadStateView busy title="正在读取收货地址" body="请稍候。" />
        : addresses.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要重新登录" body={addresses.state.message} failure={addresses.state} actionLabel={session.status === "unverified" ? "重新验证" : "重新登录"} onAction={() => void authenticate()} />
          : addresses.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={addresses.state.message} failure={addresses.state} actionLabel="重新读取" onAction={addresses.retry} />
            : addresses.state.status === "error"
              ? <CommerceReadStateView title="地址读取失败" body={addresses.state.message} failure={addresses.state} actionLabel={addresses.state.retryable ? "重新读取" : "返回"} onAction={addresses.state.retryable ? addresses.retry : onBack} />
              : (
                <ScrollView
                  contentContainerStyle={styles.content}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                  refreshControl={editor ? undefined : <RefreshControl refreshing={false} onRefresh={addresses.retry} />}
                >
                  <MutationFeedbackView feedback={mutation.feedback} onAuthenticate={() => void authenticate()} onRetry={() => void mutation.retry()} />
                  {editor ? (
                    <AddressEditor
                      busy={mutation.busy}
                      locked={controlsLocked}
                      editor={editor}
                      errors={errors}
                      inputRefs={{ recipient: firstInput, phone: phoneInput, detail: detailInput }}
                      onCancel={closeEditor}
                      onChange={change}
                      onRegionChange={changeRegion}
                      onDefaultChange={() => { setEditor({ ...editor, draft: { ...editor.draft, isDefault: !editor.draft.isDefault } }); mutation.reset(); }}
                      onSubmit={() => void submit()}
                    />
                  ) : (
                    <>
                      {addresses.state.status === "empty" ? (
                        <View style={styles.emptyCard}>
                          <Text style={styles.emptyTitle}>还没有收货地址</Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: controlsLocked }}
                            disabled={controlsLocked}
                            onPress={openCreate}
                            style={({ pressed }) => [styles.emptyActionButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
                          >
                            <Text style={styles.emptyActionText}>添加收货地址</Text>
                          </Pressable>
                        </View>
                      ) : addresses.state.data.map((address) => (
                        <View key={address.id} style={styles.addressCard}>
                          <View style={styles.addressHeader}>
                            <View style={styles.addressIdentity}>
                              <Text style={styles.addressName}>{address.recipient}</Text>
                              <Text style={styles.addressPhone}>{address.phone}</Text>
                            </View>
                            {address.isDefault ? (
                              <View style={styles.defaultBadgeWrap}>
                                <Text style={styles.defaultBadge}>默认</Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={styles.addressLine}>{addressLine(address)}</Text>
                          <View style={styles.rowActions}>
                            <Pressable
                              accessibilityLabel={`编辑${address.recipient}的收货地址`}
                              accessibilityRole="button"
                              accessibilityState={{ disabled: controlsLocked }}
                              disabled={controlsLocked}
                              hitSlop={addressActionHitSlop}
                              onPress={() => openEdit(address)}
                              style={({ pressed }) => [styles.editLink, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
                            >
                              <Text style={styles.editLinkText}>编辑</Text>
                            </Pressable>
                            {confirmDeleteId === address.id ? (
                              <View style={styles.confirmActions}>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityState={{ disabled: controlsLocked }}
                                  disabled={controlsLocked}
                                  hitSlop={addressActionHitSlop}
                                  onPress={() => setConfirmDeleteId(null)}
                                  style={({ pressed }) => [styles.confirmCancelLink, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
                                >
                                  <Text style={styles.confirmCancelText}>取消</Text>
                                </Pressable>
                                <Pressable
                                  accessibilityLabel={`确认删除${address.recipient}的收货地址`}
                                  accessibilityRole="button"
                                  accessibilityState={{ busy: mutation.busy, disabled: controlsLocked }}
                                  disabled={controlsLocked}
                                  hitSlop={addressActionHitSlop}
                                  onPress={() => void remove(address)}
                                  style={({ pressed }) => [styles.confirmDangerPill, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
                                >
                                  {mutation.busy && mutation.feedback.status === "submitting" && mutation.feedback.targetId === address.id
                                    ? <ActivityIndicator accessibilityLabel="正在删除地址" color={colors.inverse} />
                                    : <Text style={styles.confirmDangerText}>确认删除</Text>}
                                </Pressable>
                              </View>
                            ) : (
                              <Pressable
                                accessibilityLabel={`删除${address.recipient}的收货地址`}
                                accessibilityRole="button"
                                accessibilityState={{ disabled: controlsLocked }}
                                disabled={controlsLocked}
                                hitSlop={addressActionHitSlop}
                                onPress={() => setConfirmDeleteId(address.id)}
                                style={({ pressed }) => [styles.deleteLink, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
                              >
                                <Text style={styles.deleteLinkText}>删除</Text>
                              </Pressable>
                            )}
                          </View>
                        </View>
                      ))}
                    </>
                  )}
                </ScrollView>
              )}
    </View>
  );
}

function AddressEditor({ editor, errors, busy, locked, inputRefs, onChange, onRegionChange, onDefaultChange, onSubmit, onCancel }: {
  readonly editor: Editor;
  readonly errors: Readonly<Partial<Record<AddressField, string>>>;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly inputRefs: Readonly<Record<"recipient" | "phone" | "detail", RefObject<TextInput | null>>>;
  readonly onChange: (field: AddressField, value: string) => void;
  readonly onRegionChange: (province: string, city: string, district: string) => void;
  readonly onDefaultChange: () => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  // An address already outside the list (typed by hand, or outside the mainland) opens in manual mode.
  const [manualRegion, setManualRegion] = useState(() => Boolean(editor.draft.province || editor.draft.city || editor.draft.district)
    && !isListedRegion(editor.draft.province, editor.draft.city, editor.draft.district));
  const [picking, setPicking] = useState(false);
  const region = [editor.draft.province, editor.draft.city === editor.draft.province ? "" : editor.draft.city, editor.draft.district].filter(Boolean).join(" ");
  return (
    <View style={styles.editor}>
      <AddressInput inputRef={inputRefs.recipient} label="收货人" maxLength={80} value={editor.draft.recipient} error={errors.recipient} onChangeText={(value) => onChange("recipient", value)} editable={!locked} />
      <AddressInput inputRef={inputRefs.phone} keyboardType="phone-pad" label="联系电话" maxLength={40} value={editor.draft.phone} error={errors.phone} onChangeText={(value) => onChange("phone", value)} editable={!locked} />
      {manualRegion ? <>
        <View style={styles.regionRow}>
          <AddressInput compact label="省份" maxLength={80} value={editor.draft.province} onChangeText={(value) => onChange("province", value)} editable={!locked} />
          <AddressInput compact label="城市" maxLength={80} value={editor.draft.city} onChangeText={(value) => onChange("city", value)} editable={!locked} />
        </View>
        <AddressInput label="区县" maxLength={80} value={editor.draft.district} error={errors.province} onChangeText={(value) => onChange("district", value)} editable={!locked} />
      </> : <View style={styles.field}>
        <Text style={styles.fieldLabel}>所在地区</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={region ? `所在地区，${region}` : "选择所在地区"} disabled={locked} onPress={() => setPicking(true)}
          style={({ pressed }) => [styles.input, styles.regionPicker, errors.province && styles.inputError, pressed && !locked && styles.pressed]}>
          <Text style={region ? styles.regionValue : styles.regionPlaceholder}>{region || "选择省 / 市 / 区县"}</Text><Text style={styles.regionChevron}>›</Text>
        </Pressable>
        {errors.province ? <Text accessibilityLiveRegion="polite" style={styles.fieldError}>{errors.province}</Text> : null}
      </View>}
      <Pressable accessibilityRole="button" disabled={locked} onPress={() => setManualRegion(value => !value)} style={styles.regionMode}>
        <Text style={styles.regionModeText}>{manualRegion ? "改为从列表选择" : "找不到地区？手动填写"}</Text>
      </Pressable>
      <RegionPickerSheet visible={picking} onClose={() => setPicking(false)}
        onPick={(province, city, district) => { onRegionChange(province, city, district); setPicking(false); }} />
      <AddressInput inputRef={inputRefs.detail} label="详细地址" maxLength={300} multiline value={editor.draft.detail} error={errors.detail} onChangeText={(value) => onChange("detail", value)} editable={!locked} />
      <Pressable accessibilityLabel="设为默认收货地址" accessibilityRole="switch" accessibilityState={{ checked: editor.draft.isDefault, disabled: locked }} disabled={locked} onPress={onDefaultChange} style={({ pressed }) => [styles.defaultRow, locked && styles.disabled, pressed && !locked && styles.pressed]}>
        <Text style={styles.defaultTitle}>设为默认地址</Text>
        <View style={[styles.switchTrack, editor.draft.isDefault && styles.switchTrackActive]}><View style={[styles.switchThumb, editor.draft.isDefault && styles.switchThumbActive]} /></View>
      </Pressable>
      <View style={styles.editorActions}>
        <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: locked }} disabled={locked} onPress={onSubmit} style={({ pressed }) => [styles.submitButton, locked && styles.disabled, pressed && !locked && styles.pressed]}>{busy ? <ActivityIndicator accessibilityLabel="正在保存地址" color={colors.inverse} /> : null}<Text style={styles.submitText}>{busy ? "正在保存…" : "保存地址"}</Text></Pressable>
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
  if (feedback.status === "idle" || feedback.status === "submitting" || feedback.status === "success") return null;
  const refreshFailure = feedback.authorityRefreshFailure;
  const recovery = feedback.retryPolicy === "same-key" ? "结果尚未确认，请重试。" : feedback.retryPolicy === "refresh" ? (feedback.authorityRefreshed ? "地址已更新，请重新操作。" : refreshFailure?.status === "authentication-required" ? "请重新登录后刷新地址。" : "自动重读失败，请先手动刷新地址。") : feedback.retryPolicy === "sign-in" ? "请重新登录。" : "请修正问题后再试。";
  const requiresAuthentication = feedback.retryPolicy === "sign-in" || refreshFailure?.status === "authentication-required";
  return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.feedback, styles.feedbackError]}><Text style={styles.feedbackTitle}>{feedback.message}</Text><Text style={styles.feedbackBody}>{recovery}</Text><ProblemReference code={feedback.code} traceId={feedback.traceId} style={styles.feedbackMeta} />{refreshFailure ? <><Text style={styles.feedbackMeta}>刷新失败：{refreshFailure.message}</Text><ProblemReference code={refreshFailure.code} traceId={refreshFailure.traceId} style={styles.feedbackMeta} /></> : null}{feedback.retryPolicy === "same-key" ? <Pressable accessibilityHint="重试上次操作并核对地址" accessibilityRole="button" onPress={onRetry} style={styles.feedbackAction}><Text style={styles.feedbackActionText}>重试</Text></Pressable> : requiresAuthentication ? <Pressable accessibilityRole="button" onPress={onAuthenticate} style={styles.feedbackAction}><Text style={styles.feedbackActionText}>重新登录</Text></Pressable> : null}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.sm },
  authorityCard: { padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info },
  authorityTitle: { ...typography.heading, color: colors.info }, authorityBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  headerAddButton: { minHeight: 36, paddingHorizontal: 4, marginRight: 8, backgroundColor: "transparent", alignItems: "center", justifyContent: "center" },
  headerAddText: { fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.ink },
  emptyCard: { minHeight: 160, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: spacing.lg, gap: spacing.md, ...shadows.card }, emptyTitle: { ...typography.heading, color: colors.ink }, emptyBody: { ...typography.small, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  emptyActionButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  emptyActionText: { ...typography.label, color: colors.inverse },
  addressCard: { borderRadius: radii.lg, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm, ...shadows.card },
  addressHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  addressIdentity: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: spacing.xs },
  addressName: { fontSize: 15, lineHeight: 22, fontWeight: "700", color: colors.ink },
  addressPhone: { fontSize: 13, lineHeight: 18, color: colors.muted },
  defaultBadgeWrap: { backgroundColor: colors.softFill, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, flexShrink: 0 },
  defaultBadge: { fontSize: 11, lineHeight: 16, fontWeight: "700", color: colors.ink },
  addressLine: { fontSize: 13.5, lineHeight: 20, color: colors.secondaryInk, marginTop: spacing.xs },
  rowActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: spacing.sm, paddingTop: spacing.xs },
  editLink: { minHeight: 34, justifyContent: "center", paddingRight: spacing.sm, backgroundColor: "transparent" },
  editLinkText: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.secondaryInk },
  deleteLink: { minHeight: 34, justifyContent: "center", paddingLeft: spacing.sm, backgroundColor: "transparent" },
  deleteLinkText: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.rose },
  confirmActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  confirmCancelLink: { minHeight: 34, justifyContent: "center", paddingHorizontal: spacing.xs },
  confirmCancelText: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.muted },
  confirmDangerPill: { minHeight: 30, paddingHorizontal: 12, borderRadius: radii.pill, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  confirmDangerText: { fontSize: 12, lineHeight: 16, fontWeight: "700", color: colors.inverse },
  secondaryText: { ...typography.label, color: colors.secondaryInk },
  cancelButton: { minHeight: touchTargets.minimum, minWidth: 68, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  refreshButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }, refreshText: { ...typography.label, color: colors.ink },
  editor: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card }, editorTitle: { ...typography.heading, color: colors.ink }, field: { gap: spacing.xs }, compactField: { flex: 1 }, fieldLabel: { ...typography.label, color: colors.secondaryInk }, fieldError: { ...typography.utility, color: colors.rose, fontWeight: "700" }, input: { minHeight: 48, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.softFill, paddingHorizontal: 13, ...typography.body, color: colors.ink }, textarea: { minHeight: 86, paddingTop: 12, textAlignVertical: "top" }, inputError: { borderWidth: 1, borderColor: colors.rose, backgroundColor: colors.roseSoft }, regionRow: { flexDirection: "row", gap: spacing.sm },
  regionPicker: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, regionValue: { ...typography.body, color: colors.ink, flex: 1 }, regionPlaceholder: { ...typography.body, color: colors.muted, flex: 1 }, regionChevron: { ...typography.heading, color: colors.muted },
  regionMode: { alignSelf: "flex-start", minHeight: 36, justifyContent: "center" }, regionModeText: { ...typography.small, color: colors.muted, textDecorationLine: "underline" },
  defaultRow: { minHeight: 60, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md }, defaultTitle: { ...typography.small, color: colors.ink, fontWeight: "900" }, defaultBody: { ...typography.utility, color: colors.muted, marginTop: 2 }, switchTrack: { width: 42, height: 24, borderRadius: 12, backgroundColor: colors.subduedFill, padding: 3 }, switchTrackActive: { backgroundColor: colors.teal }, switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surface }, switchThumbActive: { transform: [{ translateX: 18 }] },
  editorActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, submitButton: { minHeight: touchTargets.minimum, flexGrow: 1, minWidth: 180, borderRadius: radii.md, backgroundColor: colors.ink, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md }, submitText: { ...typography.label, color: colors.inverse },
  feedback: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm }, feedbackSuccess: { borderColor: colors.teal, backgroundColor: colors.infoSoft }, feedbackError: { borderColor: colors.rose, backgroundColor: colors.roseSoft }, feedbackTitle: { ...typography.small, color: colors.ink, fontWeight: "800" }, feedbackBody: { ...typography.utility, color: colors.secondaryInk, marginTop: spacing.xxs }, feedbackMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs }, feedbackAction: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" }, feedbackActionText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.7 }, disabled: { opacity: 0.4 },
});
