import type { PhoneRegistrationAdapter, RegistrationAvailability, RegistrationChallenge } from "./contract.ts";
export const registrationCopy = {
  consumerTitle: "手机号注册", storeTitle: "注册店铺管理账号", phone: "中国大陆手机号", code: "短信验证码", password: "设置密码", confirmation: "确认密码",
  passwordHint: "12–128 位，包含大写字母、小写字母、数字和符号", send: "获取验证码", submit: "注册账号", loading: "正在检查注册服务…",
  unavailable: "短信注册暂未开放，请稍后再来。已有账号可以返回登录。", retry: "重新检查", back: "返回登录", terms: "用户协议", privacy: "隐私政策",
  consent: "我已阅读并同意用户协议和隐私政策", show: "显示密码", hide: "隐藏密码", busy: "正在处理…", signIn: "去登录", register: "没有账号？手机号注册",
  consumerDone: "注册成功，请使用该手机号登录。", storeDone: "店铺管理账号注册成功。店铺权限尚未开通，请登录后填写入驻资料，等待平台审核授权。",
  storeHint: "这是独立的店铺管理账号。注册后需完成入驻审核及店铺绑定，才可管理店铺。", consumerHint: "验证手机号并设置密码，即可创建 APP 用户账号。",
} as const;
export type RegistrationField = "phone" | "code" | "password" | "confirmation";
interface State {
  phone: string; code: string; password: string; confirmation: string; consent: boolean;
  availability: RegistrationAvailability | null; busy: boolean; done: boolean; error: string;
  fields: Partial<Record<RegistrationField, string>>;
  challenge: (RegistrationChallenge & { phone: string; expires: number; resend: number }) | null;
}
/** Transient form state only: no storage, logging, token acquisition or identity conversion. */
export function createRegistrationController(adapter: PhoneRegistrationAdapter, now = Date.now) {
  let state: State = { phone: "", code: "", password: "", confirmation: "", consent: false, availability: null, busy: false, done: false, error: "", fields: {}, challenge: null };
  let active: AbortController | null = null;
  const listeners = new Set<() => void>();
  const update = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };
  const normalized = () => state.phone.trim().replace(/^\+86/u, "");
  const start = () => { if (active) return null; active = new AbortController(); update({ busy: true, error: "", fields: {} }); return active; };
  const run = async (task: (signal: AbortSignal) => Promise<Partial<State>>) => {
    const operation = start(); if (!operation) return;
    try { const result = await task(operation.signal); if (!operation.signal.aborted) update(result); }
    catch (error) { if (!operation.signal.aborted) update({ error: error instanceof Error ? error.message : "请求失败，请稍后重试。" }); }
    finally { if (active === operation) { active = null; update({ busy: false }); } }
  };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => state,
    load: () => run(async signal => ({ availability: await adapter.availability(signal) })),
    set(field: RegistrationField, value: string) {
      if (state.busy || state.done) return;
      update({ [field]: value, fields: {}, error: "", ...(field === "phone" ? { challenge: null, code: "" } : {}) });
    },
    consent(value: boolean) { if (!state.busy) update({ consent: value }); },
    pause() {
      active?.abort(); active = null;
      update({ busy: false, password: "", confirmation: "", code: "", challenge: null, consent: false });
    },
    send: async () => {
      if (!state.availability?.available || state.busy || state.done) return;
      if (!/^1[3-9]\d{9}$/u.test(normalized())) { update({ fields: { phone: "请输入有效的 11 位手机号。" }, error: "请检查手机号。" }); return; }
      if (state.challenge && now() < state.challenge.resend) return;
      const phone = normalized();
      await run(async signal => { const challenge = await adapter.sms(phone, signal); return { challenge: { ...challenge, phone, expires: now() + challenge.expiresInSeconds * 1000, resend: now() + challenge.resendAfterSeconds * 1000 }, code: "" }; });
    },
    submit: async () => {
      if (!state.availability?.available || state.busy || state.done) return;
      const fields: State["fields"] = {};
      if (!/^1[3-9]\d{9}$/u.test(normalized())) fields.phone = "请输入有效的 11 位手机号。";
      if (!state.challenge || state.challenge.phone !== normalized() || now() >= state.challenge.expires || !/^\d{6}$/u.test(state.code)) fields.code = "请获取并填写有效的 6 位验证码。";
      if (state.password.length < 12 || state.password.length > 128 || !/[A-Z]/u.test(state.password) || !/[a-z]/u.test(state.password) || !/\d/u.test(state.password) || !/[^A-Za-z0-9]/u.test(state.password)) fields.password = registrationCopy.passwordHint;
      if (state.password !== state.confirmation) fields.confirmation = "两次输入的密码不一致。";
      if (Object.keys(fields).length || !state.consent) { update({ fields, error: !state.consent ? "请先阅读并同意用户协议和隐私政策。" : "请检查下方注册信息。" }); return; }
      const input = { phone: normalized(), code: state.code, challengeId: state.challenge!.challengeId, password: state.password, policyVersion: state.availability.policy.version };
      await run(async signal => { await adapter.complete(input, signal); return { done: true, password: "", confirmation: "", code: "", challenge: null }; });
    },
  };
}
