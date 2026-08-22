import { useLocalSearchParams } from "expo-router";

import { ResultDetailScreen } from "../../src/features/details/ResultDetailScreen";

export default function ResultRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <ResultDetailScreen id={typeof id === "string" && id ? id : "invalid"} />;
}
