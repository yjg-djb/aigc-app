import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { createDesignerWorkspaceClient, type TemplateMode } from "../../shared/ai/designerWorkspaceClient.ts";
import { normalizePublicAssetUrl } from "../../shared/api/publicAssetUrl.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { inferTemplateCustomizationCue, shopTemplatesFromProducts, shuffleShopTemplates } from "./shopTemplates.ts";

type TemplateState = { items: CreateTemplate[]; nextCursor: string | null; loading: boolean; error: string | null };
type TemplateOwner = { readonly scope: object; state: TemplateState; busy: boolean; active: boolean };
type PublicTemplateMeta = { readonly priceText?: string; readonly customTag?: string };
type WarmTemplatePage = { readonly items: readonly CreateTemplate[]; readonly nextCursor: string | null };
const MAX_WARM_TEMPLATE_CACHE_ENTRIES = 24;
const warmTemplatesCache = new Map<string, WarmTemplatePage>();
const publicTemplateMetaByOrigin = new Map<string, Map<string, PublicTemplateMeta>>();
const pendingMetaReadByOrigin = new Map<string, Promise<Map<string, PublicTemplateMeta>>>();

function warmTemplateCacheKey(origin: string | undefined, binding: string | undefined, mode: TemplateMode, search: string): string {
  return `${origin ?? "__default__"}|${binding ?? "anon"}|${mode}|${search.trim()}`;
}

function writeWarmTemplates(cacheKey: string, page: WarmTemplatePage): void {
  if (warmTemplatesCache.has(cacheKey)) warmTemplatesCache.delete(cacheKey);
  warmTemplatesCache.set(cacheKey, { items: [...page.items], nextCursor: page.nextCursor });
  while (warmTemplatesCache.size > MAX_WARM_TEMPLATE_CACHE_ENTRIES) {
    const oldest = warmTemplatesCache.keys().next().value;
    if (oldest === undefined) break;
    warmTemplatesCache.delete(oldest);
  }
}

export function resetShopTemplatesCacheForTest(): void {
  warmTemplatesCache.clear();
}

export function useShopTemplates(enabled: boolean, binding?: string) {
  const gate = useScreenRequestGate(enabled);
  const origin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
  const repository = useMemo(() => createPublicCatalogRepository(gate.client, { publicAssetOrigin: origin }), [gate.client, origin]);
  const workspace = useMemo(() => createDesignerWorkspaceClient({ requestWithMetadata: (path, options) => gate.client.requestWithMetadata(path,
    { ...options, ...(options?.auth === "required" ? { expectedSessionBinding: binding } : {}) }) }), [gate.client, binding]);
  const [mode, setMode] = useState<TemplateMode>("recommended");
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 300); return () => clearTimeout(timer); }, [query]);
  const [revision, setRevision] = useState(0), owner = useRef<TemplateOwner | null>(null);
  const [snapshot, setSnapshot] = useState<{ owner: TemplateOwner; state: TemplateState } | null>(null);
  const requiresLogin = mode !== "recommended" && !binding;
  const read = useMemo(() => async (after?: string) => {
    const cacheKey = origin ?? "__default__";
    if (!binding && mode === "recommended" && !search) {
      const page = await repository.listProductPage({ limit: 50, cursor: after });
      const items = shopTemplatesFromProducts(page.value.items);
      const nextCache = new Map(publicTemplateMetaByOrigin.get(cacheKey) ?? []);
      for (const item of items) if (item.productId) nextCache.set(item.productId, { priceText: item.priceText, customTag: item.customTag });
      publicTemplateMetaByOrigin.set(cacheKey, nextCache);
      return { items: shuffleShopTemplates(items), nextCursor: page.value.nextCursor };
    }
    const page = await workspace.templates(mode, search, after);
    let lookup = publicTemplateMetaByOrigin.get(cacheKey);
    if (!lookup || page.items.some(item => !lookup!.has(item.id))) {
      let pending = pendingMetaReadByOrigin.get(cacheKey);
      if (!pending && typeof repository.listProductPage === "function") {
        pending = Promise.resolve()
          .then(() => repository.listProductPage({ limit: 50 }))
          .then(publicPage => {
            const merged = new Map(publicTemplateMetaByOrigin.get(cacheKey) ?? []);
            if (publicPage?.value?.items) {
              for (const entry of shopTemplatesFromProducts(publicPage.value.items)) {
                if (entry.productId) merged.set(entry.productId, { priceText: entry.priceText, customTag: entry.customTag });
              }
            }
            publicTemplateMetaByOrigin.set(cacheKey, merged);
            return merged;
          })
          .catch(() => publicTemplateMetaByOrigin.get(cacheKey) ?? new Map<string, PublicTemplateMeta>())
          .finally(() => { pendingMetaReadByOrigin.delete(cacheKey); });
        pendingMetaReadByOrigin.set(cacheKey, pending);
      }
      if (pending) lookup = await pending;
    }
    return { items: page.items.map((item): CreateTemplate => {
      const meta = lookup?.get(item.id);
      return {
        id: item.id, productId: item.id, title: item.title, productType: item.productType,
        category: "recommended", source: item.storeName, sourceType: copy.recommendation,
        image: { uri: normalizePublicAssetUrl(item.coverUrl, origin ?? null)! },
        ...(meta?.priceText ? { priceText: meta.priceText } : {}),
        customTag: meta?.customTag ?? inferTemplateCustomizationCue(item.title, item.productType),
      };
    }), nextCursor: page.nextCursor };
  }, [binding, mode, search, repository, workspace, origin]);
  // Render only describes a query. Its owner is installed after commit, so an
  // abandoned Suspense render cannot replace the visible query's request owner.
  const cacheKey = warmTemplateCacheKey(origin, binding, mode, search);
  const scope = useMemo(() => {
    const warm = gate.active && !requiresLogin && revision === 0 ? warmTemplatesCache.get(cacheKey) : undefined;
    const warmHit = Boolean(warm && warm.items.length > 0);
    return {
      read, active: gate.active, focusRevision: gate.revision, revision, requiresLogin, cacheKey, warmHit,
      initial: (warmHit
        ? { items: [...warm!.items], nextCursor: warm!.nextCursor, loading: false, error: null }
        : { items: [], nextCursor: null, loading: gate.active && !requiresLogin, error: null }) as TemplateState,
    };
  }, [read, gate.active, gate.revision, revision, requiresLogin, cacheKey]);
  const visible = snapshot?.owner.active && snapshot.owner.scope === scope ? snapshot : null;
  const fresh = visible?.state ?? scope.initial;
  // Back on the create tab the list is read again; the templates it showed stay until the fresh page lands, so the
  // canvas does not fall back to "正在读取店铺模板" (2026-11-09). Another account, mode, search or retry starts clean.
  const templateView = useMemo(() => ({ status: fresh.loading && !fresh.items.length ? "loading" : fresh.error ? "error" : "content", value: fresh }), [fresh]);
  const state = useKeepWhileLoading(templateView, JSON.stringify([binding ?? "", mode, search, revision, requiresLogin]),
    value => value.status === "loading", value => value.status === "content").state.value;
  const publish = useCallback((current: TemplateOwner, next: TemplateState) => {
    if (owner.current !== current || !current.active) return;
    current.state = next;
    setSnapshot({ owner: current, state: next });
  }, []);
  useLayoutEffect(() => {
    if (!scope.active || scope.requiresLogin) return;
    const current: TemplateOwner = { scope, state: scope.initial, busy: true, active: true };
    owner.current = current;
    void scope.read().then(page => {
      if (owner.current !== current || !current.active) return;
      if (page.items.length > 0) writeWarmTemplates(scope.cacheKey, page);
      else warmTemplatesCache.delete(scope.cacheKey);
      publish(current, { ...page, loading: false, error: null });
    }).catch(() => {
      if (owner.current !== current || !current.active) return;
      if (scope.warmHit) {
        publish(current, { ...scope.initial, loading: false, error: null });
        return;
      }
      publish(current, { items: [], nextCursor: null, loading: false, error: copy.error });
    }).finally(() => { if (owner.current === current) current.busy = false; });
    return () => { current.active = false; if (owner.current === current) owner.current = null; };
  }, [scope, publish]);
  // StrictMode can replay an effect for the same query; callbacks retain the
  // specific owner observed in their snapshot instead of adopting its replacement.
  const currentOwner = () => {
    const current = owner.current;
    return current && current === visible?.owner && current.scope === scope && gate.isActive() ? current : null;
  };
  const more = async () => {
    const current = currentOwner();
    if (!current || current.busy || !current.state.nextCursor) return;
    const cursor = current.state.nextCursor;
    current.busy = true; publish(current, { ...current.state, loading: true, error: null });
    try {
      const page = await scope.read(cursor), prior = current.state;
      publish(current, { items: [...prior.items, ...page.items.filter(item => !prior.items.some(existing => existing.id === item.id))], nextCursor: page.nextCursor, loading: false, error: null });
    } catch { publish(current, { ...current.state, loading: false, error: copy.error }); }
    finally { if (owner.current === current) current.busy = false; }
  };
  return { ...state, mode, setMode, query, setQuery, requiresLogin, more,
    retry: () => {
      const current = currentOwner();
      if (!current || current.busy) return;
      if (current.state.items.length && current.state.nextCursor) void more();
      else setRevision(value => value + 1);
    },
    shuffle: () => {
      const current = currentOwner();
      if (current) publish(current, { ...current.state, items: shuffleShopTemplates(current.state.items) });
    } };
}
