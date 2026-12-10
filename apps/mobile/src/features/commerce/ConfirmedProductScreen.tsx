import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { connectAgentAppClient } from "../../shared/ai/agentClient/client.ts";
import type { ConfirmedWorksClient } from "../profile/useConfirmedWorks.ts";
import type { AgentTask, ConfirmedDesign } from "../../shared/ai/agentClient/types.ts";
import type { PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DesignerPurchaseScreen } from "./DesignerPurchaseScreen.tsx";

export function ConfirmedProductScreen({ binding, generationId, cartItem, onBack, onCart, onAddresses, onOrder, onCustomize, onOpenAccount, onContact, onOpenProduct, onOpenContent }: {
  onCustomize?: (product: PublicProduct) => void; onOpenAccount?: () => void; onContact?: (productId: string) => void;
  onOpenProduct?: (productId: string) => void; onOpenContent?: (contentId: string) => void;
  binding: string; generationId: string; cartItem?: DesignerCartItem; onBack: () => void; onCart: () => void; onAddresses: () => void; onOrder: (id: string) => void;
}) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate(), [attempt, setAttempt] = useState(0), epoch = useRef(0);
  const [source, setSource] = useState<{ client: ConfirmedWorksClient; item: AgentTask; confirmed: ConfirmedDesign } | null>(null), [error, setError] = useState(false);
  const scope = `${binding}:${generationId}:${focused}:${revision}:${attempt}`, [observed, setObserved] = useState(scope);
  if (observed !== scope) { setObserved(scope); setSource(null); setError(false); }
  useLayoutEffect(() => {
    const ticket = ++epoch.current, abort = new AbortController();
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("CONFIRMED_PRODUCT_SCOPE_CHANGED"); };
    if (focused) void (async () => {
      const client = await connectAgentAppClient({ transport: { requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, assertSessionBinding: fence, sessionScope: binding }, abort.signal);
      const result = await client.getConfirmedWork(generationId, abort.signal); fence(); setSource({ client, ...result });
    })().catch(() => { if (ticket === epoch.current && isActive()) setError(true); });
    const counter = epoch; return () => { counter.current++; abort.abort(); };
  }, [scope, binding, generationId, focused, apiClient, isActive]);
  const preview = useCanvasImage(source?.client ?? null, source?.item, source?.item.assets.find(asset => asset.kind === "design")?.id);
  if (!source) return <View style={{ flex: 1, backgroundColor: colors.canvas }}><DetailHeader title={copy.title} backLabel={copy.back} onBack={onBack} /><View style={{ padding: spacing.lg, gap: spacing.md }}>
    {error ? <><Text accessibilityRole="alert" style={{ ...typography.body, color: colors.ink }}>{copy.failure}</Text><Pressable accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={{ minHeight: touchTargets.minimum, justifyContent: "center" }}><Text>{copy.retry}</Text></Pressable></> : <ActivityIndicator accessibilityLabel={copy.loading} />}
  </View></View>;
  return <DesignerPurchaseScreen key={`${binding}:${source.confirmed.confirmationId}`} binding={binding} confirmed={source.confirmed} onBack={onBack} onCart={onCart} onAddresses={onAddresses} onOrder={onOrder} onCustomize={onCustomize} onOpenAccount={onOpenAccount} onContact={onContact} onOpenProduct={onOpenProduct} onOpenContent={onOpenContent} cartItem={cartItem}
    preview={preview.preview?.dataUri} imageError={preview.error} onImageError={preview.onImageError} onRetryImage={preview.retry} />;
}
