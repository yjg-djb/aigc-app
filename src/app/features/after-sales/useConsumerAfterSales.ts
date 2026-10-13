import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createAfterSaleApplicationController } from "../../../../clients/after-sales/controller.ts";
import { createConsumerAfterSaleClient } from "./consumerClient";
import type { AfterSaleRequest, AfterSaleType } from "./types";

type CreateInput = { readonly fulfillmentId: string; readonly requestType: AfterSaleType; readonly reason: string };
type State = { token: object; items: AfterSaleRequest[]; nextCursor: string | null; loading: boolean; error: string; pageBusy: boolean; pageError: string; mutationBusy: string; mutationError: string; notice: string };
const initial = (token: object): State => ({ token, items: [], nextCursor: null, loading: true, error: "", pageBusy: false, pageError: "", mutationBusy: "", mutationError: "", notice: "" });
const message = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback;
function unique(items: readonly AfterSaleRequest[]): AfterSaleRequest[] { const ids = new Set<string>(); return items.filter(item => { if (ids.has(item.id)) return false; ids.add(item.id); return true; }); }
function createScope() {
  let active = false;
  return { activate: () => { active = true; }, deactivate: () => { active = false; }, isCurrent: () => active };
}

export function useConsumerAfterSales({ accountId, orderId }: { readonly accountId: string; readonly orderId: string }) {
  const token = useMemo(() => ({ accountId, orderId, scope: createScope() }), [accountId, orderId]);
  const request = useRef(0);
  const flight = useRef<{ token: object } | null>(null), firstFlight = useRef<object | null>(null), pageFlight = useRef<object | null>(null);
  const actionIntent = useRef<{ token: object; fingerprint: string; key: string } | null>(null);
  const [stored, setStored] = useState<State>(() => initial(token)), state = stored.token === token ? stored : initial(token);
  const isCurrent = token.scope.isCurrent;
  const patch = useCallback((value: Partial<State> | ((previous: State) => Partial<State>)) => {
    if (!isCurrent()) return;
    setStored(previous => { if (!isCurrent()) return previous; const current = previous.token === token ? previous : initial(token); return { ...current, ...(typeof value === "function" ? value(current) : value), token }; });
  }, [isCurrent, token]);
  const client = useMemo(() => createConsumerAfterSaleClient(orderId, isCurrent), [isCurrent, orderId]);
  const application = useMemo(() => createAfterSaleApplicationController(client, { isCurrent, createKey: () => crypto.randomUUID() }), [client, isCurrent]);
  useLayoutEffect(() => { token.scope.activate(); request.current++; firstFlight.current = null; pageFlight.current = null;
    return () => { token.scope.deactivate(); };
  }, [token]);
  const readFirst = useCallback(async (showLoading = true) => {
    if (!isCurrent() || flight.current?.token === token) return;
    const ticket = {}, version = ++request.current; firstFlight.current = ticket; pageFlight.current = null; patch({ ...(showLoading ? { loading: true } : {}), pageBusy: false, error: "", pageError: "" });
    try { const page = await client.listPage(); if (isCurrent() && request.current === version) patch({ items: unique(page.items), nextCursor: page.next_cursor }); }
    catch (cause) { if (isCurrent() && request.current === version) patch({ error: message(cause, "售后记录读取失败") }); }
    finally { if (firstFlight.current === ticket) firstFlight.current = null; if (isCurrent() && request.current === version) patch({ loading: false }); }
  }, [client, isCurrent, patch, token]);
  useEffect(() => { const timer = window.setTimeout(() => void readFirst(false), 0); return () => window.clearTimeout(timer); }, [readFirst]);
  const loadMore = useCallback(async () => {
    if (!isCurrent() || !state.nextCursor || firstFlight.current || pageFlight.current || flight.current?.token === token) return;
    const ticket = {}, version = ++request.current; pageFlight.current = ticket; patch({ pageBusy: true, pageError: "" });
    try { const page = await client.listPage(state.nextCursor); if (isCurrent() && request.current === version) patch(previous => ({ items: unique([...previous.items, ...page.items]), nextCursor: page.next_cursor })); }
    catch (cause) { if (isCurrent() && request.current === version) patch({ pageError: message(cause, "更多售后记录读取失败") }); }
    finally { if (pageFlight.current === ticket) { pageFlight.current = null; if (isCurrent()) patch({ pageBusy: false }); } }
  }, [client, isCurrent, patch, state.nextCursor, token]);
  const submit = useCallback(async (input: CreateInput): Promise<boolean> => {
    if (!isCurrent() || flight.current?.token === token) return false;
    const ticket = { token }; flight.current = ticket; request.current++; firstFlight.current = null; pageFlight.current = null;
    patch({ mutationBusy: "create", mutationError: "", notice: "", loading: false, pageBusy: false });
    try { const authority = await application.submit(input); if (!isCurrent()) return false;
      patch(previous => ({ items: unique([authority, ...previous.items]), notice: "售后申请已由服务端确认" })); return true;
    } catch (cause) { patch({ mutationError: message(cause, "售后申请失败，请使用同一意图重试") }); return false; }
    finally { if (flight.current === ticket) { flight.current = null; patch({ mutationBusy: "" }); } }
  }, [application, isCurrent, patch, token]);
  const act = useCallback(async (item: AfterSaleRequest, action: "escalate" | "withdraw") => {
    if (!isCurrent() || flight.current?.token === token || item.order_id !== orderId) return;
    const fingerprint = JSON.stringify({ id: item.id, action }), previous = actionIntent.current;
    const intent = previous?.token === token && previous.fingerprint === fingerprint ? previous : { token, fingerprint, key: crypto.randomUUID() };
    actionIntent.current = intent; const ticket = { token }; flight.current = ticket; request.current++; firstFlight.current = null; pageFlight.current = null;
    patch({ mutationBusy: item.id, mutationError: "", notice: "", loading: false, pageBusy: false });
    try {
      const authority = await client.act(item.id, { action, note: action === "escalate" ? "申请平台复核" : "用户撤回售后申请" }, intent.key);
      if (!isCurrent()) return;
      actionIntent.current = null; patch(current => ({ items: current.items.map(entry => entry.id === authority.id ? authority : entry), notice: action === "escalate" ? "平台复核申请已由服务端确认" : "撤回状态已由服务端确认" }));
    } catch (cause) { patch({ mutationError: message(cause, "售后状态更新失败，请使用同一意图重试") }); }
    finally { if (flight.current === ticket) { flight.current = null; patch({ mutationBusy: "" }); } }
  }, [client, isCurrent, orderId, patch, token]);
  return { ...state, refresh: readFirst, loadMore, submit, act, readEligibility: application.readEligibility };
}
