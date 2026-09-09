import { StyleSheet } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../../src/shared/theme/tokens";

export const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md, width: "100%", maxWidth: 600, alignSelf: "center" },
  card: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md, gap: spacing.sm },
  title: { ...typography.title, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.secondaryInk },
  note: { ...typography.small, color: colors.muted }, error: { ...typography.body, color: colors.warning },
  button: { minHeight: touchTargets.minimum, borderRadius: radii.sm, padding: spacing.sm, justifyContent: "center", backgroundColor: colors.ink },
  buttonText: { ...typography.heading, color: colors.inverse, textAlign: "center" }, disabled: { opacity: 0.5 }, pressed: { opacity: 0.7 },
  consent: { minHeight: touchTargets.minimum, paddingVertical: spacing.sm, justifyContent: "center" },
});
