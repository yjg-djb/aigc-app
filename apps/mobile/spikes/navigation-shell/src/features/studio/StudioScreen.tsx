import { useState } from "react";
import { ImageBackground, Pressable, StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { PrimaryButton } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const models = {
  female: { label: "短发模特", source: require("../../../assets/model-female-bob.webp") },
  male: { label: "男装模特", source: require("../../../assets/model-male-east-asian.webp") },
} as const;

export function StudioScreen() {
  const navigation = useAppNavigation();
  const [selected, setSelected] = useState<keyof typeof models>("female");
  const model = models[selected];

  return (
    <ScreenScaffold title="展示" lead="在同一视觉舞台中切换人物与作品来源，验证本地状态不会污染路由状态。">
      <ImageBackground source={model.source} resizeMode="cover" style={styles.stage} imageStyle={styles.stageImage}>
        <View style={styles.stageScrim} />
        <View style={styles.stageTopline}>
          <Text style={styles.stageTag}>LOOK / 001</Text>
          <Text style={styles.stageTag}>{model.label}</Text>
        </View>
        <View>
          <Text style={styles.stageTitle}>城市夜行{`\n`}机能提案</Text>
          <Text style={styles.stageMeta}>静态人物图 · 未进行真实试穿或合成</Text>
        </View>
      </ImageBackground>

      <View accessibilityRole="tablist" style={styles.selector}>
        {(Object.keys(models) as Array<keyof typeof models>).map((key) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: selected === key }}
            key={key}
            onPress={() => setSelected(key)}
            style={[styles.selectorItem, selected === key && styles.selectorItemActive]}
          >
            <Text style={[styles.selectorText, selected === key && styles.selectorTextActive]}>{models[key].label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.action}>
        <PrimaryButton label="打开作品展示页" onPress={() => navigation.open("/result/look-001")} accessibilityHint="进入静态作品详情验证路由" />
      </View>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  stage: { minHeight: 520, borderRadius: radii.lg, overflow: "hidden", padding: spacing.lg, justifyContent: "space-between" },
  stageImage: { borderRadius: radii.lg },
  stageScrim: { position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.28)" },
  stageTopline: { flexDirection: "row", justifyContent: "space-between" },
  stageTag: { ...typography.utility, color: colors.inverse, fontWeight: "700" },
  stageTitle: { ...typography.display, color: colors.inverse },
  stageMeta: { ...typography.utility, color: colors.inverse, marginTop: spacing.sm },
  selector: { marginTop: spacing.md, padding: 4, flexDirection: "row", backgroundColor: colors.softFill, borderRadius: radii.pill },
  selectorItem: { minHeight: 44, flex: 1, alignItems: "center", justifyContent: "center", borderRadius: radii.pill },
  selectorItemActive: { backgroundColor: colors.surface },
  selectorText: { ...typography.body, color: colors.muted, fontWeight: "600" },
  selectorTextActive: { color: colors.ink },
  action: { marginTop: spacing.md },
});
