import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { pickAlbumFile, readAlbumImageBytes } from "../../platform/media/materials/albumPicker.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import {
  getConsumerTrust,
  submitRealNameVerification,
  uploadRealNameFile,
  type ConsumerTrustSnapshot,
} from "../../shared/account/trustRepository.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";

const ID_18_RE = /^\d{17}[\dX]$/u;

export function RealNameVerificationPanel({
  sessionBinding,
  onUpdated,
  onOpenCreator,
}: {
  readonly sessionBinding: string;
  readonly onUpdated?: (snapshot: ConsumerTrustSnapshot) => void;
  readonly onOpenCreator?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<ConsumerTrustSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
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
      setSnapshot(data);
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
    setUploading(purpose);
    setError(null);
    try {
      const file = await pickAlbumFile(true);
      if (!file || !mountedRef.current) return;
      const bytes = await readAlbumImageBytes(file);
      if (!mountedRef.current) return;
      const uploaded = await uploadRealNameFile(mobileApi, sessionBinding, purpose, bytes, file.contentType, file.name);
      if (!mountedRef.current) return;
      if (purpose === "id_front") {
        setFrontFileId(uploaded.id);
        setFrontFileName(uploaded.file_name);
      } else {
        setBackFileId(uploaded.id);
        setBackFileName(uploaded.file_name);
      }
      setNotice(purpose === "id_front" ? "身份证人像面已加密上传" : "身份证国徽面已加密上传");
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
      setError("请先勾选同意实名认证与个人信息脱敏保护说明。");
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
      setSnapshot(next);
      onUpdatedRef.current?.(next);
      setRealName("");
      setIdNumber("");
      setNotice(next.identity.status === "approved" ? "实名认证已通过，每月免费 AI 额度已即时升级。" : "实名认证资料已提交，平台审核通过后将立即升级额度与权益。");
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "实名认证提交失败，请核对信息后重试。");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.card}>
        <ActivityIndicator color={colors.info} />
        <Text style={styles.muted}>正在读取实名认证与 AI 额度信息…</Text>
      </View>
    );
  }

  if (!snapshot && error) {
    return (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>暂时无法读取实名认证信息</Text>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}>
          <Text style={styles.primaryBtnText}>重新加载</Text>
        </Pressable>
      </View>
    );
  }

  const identity = snapshot?.identity;
  const quota = snapshot?.ai_quota;
  const status = identity?.status ?? "unverified";
  const canSubmit = status === "unverified" || status === "rejected";
  const l1Limit = quota?.unverified_monthly_limit ?? 10;
  const l2Limit = quota?.verified_monthly_limit ?? 30;

  return (
    <View style={styles.wrap}>
      <View style={styles.bannerCard}>
        <View style={styles.bannerTop}>
          <Text style={styles.bannerTitle}>{status === "approved" ? "已完成实名认证（L2）" : status === "pending" ? "实名认证审核中" : "实名认证（选填 · 推荐）"}</Text>
          <View style={[styles.badge, status === "approved" ? styles.badgeOk : status === "pending" ? styles.badgePending : styles.badgeNeutral]}>
            <Text style={[styles.badgeText, status === "approved" && styles.badgeTextOk]}>
              {status === "approved" ? "L2 已认证" : status === "pending" ? "审核中" : status === "rejected" ? "需重新提交" : "L1 未实名"}
            </Text>
          </View>
        </View>
        <Text style={styles.bannerBody}>
          普通浏览和购物无需实名。完成实名后，每月免费 AI 创作/展示额度将从 {l1Limit} 次自动提升至 {l2Limit} 次，并可申请个人创作者认证、享受更顺畅的评价直发与售后通道。
        </Text>
        {quota ? (
          <View style={styles.quotaRow}>
            <Text style={styles.quotaLabel}>本月免费 AI 额度（{quota.month}）</Text>
            <Text style={styles.quotaValue}>剩余 {quota.monthly_remaining} / {quota.monthly_limit} 次</Text>
          </View>
        ) : null}
      </View>

      {error ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}
      {notice ? <View accessibilityLiveRegion="polite" style={styles.noticeBox}><Text style={styles.noticeText}>{notice}</Text></View> : null}

      {identity && status !== "unverified" ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>认证档案（已脱敏展示）</Text>
          <View style={styles.infoRow}><Text style={styles.infoLabel}>认证姓名</Text><Text style={styles.infoValue}>{identity.masked_real_name ?? "—"}</Text></View>
          <View style={styles.infoRow}><Text style={styles.infoLabel}>证件号码</Text><Text style={styles.infoValue}>{identity.masked_id_number ?? "—"}</Text></View>
          {identity.reject_reason ? (
            <View style={styles.rejectBox}>
              <Text style={styles.rejectTitle}>审核未通过原因</Text>
              <Text style={styles.rejectBody}>{identity.reject_reason}</Text>
            </View>
          ) : null}
          {status === "approved" && onOpenCreator ? (
            <Pressable accessibilityRole="button" onPress={onOpenCreator} style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
              <Text style={styles.secondaryBtnText}>查看 / 申请个人创作者认证</Text>
            </Pressable>
          ) : null}
          {status === "pending" ? (
            <Pressable accessibilityRole="button" onPress={() => void load()} style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
              <Text style={styles.secondaryBtnText}>刷新审核状态</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {canSubmit ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{status === "rejected" ? "修改并重新提交实名资料" : "填写实名资料"}</Text>
          <Text style={styles.hint}>仅保存脱敏显示信息与不可逆哈希指纹，证件照仅限平台授权审核员加密核验，绝不公开。</Text>

          <Text style={styles.fieldLabel}>真实姓名</Text>
          <TextInput
            accessibilityLabel="真实姓名"
            value={realName}
            onChangeText={setRealName}
            placeholder="请输入身份证上的姓名"
            placeholderTextColor={colors.quiet}
            maxLength={40}
            editable={!busy}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>18 位居民身份证号</Text>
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

          <Text style={styles.fieldLabel}>证件照片（选填，用于加速人工核验）</Text>
          <View style={styles.docRow}>
            <Pressable
              accessibilityRole="button"
              disabled={busy || uploading !== null}
              onPress={() => void uploadDoc("id_front")}
              style={({ pressed }) => [styles.docBtn, frontFileId && styles.docBtnDone, pressed && styles.pressed]}
            >
              <Text style={styles.docBtnTitle}>{uploading === "id_front" ? "上传中…" : frontFileId ? "已传人像面" : "上传人像面"}</Text>
              <Text numberOfLines={1} style={styles.docBtnSub}>{frontFileName ?? "仅加密核验"}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy || uploading !== null}
              onPress={() => void uploadDoc("id_back")}
              style={({ pressed }) => [styles.docBtn, backFileId && styles.docBtnDone, pressed && styles.pressed]}
            >
              <Text style={styles.docBtnTitle}>{uploading === "id_back" ? "上传中…" : backFileId ? "已传国徽面" : "上传国徽面"}</Text>
              <Text numberOfLines={1} style={styles.docBtnSub}>{backFileName ?? "仅加密核验"}</Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent }}
            onPress={() => setConsent(v => !v)}
            style={styles.consentRow}
          >
            <View style={[styles.checkbox, consent && styles.checkboxChecked]}>
              {consent ? <Text style={styles.checkMark}>✓</Text> : null}
            </View>
            <Text style={styles.consentText}>我确认本人自愿提交真实身份信息，授权平台用于实名核验、AI 额度升级及账号安全保护。</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => void submit()}
            style={({ pressed }) => [styles.primaryBtn, busy && styles.disabled, pressed && !busy && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{busy ? "正在提交…" : "提交实名认证"}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  bannerCard: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md, gap: spacing.xs },
  bannerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  bannerTitle: { ...typography.heading, color: colors.inverse, flex: 1 },
  bannerBody: { ...typography.small, color: colors.inverseMuted, lineHeight: 20 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill },
  badgeOk: { backgroundColor: colors.teal },
  badgePending: { backgroundColor: colors.warning },
  badgeNeutral: { backgroundColor: colors.inverseControl },
  badgeText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  badgeTextOk: { color: colors.inverse },
  quotaRow: { marginTop: spacing.xs, paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.inverseControl, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  quotaLabel: { ...typography.small, color: colors.inverseMuted },
  quotaValue: { ...typography.label, color: colors.inverse, fontWeight: "800" },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  hint: { ...typography.small, color: colors.muted, lineHeight: 19 },
  muted: { ...typography.small, color: colors.muted },
  fieldLabel: { ...typography.label, color: colors.ink, marginTop: spacing.xs },
  input: { minHeight: 46, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, paddingHorizontal: spacing.sm, ...typography.body, color: colors.ink },
  docRow: { flexDirection: "row", gap: spacing.sm },
  docBtn: { flex: 1, minHeight: 62, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center", padding: spacing.xs, gap: 2 },
  docBtnDone: { borderColor: colors.teal, backgroundColor: colors.infoSoft },
  docBtnTitle: { ...typography.label, color: colors.ink },
  docBtnSub: { ...typography.caption, color: colors.muted },
  consentRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, marginTop: spacing.xs },
  checkbox: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", marginTop: 2 },
  checkboxChecked: { backgroundColor: colors.ink, borderColor: colors.ink },
  checkMark: { color: colors.inverse, fontSize: 12, fontWeight: "800" },
  consentText: { ...typography.small, color: colors.secondaryInk, flex: 1, lineHeight: 19 },
  primaryBtn: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: spacing.xs },
  primaryBtnText: { ...typography.label, color: colors.inverse, fontWeight: "800" },
  secondaryBtn: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center", marginTop: spacing.xs },
  secondaryBtnText: { ...typography.label, color: colors.ink },
  infoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  infoLabel: { ...typography.small, color: colors.muted },
  infoValue: { ...typography.label, color: colors.ink },
  rejectBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm, gap: 4 },
  rejectTitle: { ...typography.label, color: colors.rose },
  rejectBody: { ...typography.small, color: colors.rose },
  errorBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm },
  errorText: { ...typography.small, color: colors.rose },
  noticeBox: { borderRadius: radii.md, backgroundColor: colors.infoSoft, padding: spacing.sm },
  noticeText: { ...typography.small, color: colors.ink },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
});
