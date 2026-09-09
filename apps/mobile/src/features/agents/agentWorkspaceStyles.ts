import { StyleSheet } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { width: "100%", maxWidth: 720, alignSelf: "center", padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  group: { gap: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: radii.xl, padding: spacing.lg, gap: spacing.md },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  back: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  title: { ...typography.heading, color: colors.ink, flex: 1 },
  heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.body, color: colors.muted },
  small: { ...typography.small, color: colors.muted },
  error: { ...typography.body, color: colors.warning },
  input: { ...typography.body, color: colors.ink, minHeight: touchTargets.minimum, padding: spacing.sm, borderWidth: 1, borderColor: colors.quiet, borderRadius: radii.sm },
  multiline: { minHeight: touchTargets.minimum * 2, textAlignVertical: "top" },
  action: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", padding: spacing.sm, backgroundColor: colors.ink, borderRadius: radii.sm },
  actionText: { ...typography.body, fontWeight: "700", color: colors.inverse, textAlign: "center" },
  secondary: { backgroundColor: colors.softFill }, secondaryText: { color: colors.ink },
  disabled: { opacity: 0.45 }, pressed: { opacity: 0.78 },
  image: { width: "100%", aspectRatio: 1, backgroundColor: colors.raisedSurface, borderRadius: radii.md },
});
