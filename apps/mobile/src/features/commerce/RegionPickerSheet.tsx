import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { citiesOf, chinaRegions, districtsOf } from "../../shared/address/chinaRegions.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppModal, SheetSurface } from "../../shared/ui/AppModal";

/** Province, then city, then district; choosing the district completes the address region. */
export function RegionPickerSheet({ visible, onPick, onClose }: {
  readonly visible: boolean;
  readonly onPick: (province: string, city: string, district: string) => void;
  readonly onClose: () => void;
}) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions()), reduced = useReducedMotion();
  const [province, setProvince] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const close = () => { setProvince(null); setCity(null); onClose(); };
  const options = province === null ? chinaRegions.map(([name]) => name)
    : city === null ? citiesOf(province).map(([name]) => name) : districtsOf(province, city);
  const choose = (name: string) => {
    if (province === null) setProvince(name);
    else if (city === null) setCity(name);
    else { onPick(province, city, name); setProvince(null); setCity(null); }
  };
  const back = () => { if (city !== null) setCity(null); else setProvince(null); };
  const title = province === null ? "选择省份" : city === null ? "选择城市" : "选择区县";
  return <AppModal transparent visible={visible} animationType={reduced ? "none" : "slide"} onRequestClose={close}>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭地区选择" style={styles.scrim} onPress={close} />
      <SheetSurface accessibilityViewIsModal style={[styles.sheet, { maxHeight: layout.compactSheetMaxHeight }]}>
        <View style={styles.header}>
          {province !== null ? <Pressable accessibilityRole="button" accessibilityLabel="返回上一级" onPress={back} style={styles.headerAction}><Text style={styles.headerActionText}>‹ 上一级</Text></Pressable> : <View style={styles.headerAction} />}
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={close} style={styles.headerAction}><Text style={[styles.headerActionText, styles.right]}>取消</Text></Pressable>
        </View>
        {province !== null ? <Text style={styles.path}>{[province, city].filter(Boolean).join(" › ")}</Text> : null}
        <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
          {options.map(name => <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} onPress={() => choose(name)}
            style={({ pressed }) => [styles.option, pressed && styles.pressed]}><Text style={styles.optionText}>{name}</Text><Text style={styles.chevron}>›</Text></Pressable>)}
        </ScrollView>
      </SheetSurface>
    </View>
  </AppModal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { width: "100%", maxWidth: 600, alignSelf: "center", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, overflow: "hidden" },
  header: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  headerAction: { minWidth: 72, minHeight: touchTargets.minimum, justifyContent: "center" },
  headerActionText: { ...typography.label, color: colors.secondaryInk }, right: { textAlign: "right" },
  title: { ...typography.heading, color: colors.ink },
  path: { ...typography.small, color: colors.muted, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  list: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl },
  option: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  optionText: { ...typography.body, color: colors.ink }, chevron: { ...typography.heading, color: colors.muted },
  pressed: { backgroundColor: colors.softFill },
});
