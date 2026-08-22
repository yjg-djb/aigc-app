import { useLocalSearchParams } from "expo-router";

import { ProductDetailScreen } from "../../src/features/details/ProductDetailScreen";

export default function ProductRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <ProductDetailScreen id={typeof id === "string" && id ? id : "invalid"} />;
}
