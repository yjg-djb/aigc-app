import { Modal, StyleSheet, View, type ModalProps } from "react-native";
import { colors } from "../theme/tokens";
import { AppSafeArea } from "./AppSafeArea";

/** A Modal creates another native window and cannot inherit the root inset. */
export function AppModal({ children, transparent, ...props }: ModalProps) {
  return <Modal {...props} transparent={transparent} statusBarTranslucent>
    <View style={[styles.fill, !transparent && styles.surface]}>
      <AppSafeArea>{children}</AppSafeArea>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({ fill: { flex: 1 }, surface: { backgroundColor: colors.canvas } });
