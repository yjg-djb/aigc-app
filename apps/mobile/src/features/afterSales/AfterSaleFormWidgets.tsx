import { Pressable, ScrollView, Text, View } from "react-native";
import { colors } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import type { AfterSaleEvidenceDraftItem } from "./afterSaleDraftStore.ts";
import { MAX_EVIDENCE_PHOTOS, reasonOptions } from "./afterSalesFormOptions.ts";
import { afterSalesStyles as styles } from "./afterSalesStyles.ts";

export function AfterSaleEvidenceCard({
  photoRequired,
  evidenceItems,
  disabled,
  onPickPhoto,
  onRemovePhoto,
}: {
  readonly photoRequired: boolean;
  readonly evidenceItems: readonly AfterSaleEvidenceDraftItem[];
  readonly disabled: boolean;
  readonly onPickPhoto: () => void;
  readonly onRemovePhoto: (entry: AfterSaleEvidenceDraftItem, index: number) => void;
}) {
  return (
    <View testID="after-sale-evidence-card" style={styles.card}>
      <View style={styles.row}>
        <Text accessibilityRole="header" style={styles.sectionHeading}>
          上传图片凭证 {photoRequired ? <Text style={styles.requiredMark}>*</Text> : null}
        </Text>
        <View style={[styles.photoBadge, photoRequired ? styles.photoBadgeRequired : styles.photoBadgeOptional]}>
          <Text style={[styles.photoBadgeText, photoRequired ? styles.photoBadgeTextRequired : styles.photoBadgeTextOptional]}>
            {photoRequired ? "必填" : "选填（未发货免传）"}
          </Text>
        </View>
      </View>
      <Text style={styles.caption}>
        {photoRequired ? `清晰拍摄商品问题、吊牌或包装，最多 ${MAX_EVIDENCE_PHOTOS} 张` : "未发货前取消退款可免传图片凭证"}
      </Text>
      <View style={styles.photoGrid}>
        {evidenceItems.map((entry, index) => (
          <View key={`${entry.key}:${index}`} style={styles.photoTile}>
            <OutlineIcon name="image" size={18} color={colors.ink} />
            <Text numberOfLines={1} style={styles.photoName}>{entry.name}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`移除图片 ${entry.name}`}
              onPress={() => onRemovePhoto(entry, index)}
              style={styles.removePhoto}
            >
              <Text style={styles.removePhotoText}>×</Text>
            </Pressable>
          </View>
        ))}
        {evidenceItems.length < MAX_EVIDENCE_PHOTOS ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="添加图片凭证"
            disabled={disabled}
            onPress={onPickPhoto}
            style={({ pressed }) => [styles.addPhotoTile, pressed && styles.pressed]}
          >
            <OutlineIcon name="image" size={20} color={colors.muted} />
            <Text style={styles.addPhotoLabel}>添加照片 ({evidenceItems.length}/{MAX_EVIDENCE_PHOTOS})</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function AfterSaleReasonSheet({
  visible,
  reasonCode,
  onSelect,
  onClose,
}: {
  readonly visible: boolean;
  readonly reasonCode: string | null;
  readonly onSelect: (value: string) => void;
  readonly onClose: () => void;
}) {
  return (
    <ConsumerSheet fit title="选择申请原因" visible={visible} onClose={onClose}>
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={styles.reasonList}>
        {reasonOptions.map(option => {
          const selected = reasonCode === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => { onSelect(option.value); onClose(); }}
              style={({ pressed }) => [styles.reasonSheetItem, selected && styles.reasonSheetItemSelected, pressed && styles.pressed]}
            >
              <Text style={[styles.reasonSheetText, selected && styles.reasonSheetTextSelected]}>{option.label}</Text>
              {selected ? <Text style={styles.reasonCheck}>✓</Text> : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </ConsumerSheet>
  );
}
