import { Image } from "react-native";
import { colors } from "../theme/tokens";

// Lucide vectors compiled at 1x/2x/3x; see assets/control-outline/README.md.
const assets = {
  productShare: require("../../../assets/control-outline/share-outline.png"),
  document: require("../../../assets/control-outline/file-text.png"),
  shield: require("../../../assets/control-outline/shield-check.png"),
  draft: require("../../../assets/control-outline/file-pen-line.png"),
  mic: require("../../../assets/control-outline/mic.png"),
  image: require("../../../assets/control-outline/image.png"),
  puzzle: require("../../../assets/control-outline/puzzle.png"),
  close: require("../../../assets/control-outline/x.png"),
  message: require("../../../assets/control-outline/message-circle.png"),
  messageSquare: require("../../../assets/control-outline/message-square.png"),
  layers: require("../../../assets/control-outline/layers.png"),
  check: require("../../../assets/control-outline/check.png"),
  sliders: require("../../../assets/control-outline/sliders-horizontal.png"),
  eye: require("../../../assets/control-outline/eye.png"),
  eyeOff: require("../../../assets/control-outline/eye-off.png"),
  heartOff: require("../../../assets/control-outline/heart-off.png"),
  user: require("../../../assets/control-outline/user-round.png"),
  userX: require("../../../assets/control-outline/user-x.png"),
  alertTriangle: require("../../../assets/control-outline/alert-triangle.png"),
  moreHorizontal: require("../../../assets/control-outline/more-horizontal.png"),
  repeat: require("../../../assets/control-outline/repeat.png"),
  thumbsUp: require("../../../assets/control-outline/thumbs-up.png"),
  link2: require("../../../assets/control-outline/link-2.png"),
  shareUp: require("../../../assets/control-outline/share-up.png"),
  share: require("../../../assets/control-outline/share-2.png"),
  wand: require("../../../assets/control-outline/wand-sparkles.png"),
  sparkles: require("../../../assets/control-outline/sparkles.png"),
  send: require("../../../assets/control-outline/send.png"),
  search: require("../../../assets/control-outline/search.png"),
  trash: require("../../../assets/control-outline/trash-2.png"),
  back: require("../../../assets/control-outline/chevron-left.png"),
  chevronRight: require("../../../assets/control-outline/chevron-right.png"),
  chevronUp: require("../../../assets/control-outline/chevron-up.png"),
  chevronDown: require("../../../assets/control-outline/chevron-down.png"),
  payment: require("../../../assets/control-outline/credit-card.png"),
  package: require("../../../assets/control-outline/package.png"),
  store: require("../../../assets/product-detail-actions/store.png"),
  mapPin: require("../../../assets/control-outline/map-pin.png"),
  truck: require("../../../assets/control-outline/truck.png"),
  car: require("../../../assets/control-outline/car.png"),
  review: require("../../../assets/control-outline/message-square.png"),
  refund: require("../../../assets/control-outline/rotate-ccw.png"),
  railHeart: require("../../../assets/control-outline/rail-heart.png"),
  railComment: require("../../../assets/control-outline/rail-comment.png"),
  railStar: require("../../../assets/control-outline/rail-star.png"),
  starOutline: require("../../../assets/control-outline/star-outline.png"),
  railShare: require("../../../assets/control-outline/rail-share.png"),
} as const;
export type OutlineIconName = keyof typeof assets;
export function OutlineIcon({ name, size = 24, color = colors.ink }: { name: OutlineIconName; size?: number; color?: string }) {
  return <Image accessible={false} importantForAccessibility="no-hide-descendants" source={assets[name]}
    resizeMode="contain" style={{ width: size, height: size, tintColor: color }} />;
}
