import { ImageBackground, StyleSheet, Text, View } from "react-native";

import { useAppNavigation } from "../../platform/navigation/useAppNavigation";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { MetaRow, QuietButton, Surface } from "../../shared/ui/Primitives";
import { ScreenScaffold } from "../../shared/ui/ScreenScaffold";

const image = require("../../../assets/model-female-bob.webp");

export function ResultDetailScreen({ id }: { id: string }) {
  const navigation = useAppNavigation();
  return (
    <ScreenScaffold title="静态预览" lead="该页面仅验证结果路由和视觉承载，不表示 AI 任务已经执行或完成。">
      <ImageBackground source={image} resizeMode="cover" style={styles.stage} imageStyle={styles.stageImage}>
        <View style={styles.scrim} />
        <Text style={styles.stageIndex}>PREVIEW / STATIC</Text>
        <Text style={styles.stageTitle}>夜行机能{`\n`}设计方向</Text>
      </ImageBackground>
      <View style={styles.meta}>
        <Surface>
          <MetaRow label="结果参数" value={id} />
          <MetaRow label="AI 任务" value="未创建" />
          <MetaRow label="保存状态" value="未接入" />
        </Surface>
      </View>
      <QuietButton label="返回上一页" onPress={navigation.back} />
    </ScreenScaffold>
  );
}

const styles = StyleSheet.create({
  stage: { minHeight: 520, padding: spacing.lg, justifyContent: "space-between", borderRadius: radii.lg, overflow: "hidden" },
  stageImage: { borderRadius: radii.lg },
  scrim: { position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.3)" },
  stageIndex: { ...typography.utility, color: colors.inverse },
  stageTitle: { ...typography.display, color: colors.inverse },
  meta: { marginVertical: spacing.md },
});
