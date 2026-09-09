import { Pressable, Text } from "react-native";
import { styles } from "./styles";

export function Action({ label, onPress, disabled = false }: { readonly label: string; readonly onPress: () => void; readonly disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, disabled && styles.disabled, pressed && !disabled && styles.pressed]}>
    <Text style={styles.buttonText}>{label}</Text>
  </Pressable>;
}
