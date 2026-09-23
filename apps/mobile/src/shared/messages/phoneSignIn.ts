export const phoneSignInCopy = {
  browserHint: "当前版本使用系统安全登录页，输入手机号或邮箱和密码后自动返回。有效会话会保留，无需每次重登。",
  identifier: "手机号或邮箱", identifierHint: "使用已登记的手机号或邮箱登录",
  cancelled: "已取消登录，可重试或返回继续浏览。",
  intro: "使用手机号登录，安全保留账号会话。", browserFallback: "使用原有身份中心登录（浏览器）",
  secondFactor: "二次验证", authenticatorHint: "请输入身份验证器中的动态验证码", authenticatorCode: "身份验证器验证码",
  verifyAndSignIn: "验证并登录", cancel: "取消登录",
  sms: "验证码登录", password: "密码登录", phone: "手机号", code: "短信验证码", passwordLabel: "密码",
  show: "显示密码", hide: "隐藏密码", send: "获取验证码", resendSeconds: " 秒后可重新获取",
  submit: "登录", busy: "正在处理…", remember: "登录后将安全保留会话，下次打开自动恢复。",
  invalidPhone: "请输入有效的中国大陆手机号。", invalidCode: "请输入 6 位短信验证码。", emptyPassword: "请输入密码。",
  requestFirst: "请先获取验证码，过期后需重新获取。", failed: "登录操作未完成，请检查输入或稍后重试。",
  smsUnavailable: "短信登录暂未开放。", passwordUnavailable: "手机号密码登录暂未开放。",
} as const;
