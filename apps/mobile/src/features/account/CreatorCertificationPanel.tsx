import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { mobileApi } from "../../shared/api/mobileApi.ts";
import {
  getConsumerTrust,
  submitCreatorCertification,
  type ConsumerTrustSnapshot,
} from "../../shared/account/trustRepository.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";

const SPECIALTY_PRESETS = ["服装设计", "首饰配饰", "3D打印造型", "电子外壳", "汽车装饰", "家居器物", "礼物定制"] as const;

export function CreatorCertificationPanel({
  sessionBinding,
  initialSnapshot = null,
  onOpenRealName,
  onUpdated,
}: {
  readonly sessionBinding: string;
  readonly initialSnapshot?: ConsumerTrustSnapshot | null;
  readonly onOpenRealName: () => void;
  readonly onUpdated?: (snapshot: ConsumerTrustSnapshot) => void;
}) {
  const [snapshotState, setSnapshotState] = useState<{ readonly binding: string; readonly data: ConsumerTrustSnapshot } | null>(() =>
    initialSnapshot ? { binding: sessionBinding, data: initialSnapshot } : null,
  );
  const snapshot = snapshotState?.binding === sessionBinding ? snapshotState.data : null;
  const [loading, setLoading] = useState(true);
  const showInitialLoading = useDelayedFlag(loading && !snapshot, 250);
  const [displayTitle, setDisplayTitle] = useState(initialSnapshot?.creator.display_title ?? "");
  const [bio, setBio] = useState(initialSnapshot?.creator.bio ?? "");
  const [specialties, setSpecialties] = useState<string[]>(initialSnapshot?.creator.specialties.length ? [...initialSnapshot.creator.specialties] : []);
  const [portfolioNote, setPortfolioNote] = useState(initialSnapshot?.creator.portfolio_note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const hydratedBindingRef = useRef<string | null>(initialSnapshot ? sessionBinding : null);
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
      if (hydratedBindingRef.current !== sessionBinding) {
        hydratedBindingRef.current = sessionBinding;
        setDisplayTitle(data.creator.display_title ?? "");
        setBio(data.creator.bio ?? "");
        setSpecialties(data.creator.specialties.length ? [...data.creator.specialties] : []);
        setPortfolioNote(data.creator.portfolio_note ?? "");
      }
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "无法读取创作者认证状态，请稍后重试。");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [sessionBinding]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleSpecialty = (tag: string) => {
    setSpecialties(current => current.includes(tag) ? current.filter(v => v !== tag) : current.length >= 6 ? current : [...current, tag]);
  };

  const submit = async () => {
    setError(null);
    setNotice(null);
    if (displayTitle.trim().length < 2) {
      setError("请填写认证创作者头衔（至少 2 个字）。");
      return;
    }
    if (bio.trim().length < 8) {
      setError("请填写个人创作简介（至少 8 个字）。");
      return;
    }
    if (specialties.length < 1) {
      setError("请至少选择 1 个擅长方向。");
      return;
    }
    setBusy(true);
    try {
      const next = await submitCreatorCertification(mobileApi, sessionBinding, {
        display_title: displayTitle.trim(),
        bio: bio.trim(),
        specialties,
        portfolio_note: portfolioNote.trim(),
      });
      if (!mountedRef.current) return;
      setSnapshotState({ binding: sessionBinding, data: next });
      onUpdatedRef.current?.(next);
      setNotice("个人创作者认证申请已提交，平台审核通过后将展示认证徽章。");
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : "创作者认证提交失败，请重试。");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  if (!snapshot && loading) {
    if (!showInitialLoading) return null;
    return (
      <View style={styles.card}>
        <ActivityIndicator color={colors.info} />
        <Text style={styles.muted}>正在读取个人创作者认证信息…</Text>
      </View>
    );
  }

  if (!snapshot && error) {
    return (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>暂时无法读取创作者认证信息</Text>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}>
          <Text style={styles.primaryBtnText}>重新加载</Text>
        </Pressable>
      </View>
    );
  }

  const isL2 = snapshot?.identity.status === "approved";
  const creator = snapshot?.creator;
  const status = creator?.status ?? "none";
  const canSubmit = isL2 && (status === "none" || status === "rejected");

  return (
    <View style={styles.wrap}>
      <View style={styles.infoStrip}>
        <Text style={styles.infoStripText}>面向个人原创设计师与创作者，无需营业执照，审核通过后展示认证徽章</Text>
      </View>

      {error ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}
      {notice ? <View accessibilityLiveRegion="polite" style={styles.noticeBox}><Text style={styles.noticeText}>{notice}</Text></View> : null}

      {!isL2 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>需先完成实名认证</Text>
          <Text style={styles.muted}>为保障原创作品署名权与社区信任，申请个人创作者认证前需先完成实名认证。</Text>
          <Pressable accessibilityRole="button" onPress={onOpenRealName} style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}>
            <Text style={styles.primaryBtnText}>前往实名认证</Text>
          </Pressable>
        </View>
      ) : null}

      {creator && status !== "none" ? (
        <View style={styles.card}>
          <View style={styles.statusHeader}>
            <Text style={styles.sectionTitle}>{status === "approved" ? "认证创作者" : status === "pending" ? "审核中" : "未通过审核"}</Text>
            <View style={[styles.badge, status === "approved" ? styles.badgeOk : status === "pending" ? styles.badgePending : styles.badgeReject]}>
              <Text style={[styles.badgeText, status === "approved" ? styles.badgeOkText : status === "pending" ? styles.badgePendingText : styles.badgeRejectText]}>
                {status === "approved" ? "已认证" : status === "pending" ? "审核中" : "未通过"}
              </Text>
            </View>
          </View>
          <Text style={styles.infoTitle}>{creator.display_title}</Text>
          <Text style={styles.muted}>{creator.bio}</Text>
          {creator.specialties.length ? (
            <View style={styles.chipRow}>
              {creator.specialties.map(tag => <View key={tag} style={styles.chipActive}><Text style={styles.chipActiveText}>{tag}</Text></View>)}
            </View>
          ) : null}
          {creator.reject_reason ? (
            <View style={styles.errorBox}><Text style={styles.errorText}>驳回说明：{creator.reject_reason}</Text></View>
          ) : null}
          {status === "pending" ? (
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: loading }} disabled={loading} onPress={() => void load()} style={({ pressed }) => [styles.secondaryBtn, loading && styles.disabled, pressed && !loading && styles.pressed]}>
              <Text style={styles.secondaryBtnText}>{loading ? "正在刷新…" : "刷新审核状态"}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {canSubmit ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{status === "rejected" ? "修改并重新申请" : "提交创作者认证资料"}</Text>
          <Text style={styles.fieldLabel}>认证头衔 / 称号</Text>
          <TextInput
            accessibilityLabel="创作者头衔"
            value={displayTitle}
            onChangeText={setDisplayTitle}
            placeholder="如：独立机能服设计师 / 3D首饰创作者"
            placeholderTextColor={colors.quiet}
            maxLength={40}
            editable={!busy}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>擅长方向（可多选，最多 6 项）</Text>
          <View style={styles.chipRow}>
            {SPECIALTY_PRESETS.map(tag => {
              const selected = specialties.includes(tag);
              return (
                <Pressable
                  key={tag}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => toggleSpecialty(tag)}
                  style={[styles.chip, selected && styles.chipActive]}
                >
                  <Text style={selected ? styles.chipActiveText : styles.chipText}>{tag}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>个人创作简介（8–400 字）</Text>
          <TextInput
            accessibilityLabel="个人创作简介"
            value={bio}
            onChangeText={setBio}
            placeholder="介绍您的设计风格、擅长品类与原创定制经验"
            placeholderTextColor={colors.quiet}
            multiline
            maxLength={400}
            editable={!busy}
            style={[styles.input, styles.multiline]}
          />

          <Text style={styles.fieldLabel}>代表作 / 创作经历说明（选填）</Text>
          <TextInput
            accessibilityLabel="代表作说明"
            value={portfolioNote}
            onChangeText={setPortfolioNote}
            placeholder="可填写站内公开作品标题或过往原创设计经历"
            placeholderTextColor={colors.quiet}
            multiline
            maxLength={500}
            editable={!busy}
            style={[styles.input, styles.multiline]}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => void submit()}
            style={({ pressed }) => [styles.primaryBtn, busy && styles.disabled, pressed && !busy && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{busy ? "正在提交…" : "提交创作者认证申请"}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm + 2 },
  infoStrip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  infoStripText: { ...typography.small, color: colors.secondaryInk },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  statusHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radii.pill },
  badgeOk: { backgroundColor: "#ECFDF5" },
  badgePending: { backgroundColor: "#EFF6FF" },
  badgeReject: { backgroundColor: "#FFF1F2" },
  badgeText: { ...typography.caption, fontWeight: "700" },
  badgeOkText: { color: "#059669" },
  badgePendingText: { color: "#1D4ED8" },
  badgeRejectText: { color: "#E11D48" },
  infoTitle: { ...typography.heading, color: colors.ink },
  muted: { ...typography.small, color: colors.muted, lineHeight: 19 },
  fieldLabel: { ...typography.label, color: colors.ink, marginTop: spacing.xs },
  input: { minHeight: 48, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  multiline: { minHeight: 88, textAlignVertical: "top", paddingVertical: spacing.sm },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.pill, backgroundColor: colors.softFill },
  chipActive: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.pill, backgroundColor: colors.ink },
  chipText: { ...typography.small, color: colors.secondaryInk },
  chipActiveText: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  primaryBtn: { minHeight: 48, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: spacing.xs },
  primaryBtnText: { ...typography.label, color: colors.inverse, fontWeight: "800" },
  secondaryBtn: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center", marginTop: spacing.xs },
  secondaryBtnText: { ...typography.label, color: colors.ink, fontWeight: "700" },
  errorBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm },
  errorText: { ...typography.small, color: colors.rose },
  noticeBox: { borderRadius: radii.md, backgroundColor: colors.infoSoft, padding: spacing.sm },
  noticeText: { ...typography.small, color: colors.ink },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
});
