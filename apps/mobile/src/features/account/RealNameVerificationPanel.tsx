import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { pickAlbumFile, readAlbumImageBytes } from "../../platform/media/materials/albumPicker.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import {
  getConsumerTrust,
  submitRealNameVerification,
  supplementRealNameEvidence,
  uploadRealNameFile,
  type ConsumerTrustSnapshot,
} from "../../shared/account/trustRepository.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";

const ID_18_RE = /^\d{17}[\dX]$/u;

const statusPillStyles = {
  approved: { text: "已认证", bg: "#ECFDF5", fg: "#059669" },
  pending: { text: "审核中", bg: "#EFF6FF", fg: "#1D4ED8" },
  rejected: { text: "未通过", bg: "#FFF1F2", fg: "#E11D48" },
  unverified: { text: "未认证", bg: "#FEF3C7", fg: "#D97706" },
} as const;

export function RealNameVerificationPanel({
  sessionBinding,
  initialSnapshot = null,
  onUpdated,
  onOpenCreator,
}: {
  readonly sessionBinding: string;
  readonly initialSnapshot?: ConsumerTrustSnapshot | null;
  readonly onUpdated?: (snapshot: ConsumerTrustSnapshot) => void;
  readonly onOpenCreator?: () => void;
}) {
  const [snapshotState, setSnapshotState] = useState<{ readonly binding: string; readonly data: ConsumerTrustSnapshot } | null>(() =>
    initialSnapshot ? { binding: sessionBinding, data: initialSnapshot } : null,
  );
  const snapshot = snapshotState?.binding === sessionBinding ? snapshotState.data : null;
  const [loading, setLoading] = useState(true);
  const showInitialLoading = useDelayedFlag(loading && !snapshot, 250);
  const [realName, setRealName] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [frontFileId, setFrontFileId] = useState<string | null>(null);
  const [frontFileName, setFrontFileName] = useState<string | null>(null);
  const [backFileId, setBackFileId] = useState<string | null>(null);
  const [backFileName, setBackFileName] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [uploading, setUploading] = useState<"id_front" | "id_back" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const onUpdatedRef = useRef(onUpdated);
  useLayoutEffect(() => {
    onUpdatedRef.current = onUpdated;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getConsumerTrust(mobileApi, sessionBinding);
      if (!mountedRef.current) return;
      setSnapshotState({ binding: sessionBinding, data });
      onUpdatedRef.current?.(data);
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "无法读取实名认证状态，请稍后重试。");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [sessionBinding]);

  useEffect(() => {
    void load();
  }, [load]);

  const uploadDoc = async (purpose: "id_front" | "id_back") => {
    if (!consent) {
      setError("请先勾选下方同意说明，再上传证件照片。");
      return;
    }
    setUploading(purpose);
    setError(null);
    try {
      const file = await pickAlbumFile(true);
      if (!file || !mountedRef.current) return;
      const bytes = await readAlbumImageBytes(file);
      if (!mountedRef.current) return;
      const uploaded = await uploadRealNameFile(mobileApi, sessionBinding, purpose, bytes, file.contentType, file.name, true);
      if (!mountedRef.current) return;
      if (purpose === "id_front") {
        setFrontFileId(uploaded.id);
        setFrontFileName(uploaded.file_name);
      } else {
        setBackFileId(uploaded.id);
        setBackFileName(uploaded.file_name);
      }
      setNotice(purpose === "id_front" ? "人像面已上传" : "国徽面已上传");
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "证件照片上传失败，请重试。");
    } finally {
      if (mountedRef.current) setUploading(null);
    }
  };

  const submit = async () => {
    setError(null);
    setNotice(null);
    const cleanedId = idNumber.trim().toUpperCase();
    if (realName.trim().length < 2) {
      setError("请填写与证件一致的真实姓名（至少 2 个字）。");
      return;
    }
    if (!ID_18_RE.test(cleanedId)) {
      setError("请输入 18 位中国大陆居民身份证号（末位 X 不区分大小写）。");
      return;
    }
    if (!consent) {
      setError("请先勾选同意说明。");
      return;
    }
    if (!frontFileId || !backFileId) {
      setError("请上传身份证人像面与国徽面照片。");
      return;
    }
    setBusy(true);
    try {
      const next = await submitRealNameVerification(mobileApi, sessionBinding, {
        real_name: realName.trim(),
        id_number: cleanedId,
        front_file_id: frontFileId,
        back_file_id: backFileId,
        consent_accepted: true,
      });
      if (!mountedRef.current) return;
      setSnapshotState({ binding: sessionBinding, data: next });
      onUpdatedRef.current?.(next);
      setRealName("");
      setIdNumber("");
      setFrontFileId(null);
      setFrontFileName(null);
      setBackFileId(null);
      setBackFileName(null);
      setNotice(next.identity.status === "approved" ? "实名认证已通过。" : "认证资料已提交，请等待审核结果。");
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "实名认证提交失败，请核对信息后重试。");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const submitSupplement = async () => {
    setError(null);
    setNotice(null);
    if (!consent) {
      setError("请先勾选同意说明。");
      return;
    }
    const targetFront = frontFileId ?? snapshot?.identity.front_file_id ?? null;
    const targetBack = backFileId ?? snapshot?.identity.back_file_id ?? null;
    if (!targetFront || !targetBack) {
      setError("请补齐身份证人像面与国徽面照片后再提交。");
      return;
    }
    setBusy(true);
    try {
      const next = await supplementRealNameEvidence(mobileApi, sessionBinding, {
        front_file_id: targetFront,
        back_file_id: targetBack,
        consent_accepted: true,
      });
      if (!mountedRef.current) return;
      setSnapshotState({ binding: sessionBinding, data: next });
      onUpdatedRef.current?.(next);
      setFrontFileId(null);
      setFrontFileName(null);
      setBackFileId(null);
      setBackFileName(null);
      setNotice("补件资料已提交，请等待审核结果。");
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "补件提交失败，请重试。");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  if (!snapshot && loading) {
    if (!showInitialLoading) return null;
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator color={colors.ink} />
        <Text style={styles.muted}>正在读取认证状态…</Text>
      </View>
    );
  }

  if (!snapshot && error) {
    return (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>暂时无法读取实名认证状态</Text>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}>
          <Text style={styles.primaryBtnText}>重新加载</Text>
        </Pressable>
      </View>
    );
  }

  const identity = snapshot?.identity;
  const status = identity?.status ?? "unverified";
  const canSubmit = status === "unverified" || status === "rejected";
  const needsEvidenceSupplement = status === "pending" && (!identity?.front_file_id || !identity?.back_file_id);
  const pill = statusPillStyles[status];
  const formReady = !busy && consent && Boolean(frontFileId) && Boolean(backFileId);
  const supplementReady = !busy && consent && Boolean(frontFileId || identity?.front_file_id) && Boolean(backFileId || identity?.back_file_id);

  return (
    <View style={styles.wrap}>
      {canSubmit || needsEvidenceSupplement ? (
        <View style={styles.securityStrip}>
          <OutlineIcon name="shield" size={15} color={colors.secondaryInk} />
          <Text style={styles.securityText}>信息仅用于本人身份核验，全程加密保护</Text>
        </View>
      ) : null}

      {error ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}
      {notice ? <View accessibilityLiveRegion="polite" style={styles.noticeBox}><Text style={styles.noticeText}>{notice}</Text></View> : null}

      {identity && status !== "unverified" ? (
        <View style={styles.card}>
          <View style={styles.statusHeader}>
            <Text style={styles.sectionTitle}>实名信息</Text>
            <View style={[styles.statusBadge, { backgroundColor: pill.bg }]}>
              <Text style={[styles.statusBadgeText, { color: pill.fg }]}>{pill.text}</Text>
            </View>
          </View>
          <View style={styles.infoRow}><Text style={styles.infoLabel}>真实姓名</Text><Text style={styles.infoValue}>{identity.masked_real_name ?? "—"}</Text></View>
          <View style={styles.infoRow}><Text style={styles.infoLabel}>身份证号</Text><Text style={styles.infoValue}>{identity.masked_id_number ?? "—"}</Text></View>
          {identity.reject_reason ? (
            <View style={styles.rejectBox}>
              <Text style={styles.rejectTitle}>未通过原因</Text>
              <Text style={styles.rejectBody}>{identity.reject_reason}</Text>
            </View>
          ) : null}
          {status === "approved" && onOpenCreator ? (
            <Pressable accessibilityRole="button" onPress={onOpenCreator} style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
              <Text style={styles.secondaryBtnText}>个人创作者认证</Text>
            </Pressable>
          ) : null}
          {status === "pending" && !needsEvidenceSupplement ? (
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: loading }} disabled={loading} onPress={() => void load()} style={({ pressed }) => [styles.secondaryBtn, loading && styles.disabled, pressed && !loading && styles.pressed]}>
              <Text style={styles.secondaryBtnText}>{loading ? "正在刷新…" : "刷新审核状态"}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {needsEvidenceSupplement ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>补充证件照片</Text>
          <View style={styles.docRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || uploading !== null }}
              disabled={busy || uploading !== null}
              onPress={() => void uploadDoc("id_front")}
              style={({ pressed }) => [styles.docBtn, (frontFileId || identity?.front_file_id) && styles.docBtnDone, pressed && styles.pressed]}
            >
              <OutlineIcon name="image" size={20} color={frontFileId || identity?.front_file_id ? colors.teal : colors.muted} />
              <Text style={styles.docBtnTitle}>{uploading === "id_front" ? "上传中…" : frontFileId || identity?.front_file_id ? "已传人像面" : "上传人像面"}</Text>
              {frontFileName ? <Text numberOfLines={1} style={styles.docBtnSub}>{frontFileName}</Text> : null}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || uploading !== null }}
              disabled={busy || uploading !== null}
              onPress={() => void uploadDoc("id_back")}
              style={({ pressed }) => [styles.docBtn, (backFileId || identity?.back_file_id) && styles.docBtnDone, pressed && styles.pressed]}
            >
              <OutlineIcon name="image" size={20} color={backFileId || identity?.back_file_id ? colors.teal : colors.muted} />
              <Text style={styles.docBtnTitle}>{uploading === "id_back" ? "上传中…" : backFileId || identity?.back_file_id ? "已传国徽面" : "上传国徽面"}</Text>
              {backFileName ? <Text numberOfLines={1} style={styles.docBtnSub}>{backFileName}</Text> : null}
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent }}
            onPress={() => { setConsent(v => !v); setError(null); }}
            style={styles.consentRow}
          >
            <View style={[styles.checkbox, consent && styles.checkboxChecked]}>
              {consent ? <Text style={styles.checkMark}>✓</Text> : null}
            </View>
            <Text style={styles.consentText}>我确认本人自愿提交上述信息用于实名核验</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !supplementReady }}
            disabled={!supplementReady}
            onPress={() => void submitSupplement()}
            style={({ pressed }) => [styles.primaryBtn, !supplementReady && styles.disabled, pressed && supplementReady && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{busy ? "正在提交…" : "提交补件"}</Text>
          </Pressable>
        </View>
      ) : null}

      {canSubmit ? (
        <View style={styles.card}>
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>真实姓名</Text>
            <TextInput
              accessibilityLabel="真实姓名"
              value={realName}
              onChangeText={setRealName}
              placeholder="请输入真实姓名"
              placeholderTextColor={colors.quiet}
              maxLength={40}
              editable={!busy}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>身份证号</Text>
            <TextInput
              accessibilityLabel="居民身份证号"
              value={idNumber}
              onChangeText={text => setIdNumber(text.toUpperCase())}
              placeholder="请输入 18 位身份证号"
              placeholderTextColor={colors.quiet}
              autoCapitalize="characters"
              maxLength={18}
              editable={!busy}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>证件照片</Text>
            <View style={styles.docRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy || uploading !== null }}
                disabled={busy || uploading !== null}
                onPress={() => void uploadDoc("id_front")}
                style={({ pressed }) => [styles.docBtn, frontFileId && styles.docBtnDone, pressed && styles.pressed]}
              >
                <OutlineIcon name="image" size={20} color={frontFileId ? colors.teal : colors.muted} />
                <Text style={styles.docBtnTitle}>{uploading === "id_front" ? "上传中…" : frontFileId ? "已传人像面" : "上传人像面"}</Text>
                {frontFileName ? <Text numberOfLines={1} style={styles.docBtnSub}>{frontFileName}</Text> : null}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy || uploading !== null }}
                disabled={busy || uploading !== null}
                onPress={() => void uploadDoc("id_back")}
                style={({ pressed }) => [styles.docBtn, backFileId && styles.docBtnDone, pressed && styles.pressed]}
              >
                <OutlineIcon name="image" size={20} color={backFileId ? colors.teal : colors.muted} />
                <Text style={styles.docBtnTitle}>{uploading === "id_back" ? "上传中…" : backFileId ? "已传国徽面" : "上传国徽面"}</Text>
                {backFileName ? <Text numberOfLines={1} style={styles.docBtnSub}>{backFileName}</Text> : null}
              </Pressable>
            </View>
          </View>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent }}
            onPress={() => { setConsent(v => !v); setError(null); }}
            style={styles.consentRow}
          >
            <View style={[styles.checkbox, consent && styles.checkboxChecked]}>
              {consent ? <Text style={styles.checkMark}>✓</Text> : null}
            </View>
            <Text style={styles.consentText}>我确认本人自愿提交上述信息用于实名核验</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !formReady }}
            disabled={!formReady}
            onPress={() => void submit()}
            style={({ pressed }) => [styles.primaryBtn, !formReady && styles.disabled, pressed && formReady && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{busy ? "正在提交…" : "提交认证"}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm + 2 },
  loadingCard: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.lg, alignItems: "center", gap: spacing.sm, ...shadows.card },
  securityStrip: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  securityText: { ...typography.small, color: colors.secondaryInk, flex: 1 },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.md, ...shadows.card },
  statusHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radii.pill },
  statusBadgeText: { ...typography.caption, fontWeight: "700" },
  sectionTitle: { ...typography.heading, color: colors.ink },
  muted: { ...typography.small, color: colors.muted },
  fieldGroup: { gap: spacing.xs },
  fieldLabel: { ...typography.label, color: colors.ink },
  input: { minHeight: 48, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  docRow: { flexDirection: "row", gap: spacing.sm },
  docBtn: { flex: 1, minHeight: 84, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center", padding: spacing.sm, gap: spacing.xs },
  docBtnDone: { borderStyle: "solid", borderColor: colors.teal, backgroundColor: colors.infoSoft },
  docBtnTitle: { ...typography.small, color: colors.ink, fontWeight: "700" },
  docBtnSub: { ...typography.caption, color: colors.muted, maxWidth: "100%" },
  consentRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  checkbox: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: colors.ink, borderColor: colors.ink },
  checkMark: { color: colors.inverse, fontSize: 12, fontWeight: "800" },
  consentText: { ...typography.small, color: colors.secondaryInk, flex: 1 },
  primaryBtn: { minHeight: 48, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { ...typography.label, color: colors.inverse, fontWeight: "800" },
  secondaryBtn: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center" },
  secondaryBtnText: { ...typography.label, color: colors.ink },
  infoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  infoLabel: { ...typography.small, color: colors.muted },
  infoValue: { ...typography.label, color: colors.ink },
  rejectBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm, gap: 4 },
  rejectTitle: { ...typography.label, color: colors.rose },
  rejectBody: { ...typography.small, color: colors.rose },
  errorBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm },
  errorText: { ...typography.small, color: colors.rose },
  noticeBox: { borderRadius: radii.md, backgroundColor: colors.infoSoft, padding: spacing.sm },
  noticeText: { ...typography.small, color: colors.ink },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
});
