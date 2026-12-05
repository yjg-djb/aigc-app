import { StyleSheet, View } from "react-native";
import { FigmaIcon, type FigmaIconName } from "./FigmaIcon";
import { OutlineIcon } from "./OutlineIcon";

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
  if (name === "favorite") return <OutlineIcon name="railHeart" color={color} size={size} />;
  if (name === "comment") return <OutlineIcon name="railComment" color={color} size={size} />;
  if (name === "bookmark") return <OutlineIcon name={filled ? "railStar" : "starOutline"} color={color} size={size} />;
  if (name === "share") return <OutlineIcon name="railShare" color={color} size={size} />;
  if (name === "close") return <OutlineIcon name="close" color={color} size={size} />;
  if (name === "back") return <OutlineIcon name="back" color={color} size={size} />;
  if (name === "check") return <OutlineIcon name="check" color={color} size={size} />;
  if (name === "chevron-right") return <OutlineIcon name="chevronRight" color={color} size={size} />;
  if (name === "chevron-up") return <OutlineIcon name="chevronUp" color={color} size={size} />;
  if (name === "chevron-down") return <OutlineIcon name="chevronDown" color={color} size={size} />;
  const exported: Partial<Record<AppIconName, FigmaIconName>> = {
    cart: "cart",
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

  if (name === "music") {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
        <View style={[styles.musicStem, { backgroundColor: color, left: size * 0.58, top: size * 0.12, width: stroke, height: size * 0.6 }]} />
        <View style={[styles.musicBeam, { backgroundColor: color, left: size * 0.58, top: size * 0.12, width: size * 0.28, height: stroke, transform: [{ rotate: "14deg" }] }]} />
        <View style={[styles.musicDot, { backgroundColor: color, left: size * 0.24, top: size * 0.62, width: size * 0.42, height: size * 0.3, borderRadius: size * 0.2 }]} />
      </View>
    );
  }

  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <View style={[styles.cartHandle, { borderColor: color, borderWidth: stroke, width: size * 0.25, height: size * 0.18 }]} />
      <View style={[styles.cartBody, { borderColor: color, borderWidth: stroke, left: size * 0.18, top: size * 0.22, width: size * 0.66, height: size * 0.48 }]} />
      <View style={[styles.cartWheel, { backgroundColor: color, left: size * 0.3, top: size * 0.78, width: stroke * 1.8, height: stroke * 1.8, borderRadius: stroke }]} />
      <View style={[styles.cartWheel, { backgroundColor: color, left: size * 0.68, top: size * 0.78, width: stroke * 1.8, height: stroke * 1.8, borderRadius: stroke }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  centeredLine: { position: "absolute" },
  cartHandle: { position: "absolute", left: 0, top: 0, borderRightWidth: 0, borderBottomWidth: 0 },
  cartBody: { position: "absolute", borderRadius: 3 },
  cartWheel: { position: "absolute" },
  musicStem: { position: "absolute", borderRadius: 2 },
  musicBeam: { position: "absolute", borderRadius: 2 },
  musicDot: { position: "absolute" },
});
