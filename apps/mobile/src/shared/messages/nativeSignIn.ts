import type { NativeSignInErrorCode } from "../../platform/auth/nativeSignIn.ts";

export const nativeSignInCopy = {
  codeTab: "验证码登录", passwordTab: "密码登录", resetTitle: "找回密码", resetHint: "用注册手机号接收验证码，重新设置密码。",
  phone: "手机号", phonePlaceholder: "请输入 11 位手机号", code: "短信验证码", codePlaceholder: "6 位验证码",
  password: "密码", newPassword: "新密码", newPasswordHint: "8–64 位，包含字母和数字",
  send: "获取验证码", resend: (seconds: number) => `${seconds} 秒后重新获取`, sent: "验证码已发送，5 分钟内有效。",
  show: "显示", hide: "隐藏", forgot: "忘记密码？", backToSignIn: "返回登录",
  submitCode: "登录 / 注册", submitPassword: "登录", submitReset: "重设密码并登录", busy: "正在登录…",
  autoRegister: "，未注册的手机号将自动创建账号",
  autoRegisterNote: "未注册的手机号验证后将自动创建账号",
  expiredBanner: "登录状态已过期，请验证手机号重新登录",
  countryCode: "+86",
  consentPrefix: "已阅读并同意", terms: "《用户协议》", and: "", privacy: "《隐私政策》",
  consentJoiner: " 与 ",
  smsComing: "短信验证码登录即将开放，现在可以使用密码登录。",
  otherMethod: "其他方式登录", linkFailed: "协议暂时无法打开，请稍后重试。", registered: "账号已创建，欢迎来到 IDO。",
  invalidPhone: "请输入正确的 11 位手机号。", requestCodeFirst: "请先获取验证码。", invalidCode: "请输入 6 位验证码。",
  emptyPassword: "请输入密码。", weakPassword: "新密码需为 8–64 位，并同时包含字母和数字。", consentRequired: "请先阅读并同意用户协议和隐私政策。",
} as const;

export const nativeSignInErrors: Record<NativeSignInErrorCode, string> = {
  PASSWORD_SESSION_CLEANUP_FAILED: "密码操作的账号验证未完成，且新验证会话未能确认撤销。请重新登录确认账号安全。",
  PASSWORD_RESULT_UNCONFIRMED: "密码可能已修改，请用新密码或短信重新登录确认。",
  PASSWORD_CHANGED_CONFIRMATION_REQUIRED: "密码已修改，但登录或安全确认未完成，请用新密码或短信重新登录确认。",
  INVALID_CODE: "验证码错误或已过期，请重新获取。",
  INVALID_GRANT: "手机号或密码不正确，或账号暂时无法登录。",
  CONSENT_REQUIRED: "这是新手机号，请勾选同意用户协议和隐私政策，再重新获取验证码。",
  PASSWORD_POLICY: "新密码需为 8–64 位，并同时包含字母和数字。",
  UNREGISTERED_PHONE: "这个手机号还没有注册，可以直接用验证码登录，系统会自动创建账号。",
  RATE_LIMITED: "操作太频繁了，请稍后再试。",
  SECOND_FACTOR: "这个账号开启了二次验证，请使用“其他方式登录”。",
  REDIRECT_TO_WEB: "账号需要补充信息，请使用“其他方式登录”完成。",
  ACCOUNT_CONFLICT: "这个手机号已关联到另一个账号，请使用“其他方式登录”或联系客服。",
  UNAVAILABLE: "登录服务暂时不可用，请检查网络后重试。",
  CANCELLED: "已取消。",
};
