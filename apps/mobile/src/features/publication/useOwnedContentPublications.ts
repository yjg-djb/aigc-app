import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";
import { AppState } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { classifyMobileAccountReadFailure } from "../../platform/auth/accountReadState.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { createOwnedContentRepository } from "../../shared/content/ownedContentRepository.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { mergeOwnedContentAuthorityPage } from "../../shared/content/ownedContentPageContinuity.ts";
import { contentMutationFingerprint } from "../../shared/content/contentMutationState.ts";
import type { OwnedContentPublication } from "../../shared/content/ownedContentTypes.ts";

export type OwnedContentReadEvidence = { readonly requestId: string; readonly traceId: string | null };

export type OwnedContentReadState =
  | { readonly status: "loading" }
  | { readonly status: "authentication-required"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly requestId?: string | null }
  | { readonly status: "offline"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly requestId?: string | null; readonly retryable: boolean }
  | { readonly status: "error"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly requestId?: string | null; readonly retryable: boolean }
  | { readonly status: "empty"; readonly items: readonly OwnedContentPublication[]; readonly nextCursor: null; readonly capped: false; readonly authority: OwnedContentReadEvidence }
  | { readonly status: "content"; readonly items: readonly OwnedContentPublication[]; readonly nextCursor: string | null; readonly capped: boolean; readonly authority: OwnedContentReadEvidence };

export type OwnedContentPageFailure = { readonly message: string; readonly code: string; readonly traceId: string | null; readonly retryable: boolean };

function sorted(items: readonly OwnedContentPublication[]): readonly OwnedContentPublication[] {
  return [...items].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
}

/** Publication review/appeal and moderation may advance time without changing the publication version. */
export function ownedPublicationProgress(previous: OwnedContentPublication, next: OwnedContentPublication): "same" | "advanced" | "invalid" {
  if (contentMutationFingerprint(previous) === contentMutationFingerprint(next)) return "same";
  if (next.id !== previous.id || next.createdAt !== previous.createdAt || next.updatedAt < previous.updatedAt
    || next.publicationVersion < previous.publicationVersion) return "invalid";
  if (next.publicationVersion > previous.publicationVersion) return "advanced";
  if (next.updatedAt <= previous.updatedAt) return "invalid";
  const stable = (value: OwnedContentPublication) => ({ ...value, moderationStatus: null, publicationStatus: null,
    creationStatus: null, reviewNote: null, publishedAt: null, updatedAt: null });
  if (contentMutationFingerprint(stable(previous)) !== contentMutationFingerprint(stable(next))) return "invalid";
  const samePublication = previous.publicationStatus === next.publicationStatus && previous.creationStatus === next.creationStatus
    && previous.reviewNote === next.reviewNote && previous.publishedAt === next.publishedAt;
  if (samePublication) return "advanced";
  const reviewed = previous.publicationStatus === "pending_review" || previous.publicationStatus === "rejected";
  if (!reviewed || previous.policyDecision !== "review" || previous.visibility !== "public") return "invalid";
  if (next.publicationStatus === "published" && next.creationStatus === "published" && next.publishedAt !== null
    && next.publishedAt > previous.updatedAt && next.publishedAt <= next.updatedAt
    && (previous.publicationStatus !== "rejected" || next.reviewNote === previous.reviewNote)) return "advanced";
  if (previous.publicationStatus === "pending_review" && next.publicationStatus === "rejected"
    && next.creationStatus === "completed" && next.publishedAt === null) return "advanced";
  return "invalid";
}

const MAX_LOADED=100;
type AuthorityMemory = { readonly binding: string | null; readonly status: string;
  get(id: string): OwnedContentPublication | undefined; protect(publication: OwnedContentPublication): OwnedContentPublication;
  getEvidence(): OwnedContentReadEvidence | null; remember(publication: OwnedContentPublication, evidence?: OwnedContentReadEvidence): void };
type ListOwner = { readonly key: string; readonly memory: AuthorityMemory; readonly gate: ReturnType<typeof createScreenRequestGate>;
  getSnapshot(): ListSnapshot | null; subscribe(listener: () => void): () => void; publish(snapshot: ListSnapshot | null): void };
type ListLifetime = { readonly owner: ListOwner; readonly active: boolean; readonly state: OwnedContentReadState;
  readonly authorityRevision: number; readonly pagination: object | null;
  invalidate(): void; setState(state: OwnedContentReadState): void; beginPage(ticket: object): void; endPage(ticket: object): void;
  firstReadAdditions(): ReadonlyMap<string, OwnedContentPublication>;
  accept(publication: OwnedContentPublication, evidence: OwnedContentReadEvidence): boolean };
type ListSnapshot = { readonly lifetime: ListLifetime; readonly state: OwnedContentReadState };

function createAuthorityMemory(binding: string | null, status: string): AuthorityMemory {
  const items = new Map<string, OwnedContentPublication>();
  let evidence: OwnedContentReadEvidence | null = null;
  return { binding, status, get: id => items.get(id), getEvidence: () => evidence,
    protect(publication) {
      const verified = items.get(publication.id);
      if (!verified) return publication;
      if (ownedPublicationProgress(verified, publication) !== "advanced") return verified;
      items.set(publication.id, publication);
      return publication;
    },
    remember(publication, nextEvidence) {
      items.set(publication.id, publication);
      if (nextEvidence) evidence = nextEvidence;
      // Only recent verified mutations are retained across a same-account read retry.
      for (const dropped of sorted([...items.values()]).slice(MAX_LOADED)) items.delete(dropped.id);
    } };
}

function createListLifetime(owner: ListOwner): ListLifetime {
  let active = true, state: OwnedContentReadState = { status: "loading" }, authorityRevision = 0, pagination: object | null = null;
  const firstReadAdditions = new Map<string, OwnedContentPublication>();
  return { owner, get active() { return active; }, get state() { return state; },
    get authorityRevision() { return authorityRevision; }, get pagination() { return pagination; },
    firstReadAdditions: () => firstReadAdditions,
    invalidate() { active = false; pagination = null; owner.gate.close(); },
    setState(next) { state = next; }, beginPage(ticket) { pagination = ticket; }, endPage(ticket) { if (pagination === ticket) pagination = null; },
    accept(publication, evidence) {
      const currentState = state;
      const ready = currentState.status === "content" || currentState.status === "empty";
      const previous = owner.memory.get(publication.id) ?? (ready ? currentState.items.find(item => item.id === publication.id) : undefined);
      if (previous && ownedPublicationProgress(previous, publication) !== "advanced") return false;
      owner.memory.remember(publication, evidence); authorityRevision += 1;
      if (currentState.status === "loading") {
        firstReadAdditions.set(publication.id, publication);
        for (const dropped of sorted([...firstReadAdditions.values()]).slice(MAX_LOADED)) firstReadAdditions.delete(dropped.id);
      }
      return true;
    } };
}

function createListOwner(key: string, client: MobileApiClient, memory: AuthorityMemory): ListOwner {
  let snapshot: ListSnapshot | null = null;
  const listeners = new Set<() => void>();
  return { key, memory, gate: createScreenRequestGate(client), getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    publish(next) { snapshot = next; for (const listener of listeners) listener(); } };
}

export function useOwnedContentPublications() {
  const session = useMobileSession(), activity = useScreenRequestGate();
  const [attempt, setAttempt] = useState(0);
  const memory = useMemo(() => createAuthorityMemory(session.sessionBinding, session.status), [session.sessionBinding, session.status]);
  const key = JSON.stringify([session.status, session.sessionBinding, attempt, activity.revision]);
  const owner = useMemo(() => createListOwner(key, activity.client, memory), [activity.client, key, memory]);
  const committed = useRef<ListLifetime | null>(null);
  const snapshot = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  const [pageActivity, setPageActivity] = useState<{ readonly lifetime: ListLifetime; readonly loading: boolean; readonly failure: OwnedContentPageFailure | null } | null>(null);
  const isCurrent = useCallback((lifetime: ListLifetime | null): lifetime is ListLifetime => lifetime !== null
    && lifetime.active && committed.current === lifetime && lifetime.owner.gate.isActive() && AppState.currentState === "active", []);
  const commit = useCallback((lifetime: ListLifetime, state: OwnedContentReadState) => {
    if (!isCurrent(lifetime)) return;
    lifetime.setState(state);
    lifetime.owner.publish({ lifetime, state });
  }, [isCurrent]);
  const repository = useCallback((lifetime: ListLifetime) => {
    const bind = (options: MobileApiRequestOptions | undefined): MobileApiRequestOptions => ({ ...options,
      expectedSessionBinding: session.sessionBinding ?? "", assertSessionBinding: () => {
        if (!isCurrent(lifetime)) throw new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: "页面已离开" });
        options?.assertSessionBinding?.();
      } });
    const client: MobileApiClient = {
      request: (path, options) => owner.gate.client.request(path, bind(options)),
      requestWithMetadata: (path, options) => owner.gate.client.requestWithMetadata(path, bind(options)),
    };
    return createOwnedContentRepository(client);
  }, [isCurrent, owner, session.sessionBinding]);

  useLayoutEffect(() => {
    if (!activity.active || session.status !== "authenticated") return;
    const lifetime = createListLifetime(owner);
    committed.current = lifetime; owner.gate.open(); commit(lifetime, lifetime.state);
    void repository(lifetime).listPublicationPage({ limit: 20 }).then(read => {
      if (!isCurrent(lifetime)) return;
      const page = read.value, merged = new Map(lifetime.firstReadAdditions());
      for (const publication of page.items) {
        merged.set(publication.id, owner.memory.protect(publication));
      }
      // A write may finish while this earlier list request is in flight. Its
      // checked authority remains part of this exact lifetime's first page.
      // Older memory only protects rows the server actually put in this page;
      // it must not pull later pages into the first page while retaining its cursor.
      const authority = owner.memory.getEvidence() ?? { requestId: read.requestId, traceId: read.traceId }, ordered = sorted([...merged.values()]);
      const capped = ordered.length > MAX_LOADED || (ordered.length === MAX_LOADED && page.nextCursor !== null), items = ordered.slice(0, MAX_LOADED);
      commit(lifetime, items.length ? { status: "content", items, nextCursor: capped ? null : page.nextCursor, capped, authority }
        : { status: "empty", items, nextCursor: null, capped: false, authority });
    }).catch((error: unknown) => {
      if (!isCurrent(lifetime)) return;
      const failure = classifyMobileAccountReadFailure(error, "个人作品读取失败，请稍后重试。");
      if (failure.status === "loading" || failure.status === "ready") return;
      const requestId = error instanceof MobileApiError ? error.requestId ?? null : null;
      commit(lifetime, failure.status === "authentication-required"
        ? { status: "authentication-required", message: failure.message, code: failure.code, traceId: failure.traceId, requestId }
        : { status: failure.status, message: failure.message, code: failure.code, traceId: failure.traceId, requestId, retryable: failure.retryable });
    });
    return () => { lifetime.invalidate();
      if (committed.current === lifetime) { committed.current = null; owner.publish(null); } };
  }, [activity.active, commit, isCurrent, owner, repository, session.status]);

  const lifetime = activity.active && snapshot?.lifetime.owner === owner && snapshot.lifetime.active ? snapshot.lifetime : null;
  const retry = useCallback(() => {
    if (!isCurrent(lifetime)) return;
    lifetime.invalidate();
    setAttempt(value => value + 1);
  }, [isCurrent, lifetime]);
  const loadMore = useCallback(() => {
    if (!isCurrent(lifetime)) return;
    const state = lifetime.state;
    if (lifetime.pagination || state.status !== "content" || !state.nextCursor || state.capped) return;
    const cursor = state.nextCursor, requestedRevision = lifetime.authorityRevision, ticket = {};
    lifetime.beginPage(ticket); setPageActivity({ lifetime, loading: true, failure: null });
    void repository(lifetime).listPublicationPage({ cursor, limit: 20 }).then(read => {
      if (!isCurrent(lifetime) || lifetime.pagination !== ticket) return;
      if (lifetime.authorityRevision !== requestedRevision) throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_PAGE_SUPERSEDED", message: "作品状态已在续页期间更新，请从最新权威列表继续。" });
      const page = { ...read.value, items: read.value.items.map(publication => lifetime.owner.memory.protect(publication)) };
      const merged = mergeOwnedContentAuthorityPage(state.items, cursor, page, MAX_LOADED);
      commit(lifetime, { status: "content", ...merged, authority: { requestId: read.requestId, traceId: read.traceId } });
    }).catch((error: unknown) => {
      if (!isCurrent(lifetime) || lifetime.pagination !== ticket) return;
      const failure = classifyMobileAccountReadFailure(error, "更多个人作品读取失败，请稍后重试。");
      if (failure.status === "authentication-required") {
        commit(lifetime, { status: "authentication-required", message: failure.message, code: failure.code, traceId: failure.traceId, requestId: error instanceof MobileApiError ? error.requestId ?? null : null });
      } else if (failure.status !== "loading" && failure.status !== "ready") {
        setPageActivity({ lifetime, loading: false, failure: { message: failure.message, code: failure.code, traceId: failure.traceId, retryable: failure.retryable } });
      }
    }).finally(() => {
      if (!isCurrent(lifetime) || lifetime.pagination !== ticket) return;
      lifetime.endPage(ticket);
      setPageActivity(current => current?.lifetime === lifetime ? { ...current, loading: false } : current);
    });
  }, [commit, isCurrent, lifetime, repository]);
  const acceptAuthoritative = useCallback((publication: OwnedContentPublication, authority: OwnedContentReadEvidence) => {
    if (!isCurrent(lifetime)) return;
    const state = lifetime.state;
    const ready = state.status === "content" || state.status === "empty";
    if (!lifetime.accept(publication, authority)) return;
    if (!ready) return;
    const ordered = sorted([publication, ...state.items.filter(item => item.id !== publication.id)]);
    const capped = state.capped || ordered.length > MAX_LOADED || (ordered.length === MAX_LOADED && state.nextCursor !== null);
    commit(lifetime, { status: "content", items: ordered.slice(0, MAX_LOADED), nextCursor: capped ? null : state.nextCursor, capped, authority });
  }, [commit, isCurrent, lifetime]);

  const read: OwnedContentReadState = session.status === "booting" ? { status: "loading" }
    : session.status !== "authenticated" ? { status: "authentication-required",
      code: session.status === "unverified" ? "ACCOUNT_SESSION_UNVERIFIED" : "AUTHENTICATION_REQUIRED",
      message: session.status === "unverified" ? "请重新验证账号后读取个人作品。" : "请先完成安全登录，再读取个人作品与发布状态。", traceId: session.traceId }
      : lifetime && snapshot ? snapshot.state : { status: "loading" };
  // Back from a work: the list keeps what it showed while it re-reads (same account); a retry starts clean.
  const { state } = useKeepWhileLoading(read, JSON.stringify([session.status, session.sessionBinding, attempt]),
    value => value.status === "loading", value => value.status === "content" || value.status === "empty");
  return { session, state, retry, loadMore, loadingMore: lifetime !== null && pageActivity?.lifetime === lifetime && pageActivity.loading,
    pageFailure: lifetime !== null && pageActivity?.lifetime === lifetime ? pageActivity.failure : null, acceptAuthoritative, maxLoaded: MAX_LOADED };
}
