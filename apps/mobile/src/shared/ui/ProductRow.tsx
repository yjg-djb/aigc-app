import type { ImageSourcePropType } from "react-native";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../theme/tokens";
import { formatMoney } from "../commerce/money.ts";

type ProductRowProps = {
  image: ImageSourcePropType;
  meta: string;
  onPress: () => void;
  price: number;
  title: string;
};

export function ProductRow({ image, meta, onPress, price, title }: ProductRowProps) {
  return (
    <Pressable accessibilityHint="打开商品详情" accessibilityLabel={`${title}，${meta}，${price.toLocaleString("zh-CN")}元`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <Image accessible={false} source={image} style={styles.image} />
      <View style={styles.copy}>
        <Text numberOfLines={1} style={styles.title}>{title}</Text>
        <Text numberOfLines={1} style={styles.meta}>{meta}</Text>
        <Text style={styles.price}>{formatMoney(price)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 104, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, paddingLeft: spacing.sm, paddingRight: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  image: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.subduedFill, resizeMode: "cover" },
  copy: { flex: 1, minWidth: 0, minHeight: 76, justifyContent: "center", gap: spacing.xxs },
  title: { ...typography.heading, color: colors.ink },
  meta: { ...typography.small, color: colors.muted },
  price: { ...typography.heading, color: colors.ink },
  pressed: { opacity: 0.62 },
});
