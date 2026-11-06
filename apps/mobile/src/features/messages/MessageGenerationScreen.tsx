import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAiPrivateResult } from "../create/useAiPrivateResult.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import { colors, spacing } from "../../shared/theme/tokens.ts";
import { MessageButton, MessageFeedback, messageStyles } from "./MessageComponents.tsx";

/** Reuse the owned-result reader: authenticated, expiring media never becomes a public URL. */
export function MessageGenerationScreen({ id, binding, onBack }: { readonly id: string; readonly binding: string; readonly onBack: () => void }) {
  const result = useAiPrivateResult(binding, id), { phase, dataUri } = result.state;
  return <View style={messageStyles.screen}><DetailHeader title={copy.noticeAction.generation} backLabel={copy.back} onBack={onBack} />
    <ScrollView contentContainerStyle={styles.body}>
      <Text style={messageStyles.muted} accessibilityLiveRegion="polite">{zhCN.aiPrivateResult.states[phase]}</Text>
      <MessageFeedback loading={phase === "loading"} />
      {phase === "ready" && dataUri ? <Image source={{ uri: dataUri }} accessibilityLabel={zhCN.aiPrivateResult.imageLabel} resizeMode="contain" style={styles.image} onError={result.imageFailed} /> : null}
      {phase !== "revoked" ? <MessageButton primary disabled={phase === "loading"} label={phase === "ready" ? zhCN.aiPrivateResult.refresh : zhCN.aiPrivateResult.load} onPress={result.load} /> : null}
    </ScrollView>
  </View>;
}
const styles = StyleSheet.create({ body: { flexGrow: 1, padding: spacing.md, gap: spacing.md }, image: { width: "100%", aspectRatio: 1, backgroundColor: colors.raisedSurface } });
