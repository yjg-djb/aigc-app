import { useEffect, useMemo, useState } from "react";
import type { AgentTask } from "../../shared/ai/agentClient";
import type { CreateTemplate } from "./CreatePanels";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime";

/** A generated work's views never borrow unmodified template photographs. */
export function useCreateViews(template: CreateTemplate, task: AgentTask | null, enabled: boolean, preferredImageUrl?: string | null) {
  const gate = useScreenRequestGate(enabled && !!template.productId && !task);
  const { active: requestActive, isActive } = gate;
  const origin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
  const repository = useMemo(() => createPublicCatalogRepository(gate.client, { publicAssetOrigin: origin }), [gate.client, origin]);
  const [attempt, setAttempt] = useState(0);
  const queryKey = `${template.productId}:${gate.revision}:${attempt}`;
  const [gallery, setGallery] = useState<{ key: string; productId: string; urls: readonly string[]; error: boolean } | null>(null);
  useEffect(() => {
    if (!requestActive || !template.productId) return;
    let active = true;
    void repository.getProductDetail(template.productId, { variantLimit: 1, reviewLimit: 1 }).then(({ value }) => {
      if (active && isActive()) setGallery({ key: queryKey, productId: template.productId!, urls: [...new Set([value.product.coverUrl, ...value.product.gallery].filter((uri): uri is string => !!uri))], error: false });
    }).catch(() => { if (active && isActive()) setGallery({ key: queryKey, productId: template.productId!, urls: [], error: true }); });
    return () => { active = false; };
  }, [requestActive, isActive, queryKey, repository, template.productId]);
  // Back on the create tab the product is read again; its views stay meanwhile instead of falling back to the cover
  // and swapping back (2026-11-09). Another product never reuses them.
  const current = gallery?.key === queryKey ? gallery : gallery && !gallery.error && gallery.productId === template.productId ? gallery : null;
  const cover = typeof template.image === "object" && "uri" in template.image ? template.image.uri : undefined;
  const variantPhoto = preferredImageUrl?.trim() || undefined;
  // Preserve the product gallery for returning to the template, never for a task preview.
  const urls = task ? [] : [...new Set([variantPhoto, cover, ...(current?.urls ?? [])].filter((uri): uri is string => !!uri))];
  const assets = task?.state === "completed" ? task.assets.filter(asset => asset.kind === "design") : [];
  const key = task ? `task:${task.id}:${task.taskVersion}` : `template:${template.productId ?? template.id}:${variantPhoto ?? ""}`;
  const [selection, setSelection] = useState({ key, index: 0 });
  const count = task ? Math.max(1, assets.length) : Math.max(1, urls.length);
  const index = selection.key === key ? Math.min(selection.index, count - 1) : 0;
  return { count, index, urls, assetId: assets[index]?.id, source: task ? undefined : urls[index] ? { uri: urls[index] } : template.image,
    loading: gate.active && !current, error: !task && !!current?.error,
    retry: () => setAttempt(value => value + 1),
    selectIndex: (nextIndex: number) => setSelection({ key, index: Math.max(0, Math.min(count - 1, nextIndex)) }),
    select: (direction: number) => setSelection({ key, index: (index + direction + count) % count }) };
}
