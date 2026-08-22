import { StyleSheet, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";

type Props = { name: ProductEntryKey; color: string };

export function EntryIcon({ name, color }: Props) {
  if (name === "discover") {
    return (
      <View style={styles.icon}>
        <View style={[styles.homeRoof, { borderColor: color }]} />
        <View style={[styles.homeBody, { borderColor: color }]}><View style={[styles.homeDoor, { backgroundColor: color }]} /></View>
      </View>
    );
  }

  if (name === "create") {
    return (
      <View style={styles.icon}>
        <View style={[styles.sparkTall, { backgroundColor: color }]} />
        <View style={[styles.sparkWide, { backgroundColor: color }]} />
        <View style={[styles.sparkCore, { borderColor: color }]} />
      </View>
    );
  }

  if (name === "studio") {
    return <View style={[styles.icon, styles.studioFrame, { borderColor: color }]}><View style={[styles.studioCore, { backgroundColor: color }]} /></View>;
  }

  if (name === "market") {
    return (
      <View style={styles.icon}>
        <View style={[styles.bagHandle, { borderColor: color }]} />
        <View style={[styles.bagBody, { borderColor: color }]} />
      </View>
    );
  }

  return (
    <View style={styles.icon}>
      <View style={[styles.profileHead, { borderColor: color }]} />
      <View style={[styles.profileBody, { borderColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  homeRoof: { position: "absolute", top: 3, width: 14, height: 14, borderTopWidth: 2, borderLeftWidth: 2, transform: [{ rotate: "45deg" }] },
  homeBody: { position: "absolute", bottom: 2, width: 15, height: 12, borderWidth: 2, borderTopWidth: 0, alignItems: "center", justifyContent: "flex-end" },
  homeDoor: { width: 4, height: 7 },
  sparkTall: { position: "absolute", width: 3, height: 21, borderRadius: 2 },
  sparkWide: { position: "absolute", width: 21, height: 3, borderRadius: 2 },
  sparkCore: { width: 13, height: 13, borderWidth: 2, transform: [{ rotate: "45deg" }] },
  studioFrame: { width: 17, height: 17, borderWidth: 2, transform: [{ rotate: "45deg" }] },
  studioCore: { width: 5, height: 5 },
  bagHandle: { position: "absolute", top: 2, width: 9, height: 7, borderWidth: 2, borderBottomWidth: 0, borderTopLeftRadius: 5, borderTopRightRadius: 5 },
  bagBody: { position: "absolute", bottom: 2, width: 17, height: 14, borderWidth: 2, borderRadius: 3 },
  profileHead: { position: "absolute", top: 1, width: 9, height: 9, borderWidth: 2, borderRadius: 5 },
  profileBody: { position: "absolute", bottom: 1, width: 17, height: 11, borderWidth: 2, borderBottomWidth: 0, borderTopLeftRadius: 9, borderTopRightRadius: 9 },
});
