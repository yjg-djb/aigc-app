import { productFavoritesCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createProductFavorites } from "../../shared/commerce/productFavorites.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

type Item = { id: string; name: string; cover: string | null };
export function ProfileProductFavorites({ onOpenProduct, onOpenAccount }: { onOpenProduct: (id: string) => void; onOpenAccount: () => void }) {
  const session = useMobileSession(), binding = resolveCommerceReadSession(session).binding;
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ binding: string | null; items: Item[]; cursor: string | null; busy: boolean; error: boolean }>({ binding, items: [], cursor: null, busy: true, error: false });
  const loadNext = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!binding || !active) return;
    let live = true, busy = false, items: Item[] = [], cursor: string | null = null;
    const fence = () => { if (!live || !isActive()) throw Error("FAVORITES_SCREEN_INACTIVE"); };
    const favorites = createProductFavorites(client, binding, fence);
    const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
    async function load() {
      if (busy) return; busy = true;
      setState({ binding, items, cursor, busy: true, error: false });
      try {
        const page = await favorites.list(cursor);
        const next = await Promise.all(page.items.map(async item => {
          try { const detail = await catalog.getProductDetail(item.productId, { variantLimit: 1, reviewLimit: 1 }); fence();
            return { id: item.productId, name: detail.value.product.name, cover: detail.value.product.coverUrl };
          } catch (error) {
            fence();
            if (isMobileApiError(error) && error.status === 404) return { id: item.productId, name: copy.unavailableProduct, cover: null };
            throw error;
          }
        }));
        fence();
        if (page.nextCursor && page.nextCursor === cursor) throw Error("FAVORITES_CURSOR_STALLED");
        const known = new Set(items.map(item => item.id)); items = [...items, ...next.filter(item => !known.has(item.id))]; cursor = page.nextCursor;
        setState({ binding, items, cursor, busy: false, error: false });
      } catch { if (live && isActive()) setState({ binding, items, cursor, busy: false, error: true }); }
      finally { busy = false; }
    }
    loadNext.current = () => { void load(); }; void load();
    return () => { live = false; loadNext.current = null; };
  }, [binding, active, revision, retry, client, isActive]);
  if (!binding) return <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.action}><Text style={styles.body}>{copy.signIn}</Text></Pressable>;
  const current = state.binding === binding ? state : { items: [], busy: true, error: false, cursor: null };
  return <View style={styles.root}>
    {current.items.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={copy.view(item.name)} onPress={() => onOpenProduct(item.id)} style={styles.item}>
      {item.cover ? <RemoteImage uri={item.cover} label={item.name} usage="thumbnail" style={styles.image} /> : null}<Text style={styles.body}>{item.name}</Text>
    </Pressable>)}
    {current.busy ? <ActivityIndicator accessibilityLabel={copy.loading} /> : current.error
      ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.action}><Text style={styles.body}>{copy.listError}</Text></Pressable>
      : !current.items.length ? <Text style={styles.body}>{copy.empty}</Text> : null}
    {current.cursor && !current.error ? <Pressable accessibilityRole="button" disabled={current.busy} onPress={() => loadNext.current?.()} style={styles.action}><Text style={styles.body}>{copy.more}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { padding: spacing.md, gap: spacing.sm },
  item: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.surface },
  image: { width: 64, height: 64, borderRadius: radii.sm },
  body: { ...typography.body, color: colors.secondaryInk, flexShrink: 1 },
  action: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", padding: spacing.md },
});
