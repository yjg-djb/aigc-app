import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ScreenFocusContext } from "./ScreenFocus";

/** Retain an opened workspace only within the account-owned navigation tree.
 * Hidden screens keep local drafts/selections, but lose focus and request leases.
 */
export function RetainedEntry({ selected, focused, children }: {
  selected: boolean; focused: boolean; children: ReactNode;
}) {
  const [visited, setVisited] = useState(selected);
  if (selected && !visited) setVisited(true);
  if (!selected && !visited) return null;
  return <View style={selected ? styles.visible : styles.hidden}
    pointerEvents={focused ? "auto" : "none"} accessibilityElementsHidden={!focused}
    importantForAccessibility={focused ? "auto" : "no-hide-descendants"}>
    <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>
  </View>;
}

const styles = StyleSheet.create({ visible: { flex: 1 }, hidden: { display: "none" } });
