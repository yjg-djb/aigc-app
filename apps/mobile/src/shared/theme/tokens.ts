import { Platform } from "react-native";

export const colors = {
  loginCanvas: "#F8F9FC",
  brandViolet: "#8735FF",
  brandBlue: "#326DFF",
  brandCyan: "#00D4EA",
  brandTint: "#EDE8FF",
  canvas: "#F2F2F2",
  surface: "#FFFFFF",
  raisedSurface: "#F7F7F7",
  ink: "#111111",
  secondaryInk: "#303030",
  muted: "#666666",
  quiet: "#656565",
  softFill: "#ECECEC",
  studioStage: "#EAECED",
  subduedFill: "#E8E8E8",
  line: "rgba(0,0,0,0.09)",
  strongLine: "rgba(0,0,0,0.15)",
  scrim: "rgba(0,0,0,0.38)",
  deepScrim: "rgba(0,0,0,0.72)",
  imageShade: "rgba(0,0,0,0.24)",
  imageShadeStrong: "rgba(0,0,0,0.58)",
  inverseMuted: "rgba(255,255,255,0.72)",
  inverseQuiet: "rgba(255,255,255,0.56)",
  inverseControl: "rgba(255,255,255,0.14)",
  glass: "rgba(255,255,255,0.92)",
  darkGlass: "rgba(17,17,17,0.82)",
  relatedProductGlass: "rgba(70,78,92,0.64)",
  // Same hue, opaque: the expanded sheet must hide the caption and actions behind it.
  relatedProductSolid: "rgb(70,78,92)",
  inverse: "#FFFFFF",
  signal: "#B7B7B7",
  info: "#2563EB",
  infoSoft: "#EFF6FF",
  teal: "#0F766E",
  tealSoft: "#EDF8F6",
  gold: "#F59E0B",
  rose: "#E11D48",
  railLike: "#FE2C55",
  roseSoft: "#FFF1F2",
  success: "#17705A",
  successSoft: "#ECFDF5",
  warning: "#8A5B12",
} as const;

export const brandGradients = {
  loginLogoFeather: `linear-gradient(90deg, ${colors.loginCanvas} 0%, transparent 20%, transparent 80%, ${colors.loginCanvas} 100%), linear-gradient(180deg, ${colors.loginCanvas} 0%, transparent 22%, transparent 88%, ${colors.loginCanvas} 100%)`,
  primary: `linear-gradient(105deg, ${colors.brandViolet} 0%, ${colors.brandBlue} 55%, ${colors.brandCyan} 100%)`,
  background: `linear-gradient(135deg, ${colors.loginCanvas} 12%, ${colors.brandTint} 53%, ${colors.loginCanvas} 90%)`,
  story: "linear-gradient(180deg, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.08) 56%, rgba(0,0,0,0.7) 100%)",
} as const;

export const spacing = { xxs: 4, xs: 6, sm: 10, md: 16, lg: 20, xl: 28, xxl: 40 } as const;
export const productCards = { gutter: 8, gap: 8, radius: 18, imageAspectRatio: 1.14 } as const;
export const radii = { xs: 8, sm: 12, md: 16, lg: 20, xl: 24, xxl: 28, pill: 999 } as const;

// Shared image-to-canvas transition. Keep the centre and all image proportions intact.
export const canvasMedia = {
  surface: colors.surface,
  transparent: "rgba(255,255,255,0)",
  transition: spacing.md,
  generationBlur: 12,
  backgroundBlur: 12,
  edgeSample: 1,
  edgeOverlap: 1,
  // Exact edge pixels keep the photograph and extension in the same color plane.
  edgeBlur: 0,
  backgroundScale: 1,
} as const;

export const touchTargets = {
  minimum: Platform.OS === "android" ? 48 : 44,
  compactIconHitSlop: { top: 6, right: 6, bottom: 6, left: 6 },
  compactHeaderHitSlop: { top: 9, right: 8, bottom: 9, left: 8 },
} as const;

export const motion = {
  quickFeedback: 150,
  standardNavigation: 250,
  shareSheet: 280,
  designerLogoDraw: 2400,
  confirmSave: 650,
  canvasReveal: 360,
  canvasEdgeWait: 2000,
  generationSweep: 1500,
  thinkingDots: 480,
} as const;

const bodyFont = Platform.select({ ios: "PingFang SC", android: "sans-serif", default: "sans-serif" });

export const typography = {
  input: { fontFamily: bodyFont, fontSize: 16, lineHeight: 24, fontWeight: "400" as const },
  caption: { fontFamily: bodyFont, fontSize: 12, lineHeight: 18, fontWeight: "400" as const },
  display: { fontFamily: bodyFont, fontSize: 30, lineHeight: 36, fontWeight: "800" as const, letterSpacing: -0.7 },
  title: { fontFamily: bodyFont, fontSize: 22, lineHeight: 28, fontWeight: "800" as const, letterSpacing: -0.35 },
  heading: { fontFamily: bodyFont, fontSize: 17, lineHeight: 24, fontWeight: "700" as const },
  body: { fontFamily: bodyFont, fontSize: 15, lineHeight: 22, fontWeight: "400" as const },
  small: { fontFamily: bodyFont, fontSize: 13, lineHeight: 20, fontWeight: "400" as const },
  label: { fontFamily: bodyFont, fontSize: 13, lineHeight: 20, fontWeight: "700" as const, letterSpacing: 0 },
  utility: {
    fontFamily: bodyFont,
    fontSize: 13,
    lineHeight: 20,
    letterSpacing: 0,
  },
} as const;

export const shadows = {
  card: {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.055,
    shadowRadius: 24,
    elevation: 2,
  },
  navigation: {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.06,
    shadowRadius: 24,
    elevation: 12,
  },
} as const;
