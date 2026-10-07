import { publicSharePayload, type SharePayload, type SharingAdapter, type ShareResult } from "../../../src/platform/sharing/sharingContract.ts";
export interface ShareAssetsBridge {
  copyLink(url: string): Promise<void>;
  savePoster(id: string, title: string, url: string): Promise<"saved" | "cancelled" | "permission" | "unavailable" | "failed">;
  cancelPoster(id: string): void;
}
export interface WechatShareBridge {
  /** Owned OpenSDK adapter; return means handoff only, never server share-count authority. */
  sendLink(scene: "session" | "timeline", payload: SharePayload): Promise<"handed-off" | "cancelled">;
}
export type WechatPublicConfiguration = { appId: string; universalLink: string };
export function validWechatConfiguration(value: WechatPublicConfiguration | null): boolean {
  if (!value || !/^wx[a-f0-9]{16}$/u.test(value.appId)) return false;
  try {
    const url = new URL(value.universalLink);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash && url.pathname !== "/" && url.pathname.endsWith("/");
  } catch { return false; }
}
export function createSharingAdapter(options: {
  webBase: string | null; assets: ShareAssetsBridge; wechat: WechatShareBridge | null; wechatConfiguration: WechatPublicConfiguration | null;
}): SharingAdapter {
  let pending = false;
  let sequence = 0;
  return {
    async prepare(target) { return publicSharePayload(target, options.webBase); },
    async perform(channel, payload, signal): Promise<ShareResult> {
      if (signal.aborted) return { status: "cancelled" };
      if (pending) return { status: "failed", code: "failed" };
      if ((channel === "wechat" || channel === "moments") && (!options.wechat || !validWechatConfiguration(options.wechatConfiguration))) return { status: "failed", code: "configuration" };
      pending = true;
      const id = String(++sequence);
      const abort = () => options.assets.cancelPoster(id);
      signal.addEventListener("abort", abort, { once: true });
      try {
        if (channel === "copy-link") {
          await options.assets.copyLink(payload.url);
          return signal.aborted ? { status: "cancelled" } : { status: "copied" };
        }
        if (channel === "save-poster") {
          const result = await options.assets.savePoster(id, payload.title, payload.url);
          if (signal.aborted || result === "cancelled") return { status: "cancelled" };
          return result === "saved" ? { status: "saved" } : { status: "failed", code: result };
        }
        const result = await options.wechat!.sendLink(channel === "wechat" ? "session" : "timeline", payload);
        return signal.aborted ? { status: "cancelled" } : { status: result };
      } catch { return { status: "failed", code: "failed" }; }
      finally { signal.removeEventListener("abort", abort); pending = false; }
    },
  };
}
