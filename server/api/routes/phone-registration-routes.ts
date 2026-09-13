import type { IncomingMessage, ServerResponse } from "node:http";
import type { createPhoneRegistrationService } from "../../auth/phone-registration.ts";
// HTTP errors stay at the API boundary; service errors use the same explicit public contract.
class PhoneRegistrationError extends Error {
  readonly expose = true;
  readonly code: string;
  readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code = code; this.statusCode = statusCode; }
  static public(error: unknown): error is PhoneRegistrationError {
    const value = error as Partial<PhoneRegistrationError> | null;
    return error instanceof Error && value?.expose === true && typeof value.code === "string"
      && /^REGISTRATION_[A-Z_]+$/u.test(value.code) && [400,403,404,409,415,429,503].includes(value.statusCode ?? 0);
  }
}

type Service = ReturnType<typeof createPhoneRegistrationService>;
export function createPhoneRegistrationRoutes(options: { service: Service | null; origins?: readonly string[];
  networkIdentity?: (req: IncomingMessage) => string; send: (res: ServerResponse, status: number, payload: unknown) => void }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    // Deliberately no platform route, catch-all domain or authenticated privilege conversion.
    const match = /^\/api\/auth\/registration\/(consumer|store)\/(availability|sms|complete)$/u.exec(url.pathname);
    if (!match) return false;
    res.setHeader("Cache-Control", "no-store");
    const domain = match[1]!, action = match[2]!;
    if (req.method !== (action === "availability" ? "GET" : "POST")) {
      options.send(res, 405, { code: "METHOD_NOT_ALLOWED", message: "请求方式不支持。" }); return true;
    }
    if (action === "availability") {
      options.send(res, 200, options.service?.availability(domain) ?? { available: false, policy: null }); return true;
    }
    try {
      if (!options.service || !options.networkIdentity) throw new PhoneRegistrationError("REGISTRATION_UNAVAILABLE", 503, "短信注册暂未开放，请稍后再试。");
      if (req.headers.authorization || req.headers.cookie || req.headers["x-ido-identity-scope"] ||
        (req.headers.origin && !options.origins?.includes(req.headers.origin))) throw new PhoneRegistrationError("REGISTRATION_REQUEST_REJECTED", 403, "注册请求来源无效。");
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(String(req.headers["content-type"] ?? ""))) throw new PhoneRegistrationError("REGISTRATION_INPUT_INVALID", 415, "请提交 JSON 注册信息。");
      const body = await readBody(req);
      const result = action === "sms" ? await options.service.request(domain, body, options.networkIdentity(req)) : await options.service.register(domain, body);
      options.send(res, 200, result);
    } catch (error) {
      options.send(res, PhoneRegistrationError.public(error) ? error.statusCode : 503,
        PhoneRegistrationError.public(error) ? { code: error.code, message: error.message } : { code: "REGISTRATION_UNAVAILABLE", message: "注册服务暂不可用，请稍后重试。" });
    }
    return true;
  };
}
function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    const cleanup = () => { clearTimeout(timer); req.off("data", data); req.off("end", end); req.off("error", fail); req.off("aborted", fail); };
    const fail = () => { cleanup(); req.resume(); reject(new PhoneRegistrationError("REGISTRATION_INPUT_INVALID", 400, "注册请求不完整或过大。")); };
    const data = (chunk: Buffer) => { size += chunk.length; if (size > 8192) fail(); else chunks.push(chunk); };
    const end = () => { cleanup(); try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new PhoneRegistrationError("REGISTRATION_INPUT_INVALID", 400, "注册信息格式无效。")); } };
    const timer = setTimeout(fail, 5000);
    req.on("data", data); req.once("end", end); req.once("error", fail); req.once("aborted", fail);
  });
}
