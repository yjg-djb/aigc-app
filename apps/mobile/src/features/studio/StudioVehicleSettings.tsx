import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { studioVehiclesCopy as copy } from "../../shared/messages/studioVehicles.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import type { useStudioVehicle } from "./useStudioVehicle.ts";

export function StudioVehicleSettings({ vehicle, disabled }: {vehicle:ReturnType<typeof useStudioVehicle>;disabled:boolean}) {
  const locked=disabled||vehicle.busy;
  return <View style={styles.root}>
    <Text style={styles.title}>{copy.title}</Text>
    <Text style={styles.body}>{copy.hint}</Text>
    <View style={styles.options}>
      {vehicle.supportsOriginal!==false?<Pressable accessibilityRole="radio" accessibilityState={{checked:!vehicle.selected,disabled:locked}} disabled={locked}
        onPress={vehicle.useOriginal} style={[styles.option,!vehicle.selected&&styles.selected]}><Text style={styles.label}>{copy.original}</Text></Pressable>:null}
      <Pressable accessibilityRole="radio" accessibilityState={{checked:!!vehicle.platform&&vehicle.selected?.id===vehicle.platform.id,disabled:locked||!vehicle.platform}} disabled={locked||!vehicle.platform}
        onPress={vehicle.usePlatform} style={[styles.option,!!vehicle.platform&&vehicle.selected?.id===vehicle.platform.id&&styles.selected]}><Text style={styles.label}>{copy.platform}</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={locked||!vehicle.platform} accessibilityState={{disabled:locked||!vehicle.platform}} onPress={()=>{void vehicle.upload();}} style={styles.option}>
        <Text style={styles.label}>{copy.upload}</Text></Pressable>
    </View>
    {vehicle.busy?<View style={styles.row}><ActivityIndicator color={colors.muted}/><Text style={styles.body}>{copy.loading}</Text></View>:null}
    {vehicle.error?<View style={styles.row}><Text accessibilityRole="alert" style={styles.body}>{vehicle.error}</Text>
      <Pressable accessibilityRole="button" onPress={vehicle.retry} style={styles.retry}><Text style={styles.label}>{copy.retry}</Text></Pressable></View>:null}
  </View>;
}
const styles=StyleSheet.create({
  root:{gap:spacing.sm,paddingVertical:spacing.sm},title:{...typography.heading,color:colors.ink},body:{...typography.small,color:colors.muted},
  label:{...typography.label,color:colors.ink},options:{flexDirection:"row",flexWrap:"wrap",gap:spacing.xs},
  option:{minHeight:touchTargets.minimum,paddingHorizontal:spacing.sm,paddingVertical:spacing.xs,borderRadius:radii.sm,borderWidth:1,borderColor:colors.line,justifyContent:"center"},
  selected:{borderColor:colors.ink,borderWidth:2},row:{flexDirection:"row",alignItems:"center",gap:spacing.xs,flexWrap:"wrap"},retry:{minHeight:touchTargets.minimum,justifyContent:"center"},
});
