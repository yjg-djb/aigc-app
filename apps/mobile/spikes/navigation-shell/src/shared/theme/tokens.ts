import { Platform } from "react-native";

export const colors = {
  canvas: "#F4F4F4",
  surface: "#FFFFFF",
  ink: "#111111",
  secondaryInk: "#303030",
  muted: "#707070",
  quiet: "#A0A0A0",
  softFill: "#EEEEEE",
  inverse: "#FFFFFF",
  line: "rgba(0,0,0,0.09)",
  scrim: "rgba(0,0,0,0.34)",
  success: "#137A42",
  warning: "#9A5A00",
} as const;

export const spacing = {
  xs: 6,
  sm: 10,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export const radii = {
  sm: 10,
  md: 18,
  lg: 28,
  pill: 999,
} as const;

export const typography = {
  display: {
    fontSize: 38,
    lineHeight: 44,
    fontWeight: "800" as const,
    letterSpacing: -1.2,
  },
  title: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: "800" as const,
    letterSpacing: -0.5,
  },
  heading: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: "700" as const,
  },
  body: {
    fontSize: 16,
    lineHeight: 25,
    fontWeight: "400" as const,
  },
  label: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700" as const,
    letterSpacing: 1.2,
  },
  utility: {
    fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    fontSize: 12,
    lineHeight: 17,
  },
} as const;
