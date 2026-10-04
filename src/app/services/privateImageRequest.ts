import { ApiRequestError, type ApiRequestScope } from "./httpClient";
import { sendApiRequest } from "./httpTransport";

const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const maxBytes = 8 * 1024 * 1024;

/** Explicit, scoped binary read; never refresh/replay with another account's credentials. */
export async function requestPrivateImage(path: string, scope: ApiRequestScope, signal: AbortSignal) {
  const check = () => {
    signal.throwIfAborted();
    if (!scope.isCurrent()) throw new ApiRequestError("登录状态已变化，请重新进入订单。", 401, "API_SESSION_CHANGED", null);
  };
  check();
  const response = await sendApiRequest(path, { method: "GET", signal, cache: "no-store", redirect: "error", credentials: "omit", headers: { Accept: Object.keys(extensions).join(", ") } }, scope.accessToken);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    check();
    if (response.status !== 200) throw new ApiRequestError(response.status === 401 || response.status === 403 ? "店铺身份或双重验证已失效，请重新登录。" : "订单设计资料暂不可读取，请刷新订单后重试。", response.status, "DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE", null);
    const type = response.headers.get("Content-Type") ?? "";
    const extension = Object.hasOwn(extensions, type) ? extensions[type] : undefined;
    const lengthHeader = response.headers.get("Content-Length") ?? "";
    const length = /^\d+$/u.test(lengthHeader) ? Number(lengthHeader) : NaN;
    if (!extension || !Number.isSafeInteger(length) || length < 1 || length > maxBytes || !response.body) throw Error("订单设计文件格式或大小无效，请重试。");
    reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      check();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > length || size > maxBytes) throw Error("订单设计文件大小无效，请重试。");
      chunks.push(new Uint8Array(part.value));
    }
    if (size !== length) throw Error("订单设计文件未接收完整，请重试。");
    check();
    return { blob: new Blob(chunks, { type }), extension };
  } finally {
    // Cancel unread bytes even when permission changes after response headers arrive.
    if (reader) { try { await reader.cancel(); } finally { reader.releaseLock(); } }
    else if (response.body) await response.body.cancel();
  }
}
