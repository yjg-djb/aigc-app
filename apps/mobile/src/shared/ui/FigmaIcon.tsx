import { Image } from "react-native";

// Exact exports from 10 · Full Consumer Prototype; provenance travels with the assets.
const assets = {
  "canvas-template-glyph": require("../../../assets/figma-consumer/canvas-template-glyph.png"),
  "canvas-confirm-glyph": require("../../../assets/figma-consumer/canvas-confirm-glyph.png"),
  "canvas-attributes-glyph": require("../../../assets/figma-consumer/canvas-attributes-glyph.png"),
  "canvas-angle-glyph": require("../../../assets/figma-consumer/canvas-angle-glyph.png"),
  "studio-subject-glyph": require("../../../assets/figma-consumer/studio-subject-glyph.png"),
  "studio-share-glyph": require("../../../assets/figma-consumer/studio-share-glyph.png"),
  "studio-confirm-glyph": require("../../../assets/figma-consumer/studio-confirm-glyph.png"),
  "send-glyph": require("../../../assets/figma-consumer/send-glyph.png"),
  // Reused Lucide storefront from the existing web dependency; see glyph provenance.
  "store-glyph": require("../../../assets/figma-consumer/store-glyph.png"),
  "wechat": require("../../../assets/figma-consumer/wechat.png"),
  "moments": require("../../../assets/figma-consumer/moments.png"),
  "copy-link": require("../../../assets/figma-consumer/copy-link.png"),
  "save-poster": require("../../../assets/figma-consumer/save-poster.png"),
  "search": require("../../../assets/figma-consumer/search.png"),
  "like": require("../../../assets/figma-consumer/like.png"),
  "comment": require("../../../assets/figma-consumer/comment.png"),
  "star": require("../../../assets/figma-consumer/star.png"),
  "share": require("../../../assets/figma-consumer/share.png"),
  "chevron-up": require("../../../assets/figma-consumer/chevron-up.png"),
  "canvas-template": require("../../../assets/figma-consumer/canvas-template.png"),
  "canvas-confirm": require("../../../assets/figma-consumer/canvas-confirm.png"),
  "canvas-attributes": require("../../../assets/figma-consumer/canvas-attributes.png"),
  "canvas-angle": require("../../../assets/figma-consumer/canvas-angle.png"),
  "studio-subject": require("../../../assets/figma-consumer/studio-subject.png"),
  "studio-confirm": require("../../../assets/figma-consumer/studio-confirm.png"),
  "studio-share": require("../../../assets/figma-consumer/studio-share.png"),
  "image": require("../../../assets/figma-consumer/image.png"),
  "mic": require("../../../assets/figma-consumer/mic.png"),
  "send": require("../../../assets/figma-consumer/send.png"),
  "pen": require("../../../assets/figma-consumer/pen.png"),
  "lightbulb": require("../../../assets/figma-consumer/lightbulb.png"),
  "cart": require("../../../assets/figma-consumer/cart.png"),
  "message": require("../../../assets/figma-consumer/message.png"),
  "settings": require("../../../assets/figma-consumer/settings.png"),
  "orders": require("../../../assets/figma-consumer/orders.png"),
  "history": require("../../../assets/figma-consumer/history.png"),
  "wallet": require("../../../assets/figma-consumer/wallet.png"),
  "grid": require("../../../assets/figma-consumer/grid.png"),
  "back": require("../../../assets/figma-consumer/back.png"),
  "wallet-empty": require("../../../assets/figma-consumer/wallet-empty.png"),
} as const;

export type FigmaIconName = keyof typeof assets;
export function FigmaIcon({ name, size = 24, color }: { name: FigmaIconName; size?: number; color?: string }) {
  return <Image accessible={false} importantForAccessibility="no-hide-descendants" source={assets[name]}
    resizeMode="contain" style={{ width: size, height: size, ...(color ? { tintColor: color } : {}) }} />;
}
