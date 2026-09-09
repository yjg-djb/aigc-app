import { StyleSheet, View } from "react-native";
import { FigmaIcon, type FigmaIconName } from "./FigmaIcon";

export type AppIconName =
  | "back"
  | "bookmark"
  | "cart"
  | "check"
  | "chevron-down"
  | "chevron-right"
  | "chevron-up"
  | "close"
  | "comment"
  | "favorite"
  | "minus"
  | "music"
  | "play"
  | "plus"
  | "share";

export function AppIcon({ name, color, size = 20, filled = false }: {
  name: AppIconName;
  color: string;
  size?: number;
  filled?: boolean;
}) {
  const exported: Partial<Record<AppIconName, FigmaIconName>> = {
    back: "back", bookmark: "star", favorite: "like", comment: "comment", cart: "cart", share: "share", "chevron-up": "chevron-up",
  };
  const asset = exported[name];
  if (asset) return <FigmaIcon name={asset} color={color} size={size} />;
  const stroke = Math.max(1.5, size / 11);
  const line = { backgroundColor: color, borderRadius: stroke, height: stroke } as const;

  if (name === "plus" || name === "minus") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.centeredLine, line, { left: size * 0.15, top: (size - stroke) / 2, width: size * 0.7 }]} />
        {name === "plus" ? <View style={[styles.centeredLine, line, { left: size * 0.15, top: (size - stroke) / 2, width: size * 0.7, transform: [{ rotate: "90deg" }] }]} /> : null}
      </View>
    );
  }

  if (name === "close") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.centeredLine, line, { left: size * 0.14, top: (size - stroke) / 2, width: size * 0.72, transform: [{ rotate: "45deg" }] }]} />
        <View style={[styles.centeredLine, line, { left: size * 0.14, top: (size - stroke) / 2, width: size * 0.72, transform: [{ rotate: "-45deg" }] }]} />
      </View>
    );
  }

  if (name === "check") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.centeredLine, line, { left: size * 0.12, top: size * 0.53, width: size * 0.38, transform: [{ rotate: "45deg" }] }]} />
        <View style={[styles.centeredLine, line, { left: size * 0.34, top: size * 0.45, width: size * 0.58, transform: [{ rotate: "-45deg" }] }]} />
      </View>
    );
  }

  if (name === "back" || name === "chevron-right") {
    const direction = name === "back" ? "-45deg" : "45deg";
    const reverse = name === "back" ? "45deg" : "-45deg";
    const left = name === "back" ? size * 0.28 : size * 0.2;
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.centeredLine, line, { left, top: size * 0.34, width: size * 0.55, transform: [{ rotate: direction }] }]} />
        <View style={[styles.centeredLine, line, { left, top: size * 0.62, width: size * 0.55, transform: [{ rotate: reverse }] }]} />
      </View>
    );
  }

  if (name === "chevron-down" || name === "chevron-up") {
    const first = name === "chevron-down" ? "45deg" : "-45deg";
    const second = name === "chevron-down" ? "-45deg" : "45deg";
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.centeredLine, line, { left: size * 0.18, top: size * 0.48, width: size * 0.48, transform: [{ rotate: first }] }]} />
        <View style={[styles.centeredLine, line, { left: size * 0.43, top: size * 0.48, width: size * 0.48, transform: [{ rotate: second }] }]} />
      </View>
    );
  }

  if (name === "play") {
    return (
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{
          width: 0,
          height: 0,
          borderTopWidth: size * 0.42,
          borderBottomWidth: size * 0.42,
          borderLeftWidth: size * 0.7,
          borderTopColor: "transparent",
          borderBottomColor: "transparent",
          borderLeftColor: color,
        }}
      />
    );
  }

  if (name === "bookmark") {
    return (
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{
          width: size * 0.66,
          height: size * 0.82,
          borderRadius: size * 0.08,
          borderWidth: stroke,
          borderColor: color,
          backgroundColor: filled ? color : "transparent",
        }}
      >
        <View style={[styles.bookmarkNotch, { borderLeftWidth: size * 0.22, borderRightWidth: size * 0.22, borderBottomWidth: size * 0.2, borderBottomColor: filled ? "transparent" : color }]} />
      </View>
    );
  }

  if (name === "favorite") {
    const part = {
      borderColor: color,
      borderWidth: stroke,
      backgroundColor: filled ? color : "transparent",
    } as const;
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, transform: [{ rotate: "-45deg" }] }}>
        <View style={[styles.heartCore, part, { left: size * 0.25, top: size * 0.34, width: size * 0.5, height: size * 0.5 }]} />
        <View style={[styles.heartRound, part, { left: size * 0.25, top: size * 0.12, width: size * 0.5, height: size * 0.5, borderRadius: size * 0.25 }]} />
        <View style={[styles.heartRound, part, { left: size * 0.47, top: size * 0.34, width: size * 0.5, height: size * 0.5, borderRadius: size * 0.25 }]} />
      </View>
    );
  }

  if (name === "comment") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.commentBody, { borderColor: color, borderWidth: stroke, left: size * 0.1, top: size * 0.12, width: size * 0.8, height: size * 0.62, borderRadius: size * 0.18 }]} />
        <View style={[styles.commentTail, { borderColor: color, borderLeftWidth: stroke, borderBottomWidth: stroke, left: size * 0.22, top: size * 0.62, width: size * 0.24, height: size * 0.24 }]} />
      </View>
    );
  }

  if (name === "music") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.musicStem, { backgroundColor: color, left: size * 0.58, top: size * 0.12, width: stroke, height: size * 0.6 }]} />
        <View style={[styles.musicBeam, { backgroundColor: color, left: size * 0.58, top: size * 0.12, width: size * 0.28, height: stroke, transform: [{ rotate: "14deg" }] }]} />
        <View style={[styles.musicDot, { backgroundColor: color, left: size * 0.24, top: size * 0.62, width: size * 0.42, height: size * 0.3, borderRadius: size * 0.2 }]} />
      </View>
    );
  }

  if (name === "cart") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.cartHandle, { borderColor: color, borderWidth: stroke, width: size * 0.25, height: size * 0.18 }]} />
        <View style={[styles.cartBody, { borderColor: color, borderWidth: stroke, left: size * 0.18, top: size * 0.22, width: size * 0.66, height: size * 0.48 }]} />
        <View style={[styles.cartWheel, { backgroundColor: color, left: size * 0.3, top: size * 0.78, width: stroke * 1.8, height: stroke * 1.8, borderRadius: stroke }]} />
        <View style={[styles.cartWheel, { backgroundColor: color, left: size * 0.68, top: size * 0.78, width: stroke * 1.8, height: stroke * 1.8, borderRadius: stroke }]} />
      </View>
    );
  }

  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <View style={[styles.shareTray, { borderColor: color, borderWidth: stroke, left: size * 0.14, top: size * 0.42, width: size * 0.72, height: size * 0.48 }]} />
      <View style={[styles.shareStem, { backgroundColor: color, left: (size - stroke) / 2, top: size * 0.12, width: stroke, height: size * 0.5 }]} />
      <View style={[styles.centeredLine, line, { left: size * 0.35, top: size * 0.16, width: size * 0.34, transform: [{ rotate: "-45deg" }] }]} />
      <View style={[styles.centeredLine, line, { left: size * 0.49, top: size * 0.16, width: size * 0.34, transform: [{ rotate: "45deg" }] }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  centeredLine: { position: "absolute" },
  bookmarkNotch: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: -1,
    width: 0,
    height: 0,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
  },
  cartHandle: { position: "absolute", left: 0, top: 0, borderRightWidth: 0, borderBottomWidth: 0 },
  cartBody: { position: "absolute", borderRadius: 3 },
  cartWheel: { position: "absolute" },
  shareTray: { position: "absolute", borderTopWidth: 0, borderRadius: 4 },
  shareStem: { position: "absolute", borderRadius: 2 },
  heartCore: { position: "absolute" },
  heartRound: { position: "absolute" },
  commentBody: { position: "absolute" },
  commentTail: { position: "absolute", transform: [{ rotate: "-45deg" }] },
  musicStem: { position: "absolute", borderRadius: 2 },
  musicBeam: { position: "absolute", borderRadius: 2 },
  musicDot: { position: "absolute" },
});
