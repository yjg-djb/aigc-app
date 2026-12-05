import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { createOrderReviewsRepository, type PendingOrderReviewItem, type SubmittedOrderReviewItem } from "../../shared/commerce/orderReviewsRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

const STAR_LABELS = ["", "很不满意", "不太满意", "一般", "比较满意", "非常满意"] as const;

type Props = {
  readonly target: PendingOrderReviewItem | null;
  readonly onClose: () => void;
  readonly onSubmitted: (review: SubmittedOrderReviewItem) => void;
};

export function OrderReviewSheet({ target, onClose, onSubmitted }: Props) {
  const [busy, setBusy] = useState(false);
  return (
    <ConsumerSheet fit visible={Boolean(target)} onClose={() => { if (!busy) onClose(); }} title="发表评价">
      {target ? <OrderReviewForm key={target.orderItemId} target={target} busy={busy} setBusy={setBusy} onSubmitted={onSubmitted} /> : null}
    </ConsumerSheet>
  );
}

function OrderReviewForm({ target, busy, setBusy, onSubmitted }: {
  readonly target: PendingOrderReviewItem;
  readonly busy: boolean;
  readonly setBusy: (value: boolean) => void;
  readonly onSubmitted: (review: SubmittedOrderReviewItem) => void;
}) {
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const { active, client, isActive } = useScreenRequestGate(Boolean(binding));
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const needsForegroundCheckRef = useRef(false);
  const deferredSubmittedRef = useRef<SubmittedOrderReviewItem | null>(null);
  const submittedOnceRef = useRef(false);

  const deliverOnce = useCallback((review: SubmittedOrderReviewItem) => {
    if (submittedOnceRef.current) return;
    submittedOnceRef.current = true;
    keyRef.current = null;
    deferredSubmittedRef.current = null;
    needsForegroundCheckRef.current = false;
    onSubmitted(review);
  }, [onSubmitted]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setBusy(false);
    };
  }, [setBusy]);

  // Recover cleanly when returning to the foreground after an in-flight submit was interrupted or completed in background.
  useEffect(() => {
    if (!active) {
      if (inFlightRef.current) needsForegroundCheckRef.current = true;
      return;
    }
    if (deferredSubmittedRef.current) {
      setBusy(false);
      deliverOnce(deferredSubmittedRef.current);
      return;
    }
    if (!needsForegroundCheckRef.current || !binding || submittedOnceRef.current) {
      if (!inFlightRef.current) setBusy(false);
      return;
    }
    needsForegroundCheckRef.current = false;
    let cancelled = false;
    setBusy(true);
    setError(null);
    const repo = createOrderReviewsRepository(client, {
      publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
    });
    void (async () => {
      try {
        let cursor: string | null = null;
        for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
          const page = await repo.listSubmitted({ orderId: target.orderId, cursor, limit: 50 });
          if (cancelled || !mountedRef.current) return;
          const existing = page.items.find(item => item.orderItemId === target.orderItemId);
          if (existing) {
            setBusy(false);
            deliverOnce(existing);
            return;
          }
          if (!page.nextCursor || page.nextCursor === cursor) break;
          cursor = page.nextCursor;
        }
        if (!cancelled && mountedRef.current) {
          setBusy(false);
          setError("上次评价在后台中断，未确认是否提交成功，请点击「提交评价」按原请求重试。");
        }
      } catch {
        if (!cancelled && mountedRef.current) {
          setBusy(false);
          setError("回到前台后核对评价结果失败，可点击「提交评价」按原请求重试或先关闭。");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [active, binding, client, deliverOnce, setBusy, target.orderId, target.orderItemId]);

  async function submit() {
    if (!binding || busy || inFlightRef.current || submittedOnceRef.current) return;
    inFlightRef.current = true;
    needsForegroundCheckRef.current = false;
    setBusy(true);
    setError(null);
    try {
      keyRef.current ??= createSessionBoundIdempotencyKey(binding, "commerce-order-review");
      const repo = createOrderReviewsRepository(client, {
        publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
      });
      const review = await repo.submitReview(target.orderId, {
        orderItemId: target.orderItemId,
        rating,
        body,
        anonymous,
      }, keyRef.current);
      if (!mountedRef.current) return;
      if (!isActive()) {
        deferredSubmittedRef.current = review;
        return;
      }
      deliverOnce(review);
    } catch (cause) {
      if (!mountedRef.current) return;
      if (!isActive()) {
        needsForegroundCheckRef.current = true;
        return;
      }
      setError(isMobileApiError(cause) || cause instanceof Error ? cause.message : "评价提交失败，请重试。");
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.productStrip}>
          {target.productImage
            ? <RemoteImage uri={target.productImage} label={target.productName} usage="thumbnail" resizeMode="cover" style={styles.thumb} />
            : <View style={styles.thumb} />}
          <View style={styles.productCopy}>
            <Text numberOfLines={2} style={styles.productTitle}>{target.productName}</Text>
            <Text numberOfLines={1} style={styles.productMeta}>
              {target.variantName ? `${target.variantName} · ` : ""}{formatCommerceMoney(target.lineTotal, target.currency)}
            </Text>
          </View>
        </View>

        <View style={styles.starsRow}>
          <View style={styles.starsGroup}>
            {[1, 2, 3, 4, 5].map(score => (
              <Pressable
                key={score}
                accessibilityRole="button"
                accessibilityLabel={`${score} 星，${STAR_LABELS[score]}`}
                accessibilityState={{ selected: score <= rating }}
                disabled={busy}
                onPress={() => setRating(score)}
                hitSlop={touchTargets.compactIconHitSlop}
                style={({ pressed }) => [styles.starButton, pressed && styles.pressed]}
              >
                <Text style={[styles.starGlyph, score <= rating && styles.starGlyphActive]}>★</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.starLabel}>{STAR_LABELS[rating]}</Text>
        </View>

        <View style={styles.inputBox}>
          <TextInput
            accessibilityLabel="评价内容"
            editable={!busy}
            maxLength={500}
            multiline
            onChangeText={setBody}
            placeholder="写下你的使用感受（选填）"
            placeholderTextColor={colors.muted}
            style={styles.input}
            textAlignVertical="top"
            value={body}
          />
          <Text style={styles.counter}>{body.length}/500</Text>
        </View>

        {error ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: anonymous, disabled: busy }}
            disabled={busy}
            onPress={() => setAnonymous(value => !value)}
            style={styles.anonButton}
          >
            <View style={[styles.checkbox, anonymous && styles.checkboxChecked]}>
              {anonymous ? <Text style={styles.checkboxMark}>✓</Text> : null}
            </View>
            <Text style={styles.anonLabel}>匿名评价</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy, disabled: busy || !binding }}
            disabled={busy || !binding}
            onPress={() => void submit()}
            style={({ pressed }) => [styles.submitButton, (busy || !binding) && styles.disabled, pressed && !busy && styles.pressed]}
          >
            <Text style={styles.submitText}>{busy ? "提交中…" : "发布评价"}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.md },
  productStrip: { flexDirection: "row", alignItems: "center", gap: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, padding: spacing.sm },
  thumb: { width: 50, height: 50, borderRadius: radii.xs, backgroundColor: colors.softFill },
  productCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  productTitle: { ...typography.body, color: colors.ink, fontWeight: "700" },
  productMeta: { ...typography.caption, color: colors.muted },

  starsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  starsGroup: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  starButton: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  starGlyph: { fontSize: 28, lineHeight: 32, color: colors.subduedFill },
  starGlyphActive: { color: colors.ink },
  starLabel: { ...typography.small, color: colors.ink, fontWeight: "700" },

  inputBox: { borderRadius: radii.sm, backgroundColor: colors.raisedSurface, paddingHorizontal: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.xs },
  input: { minHeight: 96, ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
  counter: { ...typography.caption, color: colors.muted, textAlign: "right" },

  errorBox: { borderRadius: radii.sm, backgroundColor: colors.roseSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rose, padding: spacing.sm },
  errorText: { ...typography.small, color: colors.ink },

  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  anonButton: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  checkbox: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: colors.ink, borderColor: colors.ink },
  checkboxMark: { fontSize: 11, lineHeight: 13, color: colors.inverse, fontWeight: "800" },
  anonLabel: { ...typography.small, color: colors.secondaryInk, fontWeight: "600" },

  submitButton: { minHeight: touchTargets.minimum, minWidth: 120, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: spacing.lg, alignItems: "center", justifyContent: "center" },
  submitText: { ...typography.label, color: colors.inverse },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.65 },
});
