import { StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { PrimaryButton, SectionTitle, Surface } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const promptChips = ["未来东方", "极简机能", "自然纹理"];

export function CreateScreen() {
  const navigation = useAppNavigation();

  return (
    <ScreenScaffold title="创作" lead="把一句描述整理成可继续编辑的设计方向。此页不执行真实 AI 生成。">
      <View style={styles.stage}>
        <Text style={styles.stageIndex}>COMPOSER / 01</Text>
        <View>
          <Text style={styles.stageTitle}>你想创造什么？</Text>
          <Text style={styles.prompt}>“以雪线与熔岩为灵感，设计一件适合城市夜行的机能外套。”</Text>
        </View>
        <View style={styles.chips}>
          {promptChips.map((chip) => <Text key={chip} style={styles.chip}>{chip}</Text>)}
        </View>
      </View>

      <View style={styles.action}>
        <PrimaryButton label="查看静态设计预览" onPress={() => navigation.open("/result/concept-001")} accessibilityHint="打开静态结果页验证 push 导航，不会触发 AI 生成" />
      </View>

      <SectionTitle eyebrow="CREATION STEPS" title="创作路径预览" />
      <Surface>
        {[
          ["01", "描述与参考", "当前静态步骤"],
          ["02", "设计方向", "未接入生成服务"],
          ["03", "落到商品", "未接入商品 API"],
        ].map(([index, label, state]) => (
          <View key={index} style={styles.step}>
            <Text style={styles.stepIndex}>{index}</Text>
            <View style={styles.stepCopy}>
              <Text style={styles.stepLabel}>{label}</Text>
              <Text style={styles.stepState}>{state}</Text>
            </View>
          </View>
        ))}
      </Surface>
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  stage: { minHeight: 390, backgroundColor: colors.ink, borderRadius: radii.lg, padding: spacing.lg, justifyContent: "space-between" },
  stageIndex: { ...typography.utility, color: colors.quiet },
  stageTitle: { ...typography.title, color: colors.inverse, marginBottom: spacing.lg },
  prompt: { fontSize: 21, lineHeight: 32, fontWeight: "600", color: colors.inverse },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { ...typography.utility, color: colors.inverse, borderWidth: 1, borderColor: "rgba(255,255,255,0.3)", borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  action: { marginTop: spacing.md },
  step: { minHeight: 74, flexDirection: "row", alignItems: "center", gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  stepIndex: { ...typography.utility, color: colors.muted, width: 28 },
  stepCopy: { flex: 1 },
  stepLabel: { ...typography.body, color: colors.ink, fontWeight: "700" },
  stepState: { ...typography.utility, color: colors.muted, marginTop: 2 },
});
