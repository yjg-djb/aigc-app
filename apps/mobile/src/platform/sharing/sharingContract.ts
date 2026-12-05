export type ShareTarget =
  | { readonly kind: "product" | "content" | "crowdfunding"; readonly id: string; readonly title: string }
  | { readonly kind: "private"; readonly title: string };
export type ShareChannel = "wechat" | "moments" | "copy-link" | "save-poster";
export type SharePayload = { readonly title: string; readonly url: string };
export type ShareResult =
  | { readonly status: "cancelled" }
  | { readonly status: "copied" | "saved" | "handed-off" }
  | { readonly status: "failed"; readonly code: "unavailable" | "configuration" | "private" | "permission" | "failed" };
export interface SharingAdapter {
  /** Resolve a configured public web landing page, never an authenticated API/asset URL. */
  prepare(target: ShareTarget): Promise<SharePayload>;
  perform(channel: ShareChannel, payload: SharePayload, signal: AbortSignal): Promise<ShareResult>;
}
export class SharePreparationError extends Error {
  constructor(readonly code: "configuration" | "private") { super(code); }
}
export function publicSharePayload(target: ShareTarget, configuredWebBase: string | null): SharePayload {
  if (target.kind === "private") throw new SharePreparationError("private");
  if (!configuredWebBase || !/^[a-zA-Z0-9_-]{1,128}$/u.test(target.id)) throw new SharePreparationError("configuration");
  try {
    const base = new URL(configuredWebBase);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) throw new Error();
    const title = target.title.trim();
    if (!title || title.length > 256) throw new Error();
    const path = target.kind === "product" ? "products" : target.kind === "crowdfunding" ? "crowdfunding" : "content";
    return { title, url: new URL(`${base.pathname.replace(/\/+$/u, "")}/${path}/${encodeURIComponent(target.id)}`, base.origin).toString() };
  } catch { throw new SharePreparationError("configuration"); }
}
