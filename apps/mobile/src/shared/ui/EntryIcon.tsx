import { Image } from "react-native";
import type { ProductEntryKey } from "../../platform/navigation/contract";

const icons = {
  discover: require("../../../assets/figma-main/home.png"),
  create: require("../../../assets/figma-main/create.png"),
  studio: require("../../../assets/figma-main/studio.png"),
  market: require("../../../assets/figma-main/market.png"),
  profile: require("../../../assets/figma-main/profile.png"),
} as const;

export function EntryIcon({ name, color }: { name: ProductEntryKey; color: string }) {
  return <Image accessible={false} source={icons[name]} resizeMode="contain" style={{ width: 20, height: 20, tintColor: color }} />;
}
