from pathlib import Path
import hashlib,json
stage=Path(__file__).parent
relative='apps/mobile/src/features/commerce/DesignerCartPanel.tsx'
original=(stage/'original'/relative).read_bytes()
text=original.decode('utf-8'); suffix=text[text.index('  return <ScrollView'):]
prefix='''import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { createDesignerCartRemovalController } from "./designerCartRemovalController.ts";

export function DesignerCartPanel({ binding, onOpen: openItem }: { binding: string; onOpen: (item: DesignerCartItem) => void }) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate();
  const controller = useMemo(() => createDesignerCartRemovalController(binding), [binding]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const { items, error, busy, confirm, lease } = snapshot;
  useLayoutEffect(() => {
    if (!focused) return;
    let live = true;
    const fence = () => { if (!live || !isActive()) throw Error("CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    const disconnect = controller.connect(client);
    return () => { live = false; disconnect(); };
  }, [controller, binding, focused, revision, apiClient, isActive]);
  const active = () => focused && isActive();
  const setConfirm = (id: string | null) => { if (active()) controller.confirm(lease, id); };
  const onOpen = (item: DesignerCartItem) => { if (active() && controller.canOpen(lease, item)) openItem(item); };
  const remove = async (item: DesignerCartItem) => { if (active()) await controller.remove(lease, item); };
  // Keep the existing Retry control and its presentation. Its explicit action
  // now resumes the original removal when pending, otherwise it refreshes reads.
  const setAttempt: Dispatch<SetStateAction<number>> = () => { if (active()) void controller.retry(lease); };
'''
(stage/relative).write_bytes((prefix+suffix).encode('utf-8'))
new=(stage/relative).read_bytes(); ending=original[original.index(b'  return <ScrollView'):]
assert new[new.index(b'  return <ScrollView'):]==ending
(stage/'presentation-comparison.json').write_text(json.dumps({'kind':'recorded_file_comparison','file':relative,'renderActionStyleSuffixByteIdentical':True,'suffixSha256':hashlib.sha256(ending).hexdigest()},indent=2)+'\n',encoding='utf-8')
config='''import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import baseline from "./baseline.config.mts";
const actual="C:/Users/pp/.codex/worktrees/ce29/app-ui-opt";
const stage="C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/uiux42-phase43";
const paths=["apps/mobile/src/features/commerce/DesignerCartPanel.tsx","apps/mobile/src/features/commerce/designerCartRemovalController.ts","apps/mobile/src/shared/commerce/designerCartClient.ts"];
export default defineConfig({...baseline,plugins:[{name:"phase43-staged",enforce:"pre",
 resolveId(source){if(source==="./designerCartRemovalController.ts")return `${actual}/apps/mobile/src/features/commerce/designerCartRemovalController.ts`;},
 load(id){const match=paths.find(path=>id.replaceAll("\\\\","/").split("?")[0]?.toLowerCase()===`${actual}/${path}`.toLowerCase());if(match)return readFileSync(`${stage}/${match}`,"utf8");}
}],test:{...baseline.test,include:[`${stage}/apps/mobile/tests/designer-cart-removal-recovery.test.tsx`,"apps/mobile/tests/designer-cart.test.tsx"]}});
'''
(stage/'staged.config.mts').write_text(config,encoding='utf-8')
